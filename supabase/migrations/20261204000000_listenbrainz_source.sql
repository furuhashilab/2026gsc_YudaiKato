-- Music Walk Map / Switch the listening-history source to ListenBrainz / 2026-12-04
--
-- Background: from 2026-12-01 the Last.fm API requires the API key owner to have
-- a Pro subscription (error 33), so confirmed-scrobble ingestion stopped. New
-- listening history comes from ListenBrainz (participants link Spotify to it).
--
-- Decisions:
-- 1. music_accounts gains provider 'listenbrainz' with its own username column.
--    Existing Last.fm rows are not modified or deleted. A user may hold both rows
--    (UNIQUE(user_id, provider) is unchanged). Exactly one username column is set,
--    matching the provider.
-- 2. listening_events gains:
--      ended_at           -- end of playback when the source provides it
--      start_time_method  -- how started_at was obtained:
--        source_start        the source timestamp is the start (Last.fm, and
--                            ListenBrainz listens not imported from Spotify)
--        end_minus_duration  ListenBrainz Spotify import: listened_at is the END of
--                            playback, start = listened_at - duration_ms
--        unknown_start       Spotify import without a duration: start unknown,
--                            started_at holds listened_at only as a placeholder and
--                            the event is excluded from the time join
--    Existing rows (all Last.fm) get 'source_start' via the column default.
--    listening_events stays append-only (the UPDATE-rejecting trigger is kept).
--    external_event_key already starts with the provider ('lastfm:...'); new keys
--    start with 'listenbrainz:'.
-- 3. join_results.end_method accepts the time-join v0.3 values:
--      source_end                 segment ends at the source end time
--      source_end_and_next_track  the next track started earlier and cut it
-- 4. analysis_eligible_journeys includes sessions recorded under v2 or v3 consent
--    (v3 = v2 + ListenBrainz as the listening-history source).

BEGIN;

-- (1) music_accounts ----------------------------------------------------------
ALTER TABLE public.music_accounts DROP CONSTRAINT music_accounts_provider_check;
ALTER TABLE public.music_accounts ADD CONSTRAINT music_accounts_provider_check
  CHECK (provider IN ('lastfm', 'listenbrainz'));
ALTER TABLE public.music_accounts ALTER COLUMN lastfm_username DROP NOT NULL;
ALTER TABLE public.music_accounts ADD COLUMN listenbrainz_username text;
ALTER TABLE public.music_accounts ADD CONSTRAINT music_accounts_username_per_provider CHECK (
  (provider = 'lastfm' AND lastfm_username IS NOT NULL AND btrim(lastfm_username) <> ''
    AND listenbrainz_username IS NULL)
  OR
  (provider = 'listenbrainz' AND listenbrainz_username IS NOT NULL AND btrim(listenbrainz_username) <> ''
    AND lastfm_username IS NULL)
);
COMMENT ON COLUMN public.music_accounts.listenbrainz_username IS
  'ListenBrainz user name (provider = listenbrainz). Listens are read from the public API without a token.';

-- (2) listening_events --------------------------------------------------------
ALTER TABLE public.listening_events DROP CONSTRAINT listening_events_source_check;
ALTER TABLE public.listening_events ADD CONSTRAINT listening_events_source_check
  CHECK (source IN ('lastfm_scrobble', 'listenbrainz_listen'));
ALTER TABLE public.listening_events
  ADD COLUMN ended_at timestamptz,
  ADD COLUMN start_time_method text NOT NULL DEFAULT 'source_start'
    CHECK (start_time_method IN ('source_start', 'end_minus_duration', 'unknown_start'));
ALTER TABLE public.listening_events
  ADD CONSTRAINT listening_events_end_after_start CHECK (ended_at IS NULL OR ended_at >= started_at);
COMMENT ON COLUMN public.listening_events.ended_at IS
  'End of playback when known (ListenBrainz: listened_at for Spotify imports, or start + duration). NULL for Last.fm.';
COMMENT ON COLUMN public.listening_events.start_time_method IS
  'How started_at was obtained: source_start | end_minus_duration (ListenBrainz Spotify import) | unknown_start (placeholder = listened_at; excluded from the time join).';

-- (3) join_results.end_method -------------------------------------------------
ALTER TABLE public.join_results
  DROP CONSTRAINT join_results_end_method_check,
  ADD CONSTRAINT join_results_end_method_check CHECK (end_method IN (
    'next_track_start',
    'duration',
    'session_end',
    'unknown',
    'next_track',
    'duration_and_next_track',
    'fallback',
    'source_end',
    'source_end_and_next_track'
  ));

-- (4) analysis_eligible_journeys: v2 and v3 -----------------------------------
DROP VIEW public.analysis_eligible_journeys;
CREATE VIEW public.analysis_eligible_journeys WITH (security_invoker = true) AS
SELECT j.*, ce.version AS consent_version, ce.created_at AS consented_at
FROM public.journeys j
JOIN public.recording_sessions s ON s.id = j.session_id
JOIN public.consent_events ce ON ce.id = s.consent_event_id
WHERE ce.event_type = 'granted' AND ce.version IN ('v2', 'v3');

REVOKE ALL ON TABLE public.analysis_eligible_journeys FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.analysis_eligible_journeys TO service_role;
COMMENT ON VIEW public.analysis_eligible_journeys IS
  'Journeys recorded while a granted v2 or v3 consent_events snapshot was attached to their session. v1-consented (pilot/test) and pre-consent-snapshot sessions are excluded. A later withdrawal event does NOT remove past Journeys.';

NOTIFY pgrst, 'reload schema';

COMMIT;
