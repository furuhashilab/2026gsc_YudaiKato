-- Run against a migrated test database as postgres with ON_ERROR_STOP=1:
-- psql -v ON_ERROR_STOP=1 -f supabase/tests/weather_observations_constraints.sql
--
-- Covers 20261205000000_weather_observations.sql: status-dependent CHECKs, one row
-- per (session, timing), provider default, the location sample must belong to the
-- same session, identity guard, owner-only RLS and the user-deletion cascade.
BEGIN;

DO $$
DECLARE
  user_a uuid := gen_random_uuid();
  user_b uuid := gen_random_uuid();
  session_a uuid := gen_random_uuid();
  session_b uuid := gen_random_uuid();
  sample_a uuid;
  sample_b uuid;
  saved public.weather_observations;
BEGIN
  INSERT INTO auth.users (id) VALUES (user_a), (user_b);
  INSERT INTO public.recording_sessions (id, user_id) VALUES (session_a, user_a), (session_b, user_b);
  INSERT INTO public.location_samples (session_id, recorded_at, latitude, longitude)
    VALUES (session_a, now(), 35.681236, 139.767125) RETURNING id INTO sample_a;
  INSERT INTO public.location_samples (session_id, recorded_at, latitude, longitude)
    VALUES (session_b, now(), 35.0, 139.0) RETURNING id INTO sample_b;

  INSERT INTO public.weather_observations
    (session_id, timing, status, location_sample_id, location_sampled_at, lat_rounded, lon_rounded, dt,
     weather_id, weather_main, weather_description, temp_c, humidity_pct, wind_speed_mps, clouds_pct)
    VALUES (session_a, 'start', 'ok', sample_a, now(), 35.68, 139.77, now(), 800, 'Clear', 'clear sky', 12.3, 40, 2.1, 0)
    RETURNING * INTO saved;
  IF saved.provider <> 'openweather-current-2.5' THEN
    RAISE EXCEPTION 'provider default must be openweather-current-2.5';
  END IF;
  IF saved.lat_rounded <> 35.68 OR saved.lon_rounded <> 139.77 THEN
    RAISE EXCEPTION 'rounded coordinates must be stored as given';
  END IF;

  -- One row per (session, timing).
  BEGIN
    INSERT INTO public.weather_observations (session_id, timing, status, error_code) VALUES (session_a, 'start', 'failed', 'timeout');
    RAISE EXCEPTION 'second start row should have failed';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;

  -- Status-dependent CHECKs.
  BEGIN
    INSERT INTO public.weather_observations (session_id, timing, status, location_sample_id, lat_rounded, lon_rounded)
      VALUES (session_a, 'end', 'ok', sample_a, 35.68, 139.77);
    RAISE EXCEPTION 'ok without dt should have failed';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO public.weather_observations (session_id, timing, status) VALUES (session_a, 'end', 'failed');
    RAISE EXCEPTION 'failed without error_code should have failed';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO public.weather_observations (session_id, timing, status, lat_rounded, lon_rounded)
      VALUES (session_a, 'end', 'no_location', 35.68, 139.77);
    RAISE EXCEPTION 'no_location with coordinates should have failed';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO public.weather_observations (session_id, timing, status, error_code) VALUES (session_a, 'middle', 'failed', 'x');
    RAISE EXCEPTION 'unknown timing should have failed';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  -- The referenced sample must belong to the same session.
  BEGIN
    INSERT INTO public.weather_observations
      (session_id, timing, status, location_sample_id, lat_rounded, lon_rounded, dt)
      VALUES (session_a, 'end', 'ok', sample_b, 35.0, 139.0, now());
    RAISE EXCEPTION 'cross-session location sample should have failed';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;

  -- A failed row can be retried in place (status/attempt_count change), identity cannot.
  INSERT INTO public.weather_observations (session_id, timing, status, error_code, location_sample_id, lat_rounded, lon_rounded)
    VALUES (session_a, 'end', 'failed', 'timeout', sample_a, 35.68, 139.77);
  UPDATE public.weather_observations
    SET status = 'ok', error_code = NULL, dt = now(), attempt_count = attempt_count + 1
    WHERE session_id = session_a AND timing = 'end';
  BEGIN
    UPDATE public.weather_observations SET timing = 'start' WHERE session_id = session_a AND timing = 'end';
    RAISE EXCEPTION 'timing update should have failed';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  -- Privileges and RLS.
  IF has_table_privilege('authenticated', 'public.weather_observations', 'INSERT')
     OR has_table_privilege('authenticated', 'public.weather_observations', 'UPDATE')
     OR has_table_privilege('authenticated', 'public.weather_observations', 'DELETE') THEN
    RAISE EXCEPTION 'authenticated must not write weather_observations directly';
  END IF;
  INSERT INTO public.weather_observations (session_id, timing, status) VALUES (session_b, 'start', 'no_location');
  SET LOCAL ROLE authenticated;
  EXECUTE format('SET LOCAL request.jwt.claim.sub = %L', user_a::text);
  IF EXISTS (SELECT 1 FROM public.weather_observations WHERE session_id = session_b) THEN
    RAISE EXCEPTION 'user_a must not see user_b weather rows';
  END IF;
  IF (SELECT count(*) FROM public.weather_observations WHERE session_id = session_a) <> 2 THEN
    RAISE EXCEPTION 'user_a must see their own weather rows';
  END IF;
  RESET ROLE;

  -- User deletion cascade.
  DELETE FROM auth.users WHERE id = user_a;
  IF EXISTS (SELECT 1 FROM public.weather_observations WHERE session_id = session_a) THEN
    RAISE EXCEPTION 'weather_observations must be removed by the user-deletion cascade';
  END IF;
END;
$$;

ROLLBACK;
