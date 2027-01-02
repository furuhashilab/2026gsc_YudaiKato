-- Music Walk Map: place classification results (OSM, classified locally) / 2027-01-04
-- Plan: docs/analysis-place-genre-plan.md §1.6, §4.5 (option D)
--
-- Decisions:
-- 1. Only results are stored here. OSM data and the classifier live in a local
--    PostGIS DB on the author's Mac (scripts/places/). Coordinates are never
--    written to these tables: a result row holds the location sample id, the
--    categories and the two versions.
-- 2. location_sample_places: one row per (location sample, classifier version,
--    OSM version). Rows are written with ON CONFLICT DO NOTHING and never
--    updated, so re-running is idempotent and older versions stay. It hangs off
--    location_samples(id, session_id) with ON DELETE CASCADE, so the user
--    deletion script removes results together with the samples.
-- 3. session_place_classifications: the "classified" marker per session and
--    version, written in the same transaction as that session's results. A
--    completed session is pending when it has no marker, or when it now has more
--    location samples than the marker counted.
-- 4. automation_runs: one row per run of scripts/automation/nightly.mts
--    (counts and times only; no ids, coordinates, names).
-- 5. Reads for the runner go through SECURITY DEFINER functions (mwm_auto_*),
--    so no grants or policies are added to existing research tables.
--    mwm_auto_session_samples returns only id, latitude, longitude.
-- 6. Access: service_role only (the app's server APIs read after the owner
--    check). anon and authenticated get nothing. The dedicated role
--    mwm_automation is NOT created here; it comes in a separate migration that
--    is applied only after the author has seen the steps.
-- 7. No existing table, function or policy is changed.

BEGIN;

CREATE TABLE public.location_sample_places (
  location_sample_id uuid NOT NULL,
  session_id uuid NOT NULL,
  category text NOT NULL CHECK (category IN (
    'station', 'railway', 'park', 'water', 'education', 'commercial',
    'industrial', 'residential', 'major_road', 'other', 'outside')),
  categories text[] NOT NULL DEFAULT '{}' CHECK (categories <@ ARRAY[
    'station', 'railway', 'park', 'water', 'education', 'commercial',
    'industrial', 'residential', 'major_road']::text[]),
  classifier_version text NOT NULL CHECK (classifier_version ~ '^place-v[0-9]+$'),
  osm_version text NOT NULL CHECK (osm_version ~ '^[a-z0-9][a-z0-9-]{0,63}$'),
  classified_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (location_sample_id, classifier_version, osm_version),
  FOREIGN KEY (location_sample_id, session_id)
    REFERENCES public.location_samples(id, session_id) ON DELETE CASCADE,
  -- other/outside have no hits; otherwise the primary category is the first hit.
  CHECK ((category IN ('other', 'outside') AND cardinality(categories) = 0)
         OR (category NOT IN ('other', 'outside') AND cardinality(categories) > 0
             AND categories[1] = category))
);
CREATE INDEX location_sample_places_session_idx
  ON public.location_sample_places (session_id, classifier_version, osm_version);

CREATE FUNCTION public.mwm_reject_place_result_update() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  RAISE EXCEPTION 'location_sample_places rows are immutable; write a new version instead'
    USING ERRCODE = '23514';
END;
$$;
CREATE TRIGGER mwm_location_sample_places_no_update BEFORE UPDATE ON public.location_sample_places
  FOR EACH ROW EXECUTE FUNCTION public.mwm_reject_place_result_update();

CREATE TABLE public.session_place_classifications (
  session_id uuid NOT NULL REFERENCES public.recording_sessions(id) ON DELETE CASCADE,
  classifier_version text NOT NULL CHECK (classifier_version ~ '^place-v[0-9]+$'),
  osm_version text NOT NULL CHECK (osm_version ~ '^[a-z0-9][a-z0-9-]{0,63}$'),
  classified_sample_count integer NOT NULL CHECK (classified_sample_count >= 0),
  classified_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (session_id, classifier_version, osm_version)
);
CREATE TRIGGER mwm_session_place_classifications_identity BEFORE UPDATE ON public.session_place_classifications
  FOR EACH ROW EXECUTE FUNCTION public.mwm_guard_identity('session_id', 'classifier_version', 'osm_version');

