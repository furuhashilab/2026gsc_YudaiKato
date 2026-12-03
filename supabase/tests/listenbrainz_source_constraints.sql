-- Run against a migrated test database as postgres with ON_ERROR_STOP=1:
-- psql -v ON_ERROR_STOP=1 -f supabase/tests/listenbrainz_source_constraints.sql
--
-- Covers 20261204000000_listenbrainz_source.sql: per-provider username columns on
-- music_accounts (Last.fm and ListenBrainz rows side by side), listening_events
-- source / start_time_method / ended_at constraints, listening_events staying
-- append-only, provider-prefixed external_event_key uniqueness, and the v0.3
-- end_method values on join_results.
BEGIN;

DO $$
DECLARE
  test_user uuid := gen_random_uuid();
  test_session uuid := gen_random_uuid();
  test_journey uuid := gen_random_uuid();
  test_track uuid;
  lb_event uuid;
  run_id uuid;
BEGIN
  INSERT INTO auth.users (id) VALUES (test_user);

  -- music_accounts: both providers for the same user.
  INSERT INTO public.music_accounts (user_id, provider, lastfm_username) VALUES (test_user, 'lastfm', 'legacy');
  INSERT INTO public.music_accounts (user_id, provider, listenbrainz_username) VALUES (test_user, 'listenbrainz', 'lb_user');
  IF (SELECT count(*) FROM public.music_accounts WHERE user_id = test_user) <> 2 THEN
    RAISE EXCEPTION 'a user must be able to hold a Last.fm and a ListenBrainz row';
  END IF;
  BEGIN
    INSERT INTO public.music_accounts (user_id, provider, listenbrainz_username) VALUES (test_user, 'listenbrainz', 'dup');
    RAISE EXCEPTION 'second listenbrainz row should have failed';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO public.music_accounts (user_id, provider, lastfm_username)
      VALUES (gen_random_uuid(), 'listenbrainz', 'wrong_column');
    RAISE EXCEPTION 'listenbrainz row with lastfm_username should have failed';
  EXCEPTION WHEN check_violation OR foreign_key_violation THEN NULL;
  END;
  BEGIN
    UPDATE public.music_accounts SET listenbrainz_username = '  ' WHERE user_id = test_user AND provider = 'listenbrainz';
    RAISE EXCEPTION 'blank listenbrainz_username should have failed';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    UPDATE public.music_accounts SET listenbrainz_username = 'x' WHERE user_id = test_user AND provider = 'lastfm';
    RAISE EXCEPTION 'lastfm row with listenbrainz_username should have failed';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  -- listening_events.
  INSERT INTO public.recording_sessions (id, user_id) VALUES (test_session, test_user);
  INSERT INTO public.tracks (title, artist_name) VALUES ('todayyyyy', '[Alexandros]') RETURNING id INTO test_track;

  -- Legacy-style insert (no new columns) still works and defaults to source_start.
  INSERT INTO public.listening_events (session_id, track_id, external_event_key, started_at)
    VALUES (test_session, test_track, 'lastfm:legacy:1796285086:x:y', '2026-12-03T08:04:46Z');
  IF (SELECT start_time_method FROM public.listening_events WHERE external_event_key = 'lastfm:legacy:1796285086:x:y')
     <> 'source_start' THEN
    RAISE EXCEPTION 'legacy inserts must default to source_start';
  END IF;

  INSERT INTO public.listening_events
    (session_id, track_id, external_event_key, started_at, ended_at, source, start_time_method)
    VALUES (test_session, test_track, 'listenbrainz:lb_user:1796285315:x:y',
            '2026-12-03T08:04:46Z', '2026-12-03T08:08:35Z', 'listenbrainz_listen', 'end_minus_duration')
    RETURNING id INTO lb_event;

  -- Same artist/track/second from another provider is a different key.
  INSERT INTO public.listening_events (session_id, track_id, external_event_key, started_at, source)
    VALUES (test_session, test_track, 'lastfm:lb_user:1796285315:x:y', '2026-12-03T08:08:35Z', 'lastfm_scrobble');

  BEGIN
    INSERT INTO public.listening_events (session_id, track_id, external_event_key, started_at, ended_at, source)
      VALUES (test_session, test_track, 'listenbrainz:k1', '2026-12-03T08:08:35Z', '2026-12-03T08:04:46Z', 'listenbrainz_listen');
    RAISE EXCEPTION 'ended_at before started_at should have failed';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO public.listening_events (session_id, track_id, external_event_key, started_at, source, start_time_method)
      VALUES (test_session, test_track, 'listenbrainz:k2', now(), 'listenbrainz_listen', 'guessed');
    RAISE EXCEPTION 'unknown start_time_method should have failed';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO public.listening_events (session_id, track_id, external_event_key, started_at, source)
      VALUES (test_session, test_track, 'spotify:k3', now(), 'spotify');
    RAISE EXCEPTION 'unknown source should have failed';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    UPDATE public.listening_events SET ended_at = now() WHERE id = lb_event;
    RAISE EXCEPTION 'listening_events update should have failed';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  -- join_results accepts v0.3 end methods and the start-unknown row shape.
  INSERT INTO public.journeys (id, session_id, user_id, started_at, algorithm_version)
    VALUES (test_journey, test_session, test_user, now(), 'v0.3');
  SELECT id INTO run_id FROM public.create_join_run_with_results(test_journey, 'v0.3', '{}'::jsonb, (
    SELECT jsonb_agg(row_data) FROM (
      SELECT jsonb_build_object('listening_event_id', lb_event, 'estimated_ended_at', '2026-12-03T08:08:35Z',
        'end_method', 'source_end', 'match_status', 'unmatched', 'location_sample_count', 0,
        'warnings', '[]'::jsonb) AS row_data
      UNION ALL
      SELECT jsonb_build_object('listening_event_id', e.id, 'estimated_ended_at', '2026-12-03T08:06:00Z',
        'end_method', 'source_end_and_next_track', 'match_status', 'unmatched', 'location_sample_count', 0,
        'warnings', '[]'::jsonb)
      FROM public.listening_events e WHERE e.external_event_key = 'lastfm:legacy:1796285086:x:y'
      UNION ALL
      -- unknown_start events: no estimated end, end_method unknown.
      SELECT jsonb_build_object('listening_event_id', e.id, 'estimated_ended_at', NULL,
        'end_method', 'unknown', 'match_status', 'unmatched', 'location_sample_count', 0,
        'warnings', '["start_time_unknown"]'::jsonb)
      FROM public.listening_events e WHERE e.external_event_key = 'lastfm:lb_user:1796285315:x:y'
    ) AS rows_
  ));
  IF (SELECT count(*) FROM public.join_results WHERE join_run_id = run_id) <> 3 THEN
    RAISE EXCEPTION 'v0.3 end methods and the start-unknown row must all be saved';
  END IF;
END;
$$;

ROLLBACK;
