import assert from "node:assert/strict";
import test from "node:test";

import { createLastFmExternalEventKey } from "../timeline-join/lastfm-external-event-key.ts";
import {
  createListenBrainzExternalEventKey,
  isSpotifyImport,
  LISTEN_FETCH_MARGIN_MS,
  listenFetchRange,
  overlapsSession,
  parseListen,
  resolveDurationMs,
} from "./to-listening-event.ts";
import type { ListenBrainzListen } from "./types.ts";

/**
 * 実データ（ユーザー名のみ置き換え、2026-12-03 研究者提供）。
 * 実際の再生は 開始 17:04:45 / 終了 17:08:36（JST）。
 */
const REAL_SPOTIFY_LISTEN: ListenBrainzListen = {
  inserted_at: 1796291192,
  listened_at: 1796285315,
  recording_msid: "ba7ef7d6-a1e6-4eea-a502-c712fb990010",
  track_metadata: {
    additional_info: {
      artist_names: ["[Alexandros]"],
      discnumber: 1,
      duration_ms: 229000,
      isrc: "JPPO02304262",
      music_service: "spotify.com",
      origin_url: "https://open.spotify.com/track/5mCiaz8LSsg2sl8s04EmRQ",
      release_artist_name: "[Alexandros]",
      spotify_id: "https://open.spotify.com/track/5mCiaz8LSsg2sl8s04EmRQ",
      submission_client: "listenbrainz",
      tracknumber: 14,
    },
    artist_name: "[Alexandros]",
    mbid_mapping: {
      artist_mbids: ["03bef19b-535e-4b8a-a882-01fcb7324386"],
      recording_mbid: "af7714fd-6e50-44f4-80c2-2754bfe60261",
      recording_name: "todayyyyy",
      release_mbid: "159c5fee-8735-451a-a8a8-6175db3f1bc4",
    },
    release_name: "PROVOKE",
    track_name: "todayyyyy",
  },
  user_name: "example_user",
};
const ACTUAL_START_MS = Date.parse("2026-12-03T17:04:45+09:00");
const ACTUAL_END_MS = Date.parse("2026-12-03T17:08:36+09:00");

function withInfo(patch: Record<string, unknown>, base: ListenBrainzListen = REAL_SPOTIFY_LISTEN): ListenBrainzListen {
  const info = { ...base.track_metadata?.additional_info, ...patch };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) delete (info as Record<string, unknown>)[key];
  }
  return { ...base, track_metadata: { ...base.track_metadata, additional_info: info } };
}

test("real Spotify-imported listen: start = listened_at - duration_ms matches the actual start within 1 second", () => {
  assert.equal(isSpotifyImport(REAL_SPOTIFY_LISTEN), true);
  const parsed = parseListen(REAL_SPOTIFY_LISTEN, "example_user");
  assert.ok(parsed);
  assert.equal(parsed.startTimeMethod, "end_minus_duration");
  assert.equal(parsed.startedAtMs, (1796285315 - 229) * 1_000);
  assert.ok(Math.abs(parsed.startedAtMs - ACTUAL_START_MS) <= 1_000, "start within 1s of the actual playback start");
  assert.ok(parsed.endedAtMs !== null && Math.abs(parsed.endedAtMs - ACTUAL_END_MS) <= 1_000, "end within 1s");
  assert.equal(parsed.endedAtMs, 1796285315 * 1_000);
  assert.equal(parsed.durationMs, 229000);
  assert.equal(parsed.listenedAtUnix, 1796285315);
  assert.equal(parsed.raw.listened_at, 1796285315, "the original listened_at stays in the raw payload");
  assert.equal(parsed.trackName, "todayyyyy");
  assert.equal(parsed.artistName, "[Alexandros]");
  assert.equal(parsed.albumName, "PROVOKE");
  assert.equal(parsed.recordingMbid, "af7714fd-6e50-44f4-80c2-2754bfe60261");
  assert.equal(parsed.externalEventKey, "listenbrainz:example_user:1796285315:%5Balexandros%5D:todayyyyy");
});

test("a listen without mbid_mapping is still imported, with no recording MBID", () => {
  const metadata = { ...REAL_SPOTIFY_LISTEN.track_metadata };
  delete metadata.mbid_mapping;
  const parsed = parseListen({ ...REAL_SPOTIFY_LISTEN, track_metadata: metadata }, "example_user");
  assert.ok(parsed);
  assert.equal(parsed.recordingMbid, null);
  assert.equal(parsed.startTimeMethod, "end_minus_duration");
  assert.equal(parsed.startedAtMs, (1796285315 - 229) * 1_000);

  const malformed = parseListen({
    ...REAL_SPOTIFY_LISTEN,
    track_metadata: { ...REAL_SPOTIFY_LISTEN.track_metadata, mbid_mapping: { recording_mbid: "not-a-uuid" } },
  }, "example_user");
  assert.equal(malformed?.recordingMbid, null);
});

test("Spotify import without any duration: start is unknown, end is listened_at", () => {
  const parsed = parseListen(withInfo({ duration_ms: undefined }), "example_user");
  assert.ok(parsed);
  assert.equal(parsed.startTimeMethod, "unknown_start");
  assert.equal(parsed.endedAtMs, 1796285315 * 1_000);
  assert.equal(parsed.startedAtMs, 1796285315 * 1_000, "started_at is only a placeholder");
  assert.equal(parsed.durationMs, null);
});

