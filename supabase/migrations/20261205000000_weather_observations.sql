-- Music Walk Map / P2: weather at the start and end of a recording / 2026-12-05
-- Spec: docs/Music_Walk_Map_Claude_Implementation_Brief_2026-11-28.md (4. P2)
--
-- Decisions:
-- 1. Record-time acquisition (spec 4.2 "記録時取得モード", as in the 2025gsc paper):
--    the OpenWeather *current weather* API (2.5) is called while recording, so the
--    observation describes "now". It is never back-filled later: a current-weather
--    call made hours after the session would describe a different time.
--      start: after the first location sample has been stored (that sample's coords)
--      end:   right after the session ends (the last location sample's coords),
--             accepted only within 10 minutes of the session end
-- 2. One row per (session, start|end). status:
--      ok            observation stored
--      failed        the API call failed (error_code says why; retried up to 3 times)
--      no_location   no location sample existed, so nothing was sent
--    Weather failures never block starting/ending a Journey.
-- 3. Only coordinates rounded to 2 decimals (about 1 km) are sent and stored
--    (lat_rounded / lon_rounded). The exact sample is referenced by
--    location_sample_id, and its device time is copied to location_sampled_at so
--    the gap to the observation time (dt) can be analysed. The API key and exact
--    coordinates are never stored or logged.
-- 4. provider identifies the API and product ('openweather-current-2.5') so that
--    observations from other sources are never mixed silently.
-- 5. Hangs off recording_sessions with ON DELETE CASCADE (user deletion script).
--    Writes are server-only (service_role); authenticated may SELECT its own rows.

BEGIN;

CREATE TABLE public.weather_observations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES public.recording_sessions(id) ON DELETE CASCADE,
  timing text NOT NULL CHECK (timing IN ('start', 'end')),
  status text NOT NULL CHECK (status IN ('ok', 'failed', 'no_location')),
  provider text NOT NULL DEFAULT 'openweather-current-2.5' CHECK (btrim(provider) <> ''),
  location_sample_id uuid,
  location_sampled_at timestamptz,
  lat_rounded numeric(5, 2) CHECK (lat_rounded BETWEEN -90 AND 90),
  lon_rounded numeric(5, 2) CHECK (lon_rounded BETWEEN -180 AND 180),
  dt timestamptz,
  weather_id integer,
  weather_main text,
  weather_description text,
  temp_c double precision,
  humidity_pct integer CHECK (humidity_pct BETWEEN 0 AND 100),
  wind_speed_mps double precision CHECK (wind_speed_mps >= 0),
  clouds_pct integer CHECK (clouds_pct BETWEEN 0 AND 100),
  rain_1h_mm double precision CHECK (rain_1h_mm >= 0),
  error_code text CHECK (error_code IS NULL OR btrim(error_code) <> ''),
  attempt_count integer NOT NULL DEFAULT 1 CHECK (attempt_count >= 1),
  fetched_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (session_id, timing),
  FOREIGN KEY (location_sample_id, session_id)
    REFERENCES public.location_samples(id, session_id) ON DELETE CASCADE,
  CHECK (status <> 'ok' OR (dt IS NOT NULL AND lat_rounded IS NOT NULL AND lon_rounded IS NOT NULL
                            AND location_sample_id IS NOT NULL AND error_code IS NULL)),
  CHECK (status <> 'failed' OR error_code IS NOT NULL),
  CHECK (status <> 'no_location' OR (location_sample_id IS NULL AND lat_rounded IS NULL AND lon_rounded IS NULL))
);
CREATE INDEX weather_observations_location_sample_idx ON public.weather_observations (location_sample_id);

CREATE TRIGGER mwm_weather_observations_identity BEFORE UPDATE ON public.weather_observations
  FOR EACH ROW EXECUTE FUNCTION public.mwm_guard_identity('id', 'session_id', 'timing', 'created_at');

ALTER TABLE public.weather_observations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.weather_observations FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.weather_observations TO service_role;
GRANT SELECT ON TABLE public.weather_observations TO authenticated;
CREATE POLICY weather_observations_select_own ON public.weather_observations
  FOR SELECT TO authenticated USING (EXISTS (SELECT 1 FROM public.recording_sessions AS s
    WHERE s.id = weather_observations.session_id AND s.user_id = (SELECT auth.uid())));

COMMENT ON TABLE public.weather_observations IS
  'Weather at the start/end of a recording, fetched at recording time from the OpenWeather current weather API (provider). Only 2-decimal (~1 km) rounded coordinates are sent/stored. status ok | failed (error_code) | no_location. dt = observation time reported by the provider; location_sampled_at = device time of the location sample used.';

NOTIFY pgrst, 'reload schema';

COMMIT;
