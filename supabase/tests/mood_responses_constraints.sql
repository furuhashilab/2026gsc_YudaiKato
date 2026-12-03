-- Run against a migrated test database as postgres with ON_ERROR_STOP=1:
-- psql -v ON_ERROR_STOP=1 -f supabase/tests/mood_responses_constraints.sql
--
-- Covers: 4-choice CHECK, note only for 'other' (<=120 chars), timing/listening_event
-- pairing, one answer per (session, start|end) and per (session, listening_event),
-- overwrite/clear via mwm_set_mood_response, cross-session listening_event rejection,
-- instrument_version default, and owner-only RLS.
BEGIN;

DO $$
DECLARE
  user_a uuid := gen_random_uuid();
  user_b uuid := gen_random_uuid();
  session_a uuid := gen_random_uuid();
  session_b uuid := gen_random_uuid();
  track_id uuid;
  event_a uuid := gen_random_uuid();
  event_b uuid := gen_random_uuid();
  saved public.mood_responses;
BEGIN
  INSERT INTO auth.users (id) VALUES (user_a), (user_b);
  INSERT INTO public.recording_sessions (id, user_id) VALUES (session_a, user_a), (session_b, user_b);
  INSERT INTO public.tracks (title, artist_name) VALUES ('Song', 'Artist') RETURNING id INTO track_id;
  INSERT INTO public.listening_events (id, session_id, track_id, external_event_key, started_at) VALUES
    (event_a, session_a, track_id, 'mood-test-a-' || event_a, now()),
    (event_b, session_b, track_id, 'mood-test-b-' || event_b, now());

  -- Insert then overwrite the start answer.
  SELECT * INTO saved FROM public.mwm_set_mood_response(session_a, 'start', NULL, 'happy', NULL, '2026-12-03T09:00:00Z');
  IF saved.instrument_version <> '2025gsc-4choice-v1' THEN
    RAISE EXCEPTION 'instrument_version default must be 2025gsc-4choice-v1';
  END IF;
  SELECT * INTO saved FROM public.mwm_set_mood_response(session_a, 'start', NULL, 'other', 'ねむい', '2026-12-03T09:01:00Z');
  IF saved.mood <> 'other' OR saved.note <> 'ねむい' OR saved.answered_at <> '2026-12-03T09:01:00Z' THEN
    RAISE EXCEPTION 'overwrite must update mood, note and answered_at';
  END IF;
  IF (SELECT count(*) FROM public.mood_responses WHERE session_id = session_a AND timing = 'start') <> 1 THEN
    RAISE EXCEPTION 'start answer must stay a single row';
  END IF;

  -- Retrospective per listening_event; overwrite keeps one row.
  PERFORM public.mwm_set_mood_response(session_a, 'retrospective', event_a, 'sad', NULL, now());
  PERFORM public.mwm_set_mood_response(session_a, 'retrospective', event_a, 'soso', NULL, now());
  IF (SELECT mood FROM public.mood_responses WHERE listening_event_id = event_a) <> 'soso'
     OR (SELECT count(*) FROM public.mood_responses WHERE listening_event_id = event_a) <> 1 THEN
    RAISE EXCEPTION 'retrospective overwrite must keep one row with the latest mood';
  END IF;

  -- Clear (mood NULL) deletes only the targeted row.
  PERFORM public.mwm_set_mood_response(session_a, 'retrospective', event_a, NULL, NULL, now());
  IF EXISTS (SELECT 1 FROM public.mood_responses WHERE listening_event_id = event_a) THEN
    RAISE EXCEPTION 'clearing must delete the retrospective row';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.mood_responses WHERE session_id = session_a AND timing = 'start') THEN
    RAISE EXCEPTION 'clearing a retrospective answer must not touch the start answer';
  END IF;

  -- CHECKs.
  BEGIN
    INSERT INTO public.mood_responses (session_id, timing, mood, answered_at) VALUES (session_a, 'end', 'angry', now());
    RAISE EXCEPTION 'unknown mood should have failed';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO public.mood_responses (session_id, timing, mood, note, answered_at) VALUES (session_a, 'end', 'happy', 'memo', now());
    RAISE EXCEPTION 'note on non-other mood should have failed';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO public.mood_responses (session_id, timing, mood, note, answered_at)
      VALUES (session_a, 'end', 'other', repeat('あ', 121), now());
    RAISE EXCEPTION '121-char note should have failed';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  INSERT INTO public.mood_responses (session_id, timing, mood, note, answered_at)
    VALUES (session_a, 'end', 'other', repeat('あ', 120), now());
  BEGIN
    INSERT INTO public.mood_responses (session_id, timing, mood, answered_at) VALUES (session_a, 'end', 'sad', now());
    RAISE EXCEPTION 'second end answer should have failed';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO public.mood_responses (session_id, timing, listening_event_id, mood, answered_at)
      VALUES (session_a, 'start', event_a, 'sad', now());
    RAISE EXCEPTION 'start answer with listening_event_id should have failed';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO public.mood_responses (session_id, timing, mood, answered_at)
      VALUES (session_a, 'retrospective', 'sad', now());
    RAISE EXCEPTION 'retrospective answer without listening_event_id should have failed';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  -- A retrospective answer cannot point at another session's listening_event.
  BEGIN
    PERFORM public.mwm_set_mood_response(session_a, 'retrospective', event_b, 'happy', NULL, now());
    RAISE EXCEPTION 'cross-session listening_event should have failed';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;

  -- Identity guard.
  BEGIN
    UPDATE public.mood_responses SET timing = 'end' WHERE session_id = session_a AND timing = 'start';
    RAISE EXCEPTION 'timing update should have failed';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  -- Privileges.
  IF has_table_privilege('authenticated', 'public.mood_responses', 'INSERT')
     OR has_table_privilege('authenticated', 'public.mood_responses', 'UPDATE')
     OR has_table_privilege('authenticated', 'public.mood_responses', 'DELETE') THEN
    RAISE EXCEPTION 'authenticated must not write mood_responses directly';
  END IF;
  IF has_function_privilege('authenticated',
       'public.mwm_set_mood_response(uuid, text, uuid, text, text, timestamptz)', 'EXECUTE') THEN
    RAISE EXCEPTION 'mood RPC must not be executable by authenticated';
  END IF;

  PERFORM public.mwm_set_mood_response(session_b, 'start', NULL, 'happy', NULL, now());
  SET LOCAL ROLE authenticated;
  EXECUTE format('SET LOCAL request.jwt.claim.sub = %L', user_a::text);
  IF EXISTS (SELECT 1 FROM public.mood_responses WHERE session_id = session_b) THEN
    RAISE EXCEPTION 'user_a must not see user_b mood rows';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.mood_responses WHERE session_id = session_a) THEN
    RAISE EXCEPTION 'user_a must see their own mood rows';
  END IF;
  RESET ROLE;
END;
$$;

ROLLBACK;
