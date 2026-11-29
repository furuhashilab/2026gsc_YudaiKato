-- Run against a migrated test database as postgres with ON_ERROR_STOP=1:
-- psql -v ON_ERROR_STOP=1 -f supabase/tests/analysis_eligible_journeys_rls.sql
--
-- analysis_eligible_journeys is only granted to service_role in production (see the
-- migration's comment). This test additionally proves WITH (security_invoker = true)
-- does its job: even if the view were ever granted to authenticated, it would still
-- evaluate journeys/recording_sessions/consent_events RLS as the calling role, not as
-- the view owner (who, as a migration-applying role, can bypass RLS) — so one user
-- could never see another user's Journeys through it.
BEGIN;

DO $$
DECLARE
  user_a uuid := gen_random_uuid();
  user_b uuid := gen_random_uuid();
  session_a uuid := gen_random_uuid();
  session_b uuid := gen_random_uuid();
  journey_a uuid := gen_random_uuid();
  journey_b uuid := gen_random_uuid();
  consent_a uuid;
  consent_b uuid;
  visible_count integer;
BEGIN
  IF has_table_privilege('authenticated', 'public.analysis_eligible_journeys', 'SELECT') THEN
    RAISE EXCEPTION 'analysis_eligible_journeys must not be granted to authenticated in this migration';
  END IF;
  IF NOT has_table_privilege('service_role', 'public.analysis_eligible_journeys', 'SELECT') THEN
    RAISE EXCEPTION 'analysis_eligible_journeys must be granted to service_role';
  END IF;

  INSERT INTO auth.users (id) VALUES (user_a), (user_b);

  INSERT INTO public.consent_events (user_id, event_type, version)
    VALUES (user_a, 'granted', 'v2') RETURNING id INTO consent_a;
  INSERT INTO public.consent_events (user_id, event_type, version)
    VALUES (user_b, 'granted', 'v2') RETURNING id INTO consent_b;

  INSERT INTO public.recording_sessions (id, user_id, consent_event_id)
    VALUES (session_a, user_a, consent_a), (session_b, user_b, consent_b);
  INSERT INTO public.journeys (id, session_id, user_id, started_at, algorithm_version)
    VALUES (journey_a, session_a, user_a, now(), 'v0.1'),
           (journey_b, session_b, user_b, now(), 'v0.1');

  -- As postgres (bypasses RLS), the view must still return both.
  IF (SELECT count(*) FROM public.analysis_eligible_journeys WHERE id IN (journey_a, journey_b)) <> 2 THEN
    RAISE EXCEPTION 'Both Journeys must be eligible before any RLS-as-invoker check';
  END IF;

  -- Temporarily grant to authenticated, purely to exercise security_invoker's
  -- protection; this transaction is rolled back, so production grants are untouched.
  GRANT SELECT ON public.analysis_eligible_journeys TO authenticated;

  SET LOCAL ROLE authenticated;
  EXECUTE format('SET LOCAL request.jwt.claim.sub = %L', user_a::text);

  SELECT count(*) INTO visible_count
    FROM public.analysis_eligible_journeys WHERE id IN (journey_a, journey_b);
  IF visible_count <> 1 THEN
    RAISE EXCEPTION 'security_invoker must scope the view to the calling user''s own rows (RLS), got % visible rows for user_a', visible_count;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.analysis_eligible_journeys WHERE id = journey_a) THEN
    RAISE EXCEPTION 'user_a must still see their own Journey through the view';
  END IF;
  IF EXISTS (SELECT 1 FROM public.analysis_eligible_journeys WHERE id = journey_b) THEN
    RAISE EXCEPTION 'user_a must not see user_b''s Journey through the view (RLS bypass)';
  END IF;

  RESET ROLE;
END;
$$;

ROLLBACK;
