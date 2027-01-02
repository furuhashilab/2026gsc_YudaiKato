-- Run against a migrated test database as postgres with ON_ERROR_STOP=1:
-- psql -v ON_ERROR_STOP=1 -f supabase/tests/place_results.sql
--
-- Covers 20270104000000_place_results.sql: result CHECKs, idempotent writes,
-- immutability, the sample must belong to the session, pending-session logic,
-- the sample reader returns id/lat/lon only, cascades on sample and user
-- deletion, and that anon/authenticated/service_role cannot use the runner
-- functions while anon/authenticated cannot read the result tables.
BEGIN;

DO $$
DECLARE
  user_a uuid := gen_random_uuid();
  session_a uuid := gen_random_uuid();
  session_b uuid := gen_random_uuid();   -- still recording
  session_c uuid := gen_random_uuid();   -- completed, no samples
  s1 uuid;
  s2 uuid;
  s3 uuid;
  sb uuid;
  n bigint;
  cols text[];
  pending record;
BEGIN
  INSERT INTO auth.users (id) VALUES (user_a);
  INSERT INTO public.recording_sessions (id, user_id, status, started_at, ended_at) VALUES
    (session_a, user_a, 'completed', now() - interval '1 hour', now() - interval '30 minutes'),
    (session_c, user_a, 'completed', now() - interval '20 minutes', now() - interval '10 minutes');
  INSERT INTO public.recording_sessions (id, user_id) VALUES (session_b, user_a);
  INSERT INTO public.location_samples (session_id, recorded_at, latitude, longitude)
    VALUES (session_a, now() - interval '50 minutes', 35.68, 139.76) RETURNING id INTO s1;
  INSERT INTO public.location_samples (session_id, recorded_at, latitude, longitude)
    VALUES (session_a, now() - interval '49 minutes', 35.69, 139.77) RETURNING id INTO s2;
  INSERT INTO public.location_samples (session_id, recorded_at, latitude, longitude)
    VALUES (session_b, now(), 35.0, 139.0) RETURNING id INTO sb;

  -- Pending: session_a (2 samples, no marker) and session_c (0 samples, no marker); not the recording one.
  SELECT count(*) INTO n FROM public.mwm_auto_pending_sessions('place-v1', 'geofabrik-japan-270101')
    WHERE session_id IN (session_a, session_b, session_c);
  IF n <> 2 THEN RAISE EXCEPTION 'expected 2 pending sessions, got %', n; END IF;
  SELECT * INTO pending FROM public.mwm_auto_pending_sessions('place-v1', 'geofabrik-japan-270101')
    WHERE session_id = session_a;
  IF pending.sample_count <> 2 OR pending.classified_sample_count IS NOT NULL THEN
    RAISE EXCEPTION 'pending counts wrong for session_a';
  END IF;

  -- Sample reader: id, latitude, longitude only; nothing for a recording session.
  SELECT array_agg(a ORDER BY o) INTO cols
    FROM pg_proc p, unnest(p.proargnames, p.proargmodes::text[]) WITH ORDINALITY AS u(a, m, o)
    WHERE p.proname = 'mwm_auto_session_samples' AND u.m = 't';
  IF cols IS DISTINCT FROM ARRAY['id', 'latitude', 'longitude'] THEN
    RAISE EXCEPTION 'mwm_auto_session_samples must return id, latitude, longitude only (got %)', cols;
  END IF;
  SELECT count(*) INTO n FROM public.mwm_auto_session_samples(session_a);
  IF n <> 2 THEN RAISE EXCEPTION 'expected 2 samples, got %', n; END IF;
  SELECT count(*) INTO n FROM public.mwm_auto_session_samples(session_b);
  IF n <> 0 THEN RAISE EXCEPTION 'recording session samples must not be returned'; END IF;

  -- Write results and marker (as the runner does), twice: no new rows the second time.
  FOR i IN 1..2 LOOP
    INSERT INTO public.location_sample_places
      (location_sample_id, session_id, category, categories, classifier_version, osm_version)
    VALUES
      (s1, session_a, 'station', ARRAY['station', 'railway'], 'place-v1', 'geofabrik-japan-270101'),
      (s2, session_a, 'other', '{}', 'place-v1', 'geofabrik-japan-270101')
    ON CONFLICT DO NOTHING;
    INSERT INTO public.session_place_classifications (session_id, classifier_version, osm_version, classified_sample_count)
    VALUES (session_a, 'place-v1', 'geofabrik-japan-270101', 2)
    ON CONFLICT (session_id, classifier_version, osm_version)
      DO UPDATE SET classified_sample_count = EXCLUDED.classified_sample_count, classified_at = now();
  END LOOP;
  SELECT count(*) INTO n FROM public.location_sample_places WHERE session_id = session_a;
  IF n <> 2 THEN RAISE EXCEPTION 'expected 2 result rows after two writes, got %', n; END IF;

  -- A new version is a separate row.
  INSERT INTO public.location_sample_places
    (location_sample_id, session_id, category, categories, classifier_version, osm_version)
  VALUES (s1, session_a, 'station', ARRAY['station'], 'place-v2', 'geofabrik-japan-270101');
  SELECT count(*) INTO n FROM public.location_sample_places WHERE location_sample_id = s1;
  IF n <> 2 THEN RAISE EXCEPTION 'a new classifier version must add a row'; END IF;

  -- Marked session is no longer pending; a new sample makes it pending again.
  SELECT count(*) INTO n FROM public.mwm_auto_pending_sessions('place-v1', 'geofabrik-japan-270101')
    WHERE session_id = session_a;
  IF n <> 0 THEN RAISE EXCEPTION 'marked session must not be pending'; END IF;
  INSERT INTO public.location_samples (session_id, recorded_at, latitude, longitude)
    VALUES (session_a, now() - interval '48 minutes', 35.70, 139.78) RETURNING id INTO s3;
  SELECT * INTO pending FROM public.mwm_auto_pending_sessions('place-v1', 'geofabrik-japan-270101')
    WHERE session_id = session_a;
  IF pending.sample_count <> 3 OR pending.classified_sample_count <> 2 THEN
    RAISE EXCEPTION 'session with a new sample must be pending again';
  END IF;
  -- Still pending for another OSM version.
  SELECT count(*) INTO n FROM public.mwm_auto_pending_sessions('place-v1', 'geofabrik-japan-270601')
    WHERE session_id = session_a;
  IF n <> 1 THEN RAISE EXCEPTION 'other OSM version must be pending'; END IF;

  -- The sample must belong to the session.
  BEGIN
    INSERT INTO public.location_sample_places
      (location_sample_id, session_id, category, categories, classifier_version, osm_version)
    VALUES (sb, session_a, 'other', '{}', 'place-v1', 'geofabrik-japan-270101');
    RAISE EXCEPTION 'sample from another session should have failed';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;

  -- CHECKs.
  BEGIN
    INSERT INTO public.location_sample_places
      (location_sample_id, session_id, category, categories, classifier_version, osm_version)
    VALUES (s3, session_a, 'other', ARRAY['park'], 'place-v1', 'geofabrik-japan-270101');
    RAISE EXCEPTION 'other with hits should have failed';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO public.location_sample_places
      (location_sample_id, session_id, category, categories, classifier_version, osm_version)
    VALUES (s3, session_a, 'station', '{}', 'place-v1', 'geofabrik-japan-270101');
    RAISE EXCEPTION 'station without hits should have failed';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO public.location_sample_places
      (location_sample_id, session_id, category, categories, classifier_version, osm_version)
    VALUES (s3, session_a, 'station', ARRAY['park', 'station'], 'place-v1', 'geofabrik-japan-270101');
    RAISE EXCEPTION 'primary not first hit should have failed';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO public.location_sample_places
      (location_sample_id, session_id, category, categories, classifier_version, osm_version)
    VALUES (s3, session_a, 'beach', ARRAY['beach'], 'place-v1', 'geofabrik-japan-270101');
    RAISE EXCEPTION 'unknown category should have failed';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO public.location_sample_places
      (location_sample_id, session_id, category, categories, classifier_version, osm_version)
    VALUES (s3, session_a, 'other', '{}', 'v1', 'geofabrik-japan-270101');
    RAISE EXCEPTION 'bad classifier_version should have failed';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  -- Results are immutable; marker identity is guarded.
  BEGIN
    UPDATE public.location_sample_places SET category = 'park', categories = ARRAY['park'] WHERE location_sample_id = s1;
    RAISE EXCEPTION 'result update should have failed';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    UPDATE public.session_place_classifications SET osm_version = 'x' WHERE session_id = session_a;
    RAISE EXCEPTION 'marker identity update should have failed';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  -- Deleting a sample deletes its results; deleting the user deletes everything.
  DELETE FROM public.location_samples WHERE id = s2;
  SELECT count(*) INTO n FROM public.location_sample_places WHERE location_sample_id = s2;
  IF n <> 0 THEN RAISE EXCEPTION 'results must cascade with the sample'; END IF;
  DELETE FROM auth.users WHERE id = user_a;
  SELECT count(*) INTO n FROM public.location_sample_places WHERE session_id = session_a;
  IF n <> 0 THEN RAISE EXCEPTION 'results must cascade with the user'; END IF;
  SELECT count(*) INTO n FROM public.session_place_classifications WHERE session_id = session_a;
  IF n <> 0 THEN RAISE EXCEPTION 'marker must cascade with the user'; END IF;

  -- Privileges.
  IF has_table_privilege('anon', 'public.location_sample_places', 'SELECT')
     OR has_table_privilege('authenticated', 'public.location_sample_places', 'SELECT')
     OR has_table_privilege('authenticated', 'public.location_sample_places', 'INSERT')
     OR has_table_privilege('anon', 'public.session_place_classifications', 'SELECT')
     OR has_table_privilege('authenticated', 'public.session_place_classifications', 'SELECT')
     OR has_table_privilege('anon', 'public.automation_runs', 'SELECT')
     OR has_table_privilege('authenticated', 'public.automation_runs', 'SELECT') THEN
    RAISE EXCEPTION 'anon/authenticated must not access the result tables';
  END IF;
  IF NOT has_table_privilege('service_role', 'public.location_sample_places', 'SELECT') THEN
    RAISE EXCEPTION 'service_role must read results (app server API)';
  END IF;
  IF has_function_privilege('anon', 'public.mwm_auto_session_samples(uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.mwm_auto_session_samples(uuid)', 'EXECUTE')
     OR has_function_privilege('service_role', 'public.mwm_auto_session_samples(uuid)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.mwm_auto_pending_sessions(text, text)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.mwm_auto_pending_sessions(text, text)', 'EXECUTE')
     OR has_function_privilege('service_role', 'public.mwm_auto_pending_sessions(text, text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'runner functions must not be executable by anon/authenticated/service_role';
  END IF;
END;
$$;

ROLLBACK;
