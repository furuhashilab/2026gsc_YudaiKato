-- Run against a migrated test database as postgres with ON_ERROR_STOP=1:
-- psql -v ON_ERROR_STOP=1 -f supabase/tests/analysis_eligible_journeys_v2_v3_only.sql
--
-- analysis_eligible_journeys must contain only Journeys whose session snapshot is a
-- granted v2 or v3 consent (20261203000000, widened to v3 by 20261204000000).
-- v1-consented sessions (pilot/test recordings) and sessions without a snapshot must be
-- excluded, and the view must keep security_invoker = true and its service_role-only
-- grant after being recreated.
BEGIN;

DO $$
DECLARE
  test_user uuid := gen_random_uuid();
  consent_v1 uuid;
  consent_v2 uuid;
  consent_v3 uuid;
  session_v3 uuid := gen_random_uuid();
  journey_v3 uuid := gen_random_uuid();
  session_v1 uuid := gen_random_uuid();
  session_v2 uuid := gen_random_uuid();
  session_none uuid := gen_random_uuid();
  journey_v1 uuid := gen_random_uuid();
  journey_v2 uuid := gen_random_uuid();
  journey_none uuid := gen_random_uuid();
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_class
    WHERE oid = 'public.analysis_eligible_journeys'::regclass
      AND 'security_invoker=true' = ANY (reloptions)
  ) THEN
    RAISE EXCEPTION 'analysis_eligible_journeys must keep security_invoker=true';
  END IF;
  IF has_table_privilege('authenticated', 'public.analysis_eligible_journeys', 'SELECT') THEN
    RAISE EXCEPTION 'analysis_eligible_journeys must not be granted to authenticated';
  END IF;
  IF NOT has_table_privilege('service_role', 'public.analysis_eligible_journeys', 'SELECT') THEN
    RAISE EXCEPTION 'analysis_eligible_journeys must be granted to service_role';
  END IF;

  INSERT INTO auth.users (id) VALUES (test_user);
  INSERT INTO public.consent_events (user_id, event_type, version)
    VALUES (test_user, 'granted', 'v1') RETURNING id INTO consent_v1;
  INSERT INTO public.consent_events (user_id, event_type, version)
    VALUES (test_user, 'granted', 'v2') RETURNING id INTO consent_v2;
  INSERT INTO public.consent_events (user_id, event_type, version)
    VALUES (test_user, 'granted', 'v3') RETURNING id INTO consent_v3;

  INSERT INTO public.recording_sessions (id, user_id, consent_event_id) VALUES
    (session_v1, test_user, consent_v1),
    (session_v2, test_user, consent_v2),
    (session_v3, test_user, consent_v3),
    (session_none, test_user, NULL);
  INSERT INTO public.journeys (id, session_id, user_id, started_at, algorithm_version) VALUES
    (journey_v1, session_v1, test_user, now(), 'v0.2'),
    (journey_v2, session_v2, test_user, now(), 'v0.2'),
    (journey_v3, session_v3, test_user, now(), 'v0.3'),
    (journey_none, session_none, test_user, now(), 'v0.2');

  IF NOT EXISTS (SELECT 1 FROM public.analysis_eligible_journeys WHERE id = journey_v2) THEN
    RAISE EXCEPTION 'v2-consented Journey must be eligible';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.analysis_eligible_journeys WHERE id = journey_v3) THEN
    RAISE EXCEPTION 'v3-consented Journey must be eligible';
  END IF;
  IF EXISTS (SELECT 1 FROM public.analysis_eligible_journeys WHERE id = journey_v1) THEN
    RAISE EXCEPTION 'v1-consented Journey must be excluded';
  END IF;
  IF EXISTS (SELECT 1 FROM public.analysis_eligible_journeys WHERE id = journey_none) THEN
    RAISE EXCEPTION 'Journey without a consent snapshot must be excluded';
  END IF;
  IF (SELECT consent_version FROM public.analysis_eligible_journeys WHERE id = journey_v2) <> 'v2' THEN
    RAISE EXCEPTION 'consent_version column must still be exposed';
  END IF;

  -- Withdrawal after recording does not retroactively remove the Journey.
  INSERT INTO public.consent_events (user_id, event_type, version)
    VALUES (test_user, 'withdrawn', 'v2');
  IF NOT EXISTS (SELECT 1 FROM public.analysis_eligible_journeys WHERE id = journey_v2) THEN
    RAISE EXCEPTION 'a later withdrawal must not remove a past v2 Journey from the view';
  END IF;
END;
$$;

ROLLBACK;
