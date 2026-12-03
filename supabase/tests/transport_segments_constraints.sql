-- Run against a migrated test database as postgres with ON_ERROR_STOP=1:
-- psql -v ON_ERROR_STOP=1 -f supabase/tests/transport_segments_constraints.sql
--
-- Covers: live switch RPC (close/open, idempotency, stale requests), the no-overlap
-- EXCLUDE constraint on active rows, post-hoc replacement keeping unchanged rows and
-- superseding (not deleting) replaced ones, identity guard, and owner-only RLS.
BEGIN;

DO $$
DECLARE
  user_a uuid := gen_random_uuid();
  user_b uuid := gen_random_uuid();
  session_a uuid := gen_random_uuid();
  session_b uuid := gen_random_uuid();
  t0 timestamptz := '2026-12-03T09:00:00Z';
  first_id uuid;
  second_id uuid;
  replay_id uuid;
  active_count integer;
  superseded_count integer;
BEGIN
  INSERT INTO auth.users (id) VALUES (user_a), (user_b);
  INSERT INTO public.recording_sessions (id, user_id) VALUES (session_a, user_a), (session_b, user_b);

  -- Live: walk from t0, then train from t0+10min.
  SELECT id INTO first_id FROM public.mwm_switch_transport_mode(session_a, 'walk', t0, 'evt-1');
  SELECT id INTO second_id FROM public.mwm_switch_transport_mode(session_a, 'train', t0 + interval '10 min', 'evt-2');

  IF (SELECT ended_at FROM public.transport_segments WHERE id = first_id) <> t0 + interval '10 min' THEN
    RAISE EXCEPTION 'switch must close the previously open segment at the switch time';
  END IF;
  IF (SELECT ended_at FROM public.transport_segments WHERE id = second_id) IS NOT NULL THEN
    RAISE EXCEPTION 'the new segment must stay open';
  END IF;

  -- Idempotent replay of evt-2.
  SELECT id INTO replay_id FROM public.mwm_switch_transport_mode(session_a, 'train', t0 + interval '10 min', 'evt-2');
  IF replay_id <> second_id THEN
    RAISE EXCEPTION 'replaying the same client_event_id must return the existing row';
  END IF;
  IF (SELECT count(*) FROM public.transport_segments WHERE session_id = session_a) <> 2 THEN
    RAISE EXCEPTION 'replay must not insert a new row';
  END IF;

  -- Stale (not after the open segment's start) switch is rejected.
  BEGIN
    PERFORM public.mwm_switch_transport_mode(session_a, 'bus', t0 + interval '5 min', 'evt-stale');
    RAISE EXCEPTION 'stale switch should have failed';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  -- Overlapping active rows are rejected by the EXCLUDE constraint.
  BEGIN
    INSERT INTO public.transport_segments (session_id, mode, started_at, ended_at, source)
      VALUES (session_a, 'bus', t0 + interval '2 min', t0 + interval '3 min', 'post');
    RAISE EXCEPTION 'overlapping active segment should have failed';
  EXCEPTION WHEN exclusion_violation THEN NULL;
  END;

  -- Another user's session does not conflict with session_a.
  INSERT INTO public.transport_segments (session_id, mode, started_at, ended_at, source)
    VALUES (session_b, 'car', t0, t0 + interval '1 hour', 'post');

  -- Identity guard: mode/started_at of an existing row cannot be rewritten.
  BEGIN
    UPDATE public.transport_segments SET mode = 'bus' WHERE id = first_id;
    RAISE EXCEPTION 'mode update should have failed';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  -- post 'live' constraint: post rows cannot carry a client_event_id.
  BEGIN
    INSERT INTO public.transport_segments (session_id, mode, started_at, source, client_event_id)
      VALUES (session_b, 'walk', t0 + interval '2 hour', 'post', 'x');
    RAISE EXCEPTION 'post row with client_event_id should have failed';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  -- Post-hoc replacement: keep walk unchanged, change train's end and add a bus gap-filler.
  PERFORM public.mwm_replace_transport_timeline(session_a, jsonb_build_array(
    jsonb_build_object('id', first_id, 'mode', 'walk', 'started_at', t0, 'ended_at', t0 + interval '10 min'),
    jsonb_build_object('id', second_id, 'mode', 'train', 'started_at', t0 + interval '10 min', 'ended_at', t0 + interval '30 min'),
    jsonb_build_object('mode', 'bus', 'started_at', t0 + interval '30 min', 'ended_at', t0 + interval '40 min')
  ));

  SELECT count(*) INTO active_count FROM public.transport_segments
    WHERE session_id = session_a AND superseded_at IS NULL;
  SELECT count(*) INTO superseded_count FROM public.transport_segments
    WHERE session_id = session_a AND superseded_at IS NOT NULL;
  IF active_count <> 3 OR superseded_count <> 1 THEN
    RAISE EXCEPTION 'expected 3 active / 1 superseded, got % / %', active_count, superseded_count;
  END IF;
  IF (SELECT superseded_at FROM public.transport_segments WHERE id = first_id) IS NOT NULL THEN
    RAISE EXCEPTION 'unchanged live row must be kept';
  END IF;
  IF (SELECT superseded_at FROM public.transport_segments WHERE id = second_id) IS NULL THEN
    RAISE EXCEPTION 'changed live row must be superseded, not deleted or rewritten';
  END IF;
  IF (SELECT count(*) FROM public.transport_segments
      WHERE session_id = session_a AND superseded_at IS NULL AND source = 'post') <> 2 THEN
    RAISE EXCEPTION 'changed and new rows must be inserted as source=post';
  END IF;

  -- Replacing with an overlapping timeline fails atomically.
  BEGIN
    PERFORM public.mwm_replace_transport_timeline(session_a, jsonb_build_array(
      jsonb_build_object('mode', 'walk', 'started_at', t0, 'ended_at', t0 + interval '20 min'),
      jsonb_build_object('mode', 'car', 'started_at', t0 + interval '15 min', 'ended_at', t0 + interval '25 min')
    ));
    RAISE EXCEPTION 'overlapping replacement should have failed';
  EXCEPTION WHEN exclusion_violation THEN NULL;
  END;
  IF (SELECT count(*) FROM public.transport_segments
      WHERE session_id = session_a AND superseded_at IS NULL) <> 3 THEN
    RAISE EXCEPTION 'failed replacement must leave the previous timeline intact';
  END IF;

  -- Empty timeline supersedes everything.
  PERFORM public.mwm_replace_transport_timeline(session_b, '[]'::jsonb);
  IF EXISTS (SELECT 1 FROM public.transport_segments WHERE session_id = session_b AND superseded_at IS NULL) THEN
    RAISE EXCEPTION 'empty replacement must supersede all active rows';
  END IF;

  -- Privileges: authenticated may only SELECT, RPCs are service_role only.
  IF has_table_privilege('authenticated', 'public.transport_segments', 'INSERT')
     OR has_table_privilege('authenticated', 'public.transport_segments', 'UPDATE')
     OR has_table_privilege('authenticated', 'public.transport_segments', 'DELETE') THEN
    RAISE EXCEPTION 'authenticated must not write transport_segments directly';
  END IF;
  IF has_function_privilege('authenticated',
       'public.mwm_switch_transport_mode(uuid, text, timestamptz, text)', 'EXECUTE')
     OR has_function_privilege('authenticated',
       'public.mwm_replace_transport_timeline(uuid, jsonb)', 'EXECUTE') THEN
    RAISE EXCEPTION 'transport RPCs must not be executable by authenticated';
  END IF;

  -- RLS: user_a sees only their own session's rows.
  SET LOCAL ROLE authenticated;
  EXECUTE format('SET LOCAL request.jwt.claim.sub = %L', user_a::text);
  IF EXISTS (SELECT 1 FROM public.transport_segments WHERE session_id = session_b) THEN
    RAISE EXCEPTION 'user_a must not see user_b transport rows';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.transport_segments WHERE session_id = session_a) THEN
    RAISE EXCEPTION 'user_a must see their own transport rows';
  END IF;
  RESET ROLE;
END;
$$;

ROLLBACK;
