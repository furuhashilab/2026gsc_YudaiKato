-- Music Walk Map / P1: transport segments, mood responses, v2-only analysis view / 2026-12-03
-- Spec: docs/Music_Walk_Map_Claude_Implementation_Brief_2026-11-28.md (3. P1)
--
-- Decisions:
-- 1. analysis_eligible_journeys is narrowed to consent_events.version = 'v2'.
--    Sessions recorded under v1 consent were test/pilot recordings made before
--    the consent text covered mood/weather/transport, so they must not enter
--    analysis. The view is dropped and recreated (not CREATE OR REPLACE) so the
--    security_invoker option, grants and comment are all restated explicitly.
--    A future v3 requires a new migration that widens this filter on purpose.
-- 2. recording_sessions.client_started_at / client_ended_at store the DEVICE
--    clock at the start/finish tap. location_samples.geolocation_recorded_at is
--    also device-clock based, so transport segments, mood answer times and GPS
--    samples share one time base. started_at/ended_at remain server time.
--    Both are nullable (sessions before this migration, or a session ended from
--    the recovery path without a device timestamp).
-- 3. transport_segments: a session's transport timeline. Rows are never
--    deleted by the app. A post-hoc correction marks the replaced rows with
--    superseded_at and inserts new rows with source = 'post', so the original
--    live input stays available for analysis. Active rows (superseded_at IS
--    NULL) must not overlap (EXCLUDE constraint, needs btree_gist). Gaps are
--    allowed and mean "no answer". ended_at NULL means the end is unknown
--    (still recording, or the page was closed before finishing).
-- 4. mood_responses: at most one row per (session, start|end) and per
--    (session, listening_event) for retrospective answers. No row means "not
--    answered" (there is no default value). Rows may be overwritten or deleted
--    by their owner; answered_at is the device time of the latest answer. No
--    change history is kept (researcher decision 2026-12-03).
--    Retrospective answers reference listening_events (stable), not
--    join_results (recomputed by every join run).
-- 5. Every new table hangs off recording_sessions with ON DELETE CASCADE, so
--    scripts/delete-user-data.mts (auth.admin.deleteUser cascade) removes them.
-- 6. Writes go through the server (service_role) only; authenticated gets
--    SELECT on rows of its own sessions, mirroring consent_events.

BEGIN;

-- (1) analysis_eligible_journeys: v2 only -----------------------------------
DROP VIEW public.analysis_eligible_journeys;
CREATE VIEW public.analysis_eligible_journeys WITH (security_invoker = true) AS
SELECT j.*, ce.version AS consent_version, ce.created_at AS consented_at
FROM public.journeys j
JOIN public.recording_sessions s ON s.id = j.session_id
JOIN public.consent_events ce ON ce.id = s.consent_event_id
WHERE ce.event_type = 'granted' AND ce.version = 'v2';

REVOKE ALL ON TABLE public.analysis_eligible_journeys FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.analysis_eligible_journeys TO service_role;
COMMENT ON VIEW public.analysis_eligible_journeys IS
  'Journeys recorded while a granted v2 consent_events snapshot was attached to their session. v1-consented (pilot/test) and pre-consent-snapshot sessions are excluded. A later withdrawal event does NOT remove past Journeys (consent text: withdrawal alone does not delete recorded data).';

-- (2) device-clock session bounds -------------------------------------------
ALTER TABLE public.recording_sessions
  ADD COLUMN client_started_at timestamptz,
  ADD COLUMN client_ended_at timestamptz;
COMMENT ON COLUMN public.recording_sessions.client_started_at IS
  'Device clock at the start tap (same time base as location_samples.geolocation_recorded_at). NULL for older sessions.';
COMMENT ON COLUMN public.recording_sessions.client_ended_at IS
  'Device clock at the finish tap. NULL for older sessions or sessions ended via the recovery path.';

-- (3) transport_segments ------------------------------------------------------
CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA extensions;

CREATE TABLE public.transport_segments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES public.recording_sessions(id) ON DELETE CASCADE,
  mode text NOT NULL CHECK (mode IN ('walk', 'bicycle', 'train', 'bus', 'car', 'other')),
  started_at timestamptz NOT NULL,
  ended_at timestamptz,
  source text NOT NULL CHECK (source IN ('live', 'post')),
  client_event_id text CHECK (client_event_id IS NULL OR btrim(client_event_id) <> ''),
  superseded_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ended_at IS NULL OR ended_at > started_at),
  CHECK (source = 'live' OR client_event_id IS NULL),
  UNIQUE (session_id, client_event_id),
  CONSTRAINT transport_segments_no_overlap EXCLUDE USING gist (
    session_id WITH =,
    tstzrange(started_at, ended_at, '[)') WITH &&
  ) WHERE (superseded_at IS NULL)
);
CREATE INDEX transport_segments_session_time_idx
  ON public.transport_segments (session_id, started_at);

