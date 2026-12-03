-- Run against a migrated test database as postgres with ON_ERROR_STOP=1:
-- psql -v ON_ERROR_STOP=1 -f supabase/tests/p1_cascade_delete.sql
--
-- scripts/delete-user-data.mts relies solely on the auth.users -> profiles ->
-- recording_sessions FK cascade. This proves the P1 tables ride that cascade:
-- deleting the auth user removes transport_segments and mood_responses, and
-- deleting a listening_event removes the retrospective mood that points at it.
BEGIN;

DO $$
DECLARE
  test_user uuid := gen_random_uuid();
  test_session uuid := gen_random_uuid();
  track_id uuid;
  event_id uuid := gen_random_uuid();
BEGIN
  INSERT INTO auth.users (id) VALUES (test_user);
  INSERT INTO public.recording_sessions (id, user_id) VALUES (test_session, test_user);
  INSERT INTO public.tracks (title, artist_name) VALUES ('Song', 'Artist') RETURNING id INTO track_id;
  INSERT INTO public.listening_events (id, session_id, track_id, external_event_key, started_at)
    VALUES (event_id, test_session, track_id, 'cascade-test-' || event_id, now());

  PERFORM public.mwm_switch_transport_mode(test_session, 'walk', now(), 'evt');
  PERFORM public.mwm_set_mood_response(test_session, 'start', NULL, 'happy', NULL, now());
  PERFORM public.mwm_set_mood_response(test_session, 'retrospective', event_id, 'sad', NULL, now());

  DELETE FROM public.listening_events WHERE id = event_id;
  IF EXISTS (SELECT 1 FROM public.mood_responses WHERE listening_event_id = event_id) THEN
    RAISE EXCEPTION 'deleting a listening_event must cascade to its retrospective mood';
  END IF;

  DELETE FROM auth.users WHERE id = test_user;
  IF EXISTS (SELECT 1 FROM public.transport_segments WHERE session_id = test_session) THEN
    RAISE EXCEPTION 'transport_segments must be removed by the user-deletion cascade';
  END IF;
  IF EXISTS (SELECT 1 FROM public.mood_responses WHERE session_id = test_session) THEN
    RAISE EXCEPTION 'mood_responses must be removed by the user-deletion cascade';
  END IF;
END;
$$;

ROLLBACK;
