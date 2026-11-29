-- Run against a migrated test database as postgres with ON_ERROR_STOP=1:
-- psql -v ON_ERROR_STOP=1 -f supabase/tests/consent_events_append_only.sql
BEGIN;

DO $$
DECLARE
  test_user_id uuid := gen_random_uuid();
  event_id uuid;
  forced_created_at timestamptz;
BEGIN
  INSERT INTO auth.users (id) VALUES (test_user_id);

  -- Even when the caller supplies an old created_at, the BEFORE INSERT trigger
  -- must force it to now() (server-controlled, never client input).
  INSERT INTO public.consent_events (user_id, event_type, version, created_at)
    VALUES (test_user_id, 'granted', 'v1', '2000-01-01T00:00:00Z')
    RETURNING id, created_at INTO event_id, forced_created_at;
  IF forced_created_at < now() - interval '1 minute' THEN
    RAISE EXCEPTION 'created_at must be forced to now(), got %', forced_created_at;
  END IF;

  -- Append-only: UPDATE must always be rejected, even as a privileged role.
  BEGIN
    UPDATE public.consent_events SET event_type = 'withdrawn' WHERE id = event_id;
    RAISE EXCEPTION 'Expected append-only UPDATE rejection';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  -- Only service_role may write; authenticated may only read its own rows.
  IF has_table_privilege('authenticated', 'public.consent_events', 'INSERT') THEN
    RAISE EXCEPTION 'authenticated must not have INSERT on consent_events';
  END IF;
  IF has_table_privilege('authenticated', 'public.consent_events', 'UPDATE') THEN
    RAISE EXCEPTION 'authenticated must not have UPDATE on consent_events';
  END IF;
  IF has_table_privilege('authenticated', 'public.consent_events', 'DELETE') THEN
    RAISE EXCEPTION 'authenticated must not have DELETE on consent_events';
  END IF;
  IF NOT has_table_privilege('authenticated', 'public.consent_events', 'SELECT') THEN
    RAISE EXCEPTION 'authenticated should still be able to SELECT its own consent_events';
  END IF;
  IF NOT has_table_privilege('service_role', 'public.consent_events', 'INSERT') THEN
    RAISE EXCEPTION 'service_role must retain INSERT on consent_events';
  END IF;
END;
$$;

ROLLBACK;