CREATE TABLE public.automation_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  started_at timestamptz NOT NULL,
  finished_at timestamptz NOT NULL,
  runner text NOT NULL CHECK (runner IN ('manual', 'launchd')),
  target text NOT NULL CHECK (target IN ('dev', 'prod')),
  status text NOT NULL CHECK (status IN ('ok', 'partial', 'failed')),
  classifier_version text,
  osm_version text,
  sessions_pending integer NOT NULL DEFAULT 0 CHECK (sessions_pending >= 0),
  sessions_classified integer NOT NULL DEFAULT 0 CHECK (sessions_classified >= 0),
  samples_classified integer NOT NULL DEFAULT 0 CHECK (samples_classified >= 0),
  place_rows_written integer NOT NULL DEFAULT 0 CHECK (place_rows_written >= 0),
  failures integer NOT NULL DEFAULT 0 CHECK (failures >= 0),
  error_kinds text[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (finished_at >= started_at)
);

-- Completed sessions that still need classification for the given versions.
CREATE FUNCTION public.mwm_auto_pending_sessions(p_classifier_version text, p_osm_version text)
RETURNS TABLE (session_id uuid, sample_count bigint, classified_sample_count integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT s.id, count(ls.id), m.classified_sample_count
  FROM public.recording_sessions AS s
  LEFT JOIN public.location_samples AS ls ON ls.session_id = s.id
  LEFT JOIN public.session_place_classifications AS m
    ON m.session_id = s.id
   AND m.classifier_version = p_classifier_version
   AND m.osm_version = p_osm_version
  WHERE s.status = 'completed'
  GROUP BY s.id, s.started_at, m.classified_sample_count
  HAVING m.classified_sample_count IS NULL OR count(ls.id) > m.classified_sample_count
  ORDER BY s.started_at, s.id;
$$;

-- Location samples of one completed session: id and coordinates only.
CREATE FUNCTION public.mwm_auto_session_samples(p_session_id uuid)
RETURNS TABLE (id uuid, latitude double precision, longitude double precision)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT ls.id, ls.latitude, ls.longitude
  FROM public.location_samples AS ls
  JOIN public.recording_sessions AS s ON s.id = ls.session_id
  WHERE ls.session_id = p_session_id AND s.status = 'completed'
  ORDER BY ls.id;
$$;

ALTER TABLE public.location_sample_places ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.session_place_classifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.automation_runs ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.location_sample_places FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.session_place_classifications FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.automation_runs FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.location_sample_places TO service_role;
GRANT ALL ON TABLE public.session_place_classifications TO service_role;
GRANT ALL ON TABLE public.automation_runs TO service_role;

REVOKE ALL ON FUNCTION public.mwm_reject_place_result_update() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mwm_auto_pending_sessions(text, text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.mwm_auto_session_samples(uuid) FROM PUBLIC, anon, authenticated, service_role;

COMMENT ON TABLE public.location_sample_places IS
  'Place category per location sample, classified locally from OpenStreetMap (ODbL) by scripts/places. No coordinates. Immutable; new classifier/OSM versions are new rows.';
COMMENT ON TABLE public.session_place_classifications IS
  'Marker: a completed session was classified for (classifier_version, osm_version), with the number of samples it had then. Written with its results in one transaction.';
COMMENT ON TABLE public.automation_runs IS
  'One row per run of scripts/automation/nightly.mts: times and counts only.';
COMMENT ON FUNCTION public.mwm_auto_session_samples(uuid) IS
  'For the place classification runner only: id, latitude, longitude of a completed session. Not granted to anon/authenticated/service_role.';

NOTIFY pgrst, 'reload schema';

COMMIT;