test("duration falls back from duration_ms to duration (seconds); non-positive values are ignored", () => {
  assert.equal(resolveDurationMs(withInfo({ duration_ms: undefined, duration: 229 })), 229_000);
  assert.equal(resolveDurationMs(withInfo({ duration_ms: 0, duration: 200 })), 200_000);
  assert.equal(resolveDurationMs(withInfo({ duration_ms: -1, duration: undefined })), null);
  const parsed = parseListen(withInfo({ duration_ms: undefined, duration: 229 }), "example_user");
  assert.equal(parsed?.startTimeMethod, "end_minus_duration");
  assert.equal(parsed?.startedAtMs, (1796285315 - 229) * 1_000);
});

test("only listens with BOTH music_service=spotify.com and submission_client=listenbrainz use end_minus_duration", () => {
  const otherClient = withInfo({ submission_client: "some scrobbler" });
  const otherService = withInfo({ music_service: "youtube.com" });
  const neither = withInfo({ music_service: undefined, submission_client: undefined });
  for (const listen of [otherClient, otherService, neither]) {
    assert.equal(isSpotifyImport(listen), false);
    const parsed = parseListen(listen, "example_user");
    assert.equal(parsed?.startTimeMethod, "source_start");
    assert.equal(parsed?.startedAtMs, 1796285315 * 1_000, "listened_at is the start");
    assert.equal(parsed?.endedAtMs, (1796285315 + 229) * 1_000, "end = start + duration");
  }
  const noDuration = parseListen(withInfo({ submission_client: "x", duration_ms: undefined }), "example_user");
  assert.equal(noDuration?.startTimeMethod, "source_start");
  assert.equal(noDuration?.endedAtMs, null);
});

test("playing-now, timestamp-less and nameless listens are not imported", () => {
  assert.equal(parseListen({ ...REAL_SPOTIFY_LISTEN, playing_now: true }, "u"), null);
  assert.equal(parseListen({ ...REAL_SPOTIFY_LISTEN, listened_at: undefined }, "u"), null);
  assert.equal(parseListen({
    ...REAL_SPOTIFY_LISTEN,
    track_metadata: { ...REAL_SPOTIFY_LISTEN.track_metadata, track_name: "  " },
  }, "u"), null);
});

test("external_event_key includes the provider and never collides with a Last.fm key", () => {
  const values = { username: "example_user", artistName: "[Alexandros]", trackName: "todayyyyy" };
  const lb = createListenBrainzExternalEventKey({ ...values, listenedAtUnix: 1796285315 });
  const lastfm = createLastFmExternalEventKey({ ...values, playedAtUnixMs: 1796285315 * 1_000 });
  assert.ok(lb.startsWith("listenbrainz:"));
  assert.ok(lastfm.startsWith("lastfm:"));
  assert.notEqual(lb, lastfm);
  assert.equal(lb.slice("listenbrainz".length), lastfm.slice("lastfm".length));
});

test("listenFetchRange widens the session by 60 minutes on both sides (exclusive bounds)", () => {
  const start = Date.parse("2026-12-03T08:00:00Z");
  const end = Date.parse("2026-12-03T09:00:00Z");
  const range = listenFetchRange(start, end);
  assert.equal(LISTEN_FETCH_MARGIN_MS, 60 * 60_000);
  assert.equal(range.minTsExclusive, (start - LISTEN_FETCH_MARGIN_MS) / 1_000 - 1);
  assert.equal(range.maxTsExclusive, (end + LISTEN_FETCH_MARGIN_MS) / 1_000 + 1);
});

test("overlapsSession keeps tracks whose playback overlaps the session", () => {
  const sessionStart = ACTUAL_START_MS + 60_000; // session starts mid-song
  const sessionEnd = ACTUAL_START_MS + 30 * 60_000;
  const parsed = parseListen(REAL_SPOTIFY_LISTEN, "u");
  assert.ok(parsed);
  assert.equal(overlapsSession(parsed, sessionStart, sessionEnd), true, "started before, ended during the session");
  assert.equal(overlapsSession(parsed, ACTUAL_START_MS - 60 * 60_000, ACTUAL_START_MS + 30_000), true,
    "started during, ended after the session");
  assert.equal(overlapsSession(parsed, parsed.endedAtMs!, parsed.endedAtMs! + 60_000), false,
    "a session starting exactly at the playback end does not overlap (half-open)");
  assert.equal(overlapsSession(parsed, parsed.endedAtMs! + 1, parsed.endedAtMs! + 60_000), false);
  assert.equal(overlapsSession(parsed, 0, parsed.startedAtMs - 1), false);

  const unknown = parseListen(withInfo({ duration_ms: undefined }), "u");
  assert.ok(unknown);
  assert.equal(overlapsSession(unknown, unknown.endedAtMs! - 1, unknown.endedAtMs!), true);
  assert.equal(overlapsSession(unknown, unknown.endedAtMs! + 1, unknown.endedAtMs! + 2), false);

  const openEnded = parseListen(withInfo({ submission_client: "x", duration_ms: undefined }), "u");
  assert.ok(openEnded);
  assert.equal(overlapsSession(openEnded, openEnded.startedAtMs, openEnded.startedAtMs + 1), true);
  assert.equal(overlapsSession(openEnded, openEnded.startedAtMs + 1, openEnded.startedAtMs + 2), false);
});
