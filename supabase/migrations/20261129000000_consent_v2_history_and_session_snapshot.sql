-- Music Walk Map / Consent history + per-session consent snapshot / 2026-11-29
-- Introduces an append-only consent_events table (granted/withdrawn), replacing
-- the current-state-only research_consents table as the source of truth. This is
-- the "later audit table" the initial_schema.sql migration comment anticipated.
--
-- Decisions:
-- 1. research_consents is NOT dropped. It is backfilled into consent_events
--    (as 'granted' events, preserving original consented_at) and then frozen:
--    application code stops reading/writing it, but existing rows remain for
--    historical reference. No new writes are expected after this migration.
-- 2. consent_events is writable only by service_role. authenticated gets SELECT
--    of their own rows only; there is no INSERT policy/grant for authenticated,
--    so new consent/withdrawal events can only be recorded by the server (API
--    routes using the service-role client), which also chooses event_type and
--    version. created_at is forced to now() by trigger, not client input.
--    version is NOT constrained to a fixed value here (future versions beyond
--    v2 must not require a migration); the application validates it against an
--    allow-list instead.
-- 3. recording_sessions.consent_event_id is a nullable FK snapshot: the specific
--    consent_events row that was active ('granted', current version) when that
--    session was created. It is set once at creation and is immutable afterward
--    (added to the identity-guard trigger). Existing sessions keep it NULL,
--    which is intentional: it is exactly how analysis_eligible_journeys (below)
--    excludes the pre-existing pilot Journeys and dev sessions without any
--    timestamp-based inference.
-- 4. analysis_eligible_journeys is service_role-only (no authenticated grant)
--    and declared WITH (security_invoker = true) so that, if it is ever granted
--    to authenticated in a later migration, it evaluates row security as the
--    calling role rather than the view owner and does not become an accidental
--    cross-user RLS bypass. Withdrawing consent does not retroactively remove a
--    user's past Journeys from this view: a session's consent_event_id keeps
--    pointing at the 'granted' event that was active at recording time, and
--    withdrawal only appends a later, separate 'withdrawn' event. This matches
--    the consent text: "撤回だけでは[過去の記録は]削除されない".
-- 5. Whether a *currently* withdrawn user's sessions are included is therefore
--    a deliberate inclusion, not an oversight: analysis_eligible_journeys answers
--    "was this Journey recorded under a valid v2 consent at the time", not
--    "is this user still consented today".
--
-- Official references:
-- https://supabase.com/docs/guides/database/postgres/row-level-security
-- https://www.postgresql.org/docs/current/sql-createview.html (security_invoker)

BEGIN;

CREATE TABLE public.consent_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  event_type text NOT NULL CHECK (event_type IN ('granted', 'withdrawn')),
  version text NOT NULL CHECK (btrim(version) <> ''),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX consent_events_user_time_idx ON public.consent_events (user_id, created_at);

-- Backfill before any created_at-forcing trigger exists, so original
-- consented_at timestamps are preserved exactly as historical fact.
INSERT INTO public.consent_events (user_id, event_type, version, created_at)
SELECT user_id, 'granted', version, consented_at
FROM public.research_consents
WHERE consented AND consented_at IS NOT NULL;

-- Generic append-only guard, reusable by future history tables (not only this one).
CREATE FUNCTION public.mwm_reject_append_only_update() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  RAISE EXCEPTION '% is append-only; insert a new event instead of updating', TG_TABLE_NAME
    USING ERRCODE = '23514';
END;
$$;
CREATE TRIGGER mwm_consent_events_no_update BEFORE UPDATE ON public.consent_events
  FOR EACH ROW EXECUTE FUNCTION public.mwm_reject_append_only_update();

-- created_at must reflect when the server recorded the event, never client input.
CREATE FUNCTION public.mwm_force_consent_event_created_at() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  NEW.created_at := now();
  RETURN NEW;
END;
$$;
CREATE TRIGGER mwm_consent_events_force_created_at BEFORE INSERT ON public.consent_events
  FOR EACH ROW EXECUTE FUNCTION public.mwm_force_consent_event_created_at();

REVOKE ALL ON FUNCTION public.mwm_reject_append_only_update() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mwm_force_consent_event_created_at() FROM PUBLIC, anon, authenticated;

ALTER TABLE public.consent_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.consent_events FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.consent_events TO service_role;
GRANT SELECT ON TABLE public.consent_events TO authenticated;
CREATE POLICY consent_events_select_own ON public.consent_events
  FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));
-- No INSERT/UPDATE/DELETE policy or grant for authenticated: recording consent
-- or withdrawal is server-only (service_role, via /api/research-consents routes).

-- Per-session snapshot of the consent that was active at recording time.
ALTER TABLE public.recording_sessions
  ADD COLUMN consent_event_id uuid REFERENCES public.consent_events(id);
CREATE INDEX recording_sessions_consent_event_idx ON public.recording_sessions (consent_event_id);

DROP TRIGGER mwm_recording_sessions_identity ON public.recording_sessions;
CREATE TRIGGER mwm_recording_sessions_identity BEFORE UPDATE ON public.recording_sessions
  FOR EACH ROW EXECUTE FUNCTION public.mwm_guard_identity('id', 'user_id', 'consent_event_id');

-- security_invoker: RLS on journeys/recording_sessions/consent_events is checked
-- as the querying role, not the view owner, so granting this view to a
-- non-service role later cannot silently bypass per-user row security.
CREATE VIEW public.analysis_eligible_journeys WITH (security_invoker = true) AS
SELECT j.*, ce.version AS consent_version, ce.created_at AS consented_at
FROM public.journeys j
JOIN public.recording_sessions s ON s.id = j.session_id
JOIN public.consent_events ce ON ce.id = s.consent_event_id
WHERE ce.event_type = 'granted';

REVOKE ALL ON TABLE public.analysis_eligible_journeys FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.analysis_eligible_journeys TO service_role;
-- Intentionally not granted to authenticated: this view is for research
-- analysis scripts (service_role) only, not for the app's own per-user UI.

COMMENT ON TABLE public.consent_events IS
  'Append-only consent history: granted/withdrawn events per user. Current consent state is the latest row per user_id. Writable only via service_role (server-side API); created_at is server-forced.';
COMMENT ON COLUMN public.recording_sessions.consent_event_id IS
  'Immutable snapshot of the consent_events row active when this session was created. NULL for sessions recorded before this migration (pre-existing pilot Journeys and dev sessions): that is what analysis_eligible_journeys uses to exclude them, not a timestamp comparison.';
COMMENT ON VIEW public.analysis_eligible_journeys IS
  'Journeys recorded while a granted consent_events snapshot was attached to their session. A later withdrawal event does NOT remove a user''s past Journeys from this view (it only prevents new sessions from being created) — that mirrors the consent text''s "withdrawal alone does not delete already-recorded data". Filter consent_version to scope analysis to one version (e.g. v2).';
COMMENT ON TABLE public.research_consents IS
  'Deprecated: superseded by consent_events. Retained only for historical v1 data backfilled into consent_events; application code no longer reads or writes this table.';

COMMIT;