-- Only ended_at (closing an open segment) and superseded_at may change.
CREATE TRIGGER mwm_transport_segments_identity BEFORE UPDATE ON public.transport_segments
  FOR EACH ROW EXECUTE FUNCTION public.mwm_guard_identity(
    'id', 'session_id', 'mode', 'started_at', 'source', 'client_event_id', 'created_at');

-- (4) mood_responses ----------------------------------------------------------
CREATE TABLE public.mood_responses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES public.recording_sessions(id) ON DELETE CASCADE,
  timing text NOT NULL CHECK (timing IN ('start', 'end', 'retrospective')),
  listening_event_id uuid,
  mood text NOT NULL CHECK (mood IN ('happy', 'soso', 'sad', 'other')),
  note text CHECK (
    note IS NULL OR (mood = 'other' AND btrim(note) <> '' AND char_length(note) <= 120)
  ),
  instrument_version text NOT NULL DEFAULT '2025gsc-4choice-v1' CHECK (btrim(instrument_version) <> ''),
  answered_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (listening_event_id, session_id)
    REFERENCES public.listening_events(id, session_id) ON DELETE CASCADE,
  CHECK ((timing = 'retrospective') = (listening_event_id IS NOT NULL))
);
CREATE UNIQUE INDEX mood_responses_session_timing_uq
  ON public.mood_responses (session_id, timing) WHERE timing IN ('start', 'end');
CREATE UNIQUE INDEX mood_responses_session_event_uq
  ON public.mood_responses (session_id, listening_event_id) WHERE timing = 'retrospective';
CREATE INDEX mood_responses_listening_event_idx ON public.mood_responses (listening_event_id);

CREATE TRIGGER mwm_mood_responses_identity BEFORE UPDATE ON public.mood_responses
  FOR EACH ROW EXECUTE FUNCTION public.mwm_guard_identity(
    'id', 'session_id', 'timing', 'listening_event_id', 'created_at');
CREATE TRIGGER mwm_mood_responses_touch BEFORE UPDATE ON public.mood_responses
  FOR EACH ROW EXECUTE FUNCTION public.mwm_touch_journey();

-- (5) RLS: owner SELECT only; writes via service_role ---------------------------
ALTER TABLE public.transport_segments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.transport_segments FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.transport_segments TO service_role;
GRANT SELECT ON TABLE public.transport_segments TO authenticated;
CREATE POLICY transport_segments_select_own ON public.transport_segments
  FOR SELECT TO authenticated USING (EXISTS (SELECT 1 FROM public.recording_sessions AS s
    WHERE s.id = transport_segments.session_id AND s.user_id = (SELECT auth.uid())));

ALTER TABLE public.mood_responses ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.mood_responses FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.mood_responses TO service_role;
GRANT SELECT ON TABLE public.mood_responses TO authenticated;
CREATE POLICY mood_responses_select_own ON public.mood_responses
  FOR SELECT TO authenticated USING (EXISTS (SELECT 1 FROM public.recording_sessions AS s
    WHERE s.id = mood_responses.session_id AND s.user_id = (SELECT auth.uid())));

-- (6) Server-only RPCs (the API verifies session ownership before calling) -----

-- Live switch while recording: close the open segment at p_at and open a new one.
-- Idempotent on (session_id, client_event_id). Raises 23514 if p_at is not after
-- the currently open segment's start (stale/out-of-order request).
CREATE FUNCTION public.mwm_switch_transport_mode(
  p_session_id uuid,
  p_mode text,
  p_at timestamptz,
  p_client_event_id text
)
RETURNS SETOF public.transport_segments
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  existing public.transport_segments;
  saved public.transport_segments;
BEGIN
  -- Serialize switches of the same session.
  PERFORM 1 FROM public.recording_sessions WHERE id = p_session_id FOR UPDATE;

  SELECT * INTO existing FROM public.transport_segments
    WHERE session_id = p_session_id AND client_event_id = p_client_event_id;
  IF FOUND THEN
    RETURN NEXT existing;
    RETURN;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.transport_segments
    WHERE session_id = p_session_id AND superseded_at IS NULL
      AND (started_at >= p_at OR (ended_at IS NOT NULL AND ended_at > p_at))
  ) THEN
    RAISE EXCEPTION 'transport switch at % is not after the current segment', p_at
      USING ERRCODE = '23514';
  END IF;

  UPDATE public.transport_segments SET ended_at = p_at
    WHERE session_id = p_session_id AND superseded_at IS NULL AND ended_at IS NULL;

  INSERT INTO public.transport_segments (session_id, mode, started_at, ended_at, source, client_event_id)
    VALUES (p_session_id, p_mode, p_at, NULL, 'live', p_client_event_id)
    RETURNING * INTO saved;
  RETURN NEXT saved;
END;
$$;

-- Post-hoc correction: p_segments is the full desired active timeline
-- ([{id?, mode, started_at, ended_at}]). Rows that are unchanged (same id, mode,
-- started_at, ended_at) are kept as-is; every other active row is superseded;
-- new or changed items are inserted with source = 'post'.
CREATE FUNCTION public.mwm_replace_transport_timeline(
  p_session_id uuid,
  p_segments jsonb
)
RETURNS SETOF public.transport_segments
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  PERFORM 1 FROM public.recording_sessions WHERE id = p_session_id FOR UPDATE;

  UPDATE public.transport_segments AS t SET superseded_at = now()
  WHERE t.session_id = p_session_id AND t.superseded_at IS NULL
    AND NOT EXISTS (
      SELECT 1 FROM jsonb_to_recordset(p_segments)
        AS i(id uuid, mode text, started_at timestamptz, ended_at timestamptz)
      WHERE i.id = t.id AND i.mode = t.mode AND i.started_at = t.started_at
        AND i.ended_at IS NOT DISTINCT FROM t.ended_at
    );

  INSERT INTO public.transport_segments (session_id, mode, started_at, ended_at, source)
  SELECT p_session_id, i.mode, i.started_at, i.ended_at, 'post'
  FROM jsonb_to_recordset(p_segments)
    AS i(id uuid, mode text, started_at timestamptz, ended_at timestamptz)
  WHERE NOT EXISTS (
    SELECT 1 FROM public.transport_segments AS t
    WHERE t.id = i.id AND t.session_id = p_session_id AND t.superseded_at IS NULL
  );

  RETURN QUERY SELECT * FROM public.transport_segments
    WHERE session_id = p_session_id AND superseded_at IS NULL
    ORDER BY started_at;
END;
$$;

-- Upsert (p_mood NOT NULL) or clear (p_mood NULL) one mood answer.
CREATE FUNCTION public.mwm_set_mood_response(
  p_session_id uuid,
  p_timing text,
  p_listening_event_id uuid,
  p_mood text,
  p_note text,
  p_answered_at timestamptz
)
RETURNS SETOF public.mood_responses
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  saved public.mood_responses;
BEGIN
  IF p_mood IS NULL THEN
    DELETE FROM public.mood_responses
      WHERE session_id = p_session_id AND timing = p_timing
        AND listening_event_id IS NOT DISTINCT FROM p_listening_event_id;
    RETURN;
  END IF;

  IF p_timing = 'retrospective' THEN
    INSERT INTO public.mood_responses (session_id, timing, listening_event_id, mood, note, answered_at)
      VALUES (p_session_id, p_timing, p_listening_event_id, p_mood, p_note, p_answered_at)
      ON CONFLICT (session_id, listening_event_id) WHERE timing = 'retrospective'
      DO UPDATE SET mood = EXCLUDED.mood, note = EXCLUDED.note, answered_at = EXCLUDED.answered_at
      RETURNING * INTO saved;
  ELSE
    INSERT INTO public.mood_responses (session_id, timing, listening_event_id, mood, note, answered_at)
      VALUES (p_session_id, p_timing, NULL, p_mood, p_note, p_answered_at)
      ON CONFLICT (session_id, timing) WHERE timing IN ('start', 'end')
      DO UPDATE SET mood = EXCLUDED.mood, note = EXCLUDED.note, answered_at = EXCLUDED.answered_at
      RETURNING * INTO saved;
  END IF;
  RETURN NEXT saved;
END;
$$;

REVOKE ALL ON FUNCTION public.mwm_switch_transport_mode(uuid, text, timestamptz, text)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mwm_replace_transport_timeline(uuid, jsonb)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mwm_set_mood_response(uuid, text, uuid, text, text, timestamptz)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mwm_switch_transport_mode(uuid, text, timestamptz, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.mwm_replace_transport_timeline(uuid, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.mwm_set_mood_response(uuid, text, uuid, text, text, timestamptz) TO service_role;

COMMENT ON TABLE public.transport_segments IS
  'Self-reported transport timeline per session (device clock). source live = switched while recording, post = corrected on the result screen. superseded_at marks rows replaced by a correction (kept for analysis). Active rows never overlap; gaps mean no answer; ended_at NULL means unknown end.';
COMMENT ON TABLE public.mood_responses IS
  'Self-reported mood (2025gsc 4-choice instrument). No row = not answered. timing start/end per session, retrospective per listening_event. Overwritable; answered_at = device time of the latest answer; no history.';

-- Make the new columns/tables/RPCs visible to the Data API (PostgREST) immediately.
NOTIFY pgrst, 'reload schema';

COMMIT;
