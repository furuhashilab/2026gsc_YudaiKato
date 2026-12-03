import assert from "node:assert/strict";
import test from "node:test";

import type { ListeningEventWithTrack } from "../listening-events/types.ts";
import type { LocationSample } from "../location-samples/types.ts";
import { joinScrobblesWithLocations } from "../timeline-join/join-timeline.ts";
import { DEFAULT_JOIN_ALGORITHM_VERSION } from "../join-runs/types.ts";
import { buildJoinResultDrafts, toTimelineScrobble } from "./build-join-results.ts";

const T0 = Date.parse("2026-12-03T08:00:00Z");
const at = (minutes: number) => new Date(T0 + minutes * 60_000).toISOString();

function event(
  id: string,
  startMin: number,
  options: { endMin?: number; method?: ListeningEventWithTrack["startTimeMethod"]; source?: ListeningEventWithTrack["source"] } = {},
): ListeningEventWithTrack {
  return {
    id,
    sessionId: "s",
    trackId: `track-${id}`,
    externalEventKey: `key-${id}`,
    startedAt: at(startMin),
    endedAt: options.endMin === undefined ? null : at(options.endMin),
    startTimeMethod: options.method ?? (options.endMin === undefined ? "source_start" : "end_minus_duration"),
    source: options.source ?? (options.endMin === undefined ? "lastfm_scrobble" : "listenbrainz_listen"),
    status: "confirmed",
    rawPayload: null,
    createdAt: at(0),
    trackName: `Track ${id}`,
    artistName: "Artist",
  };
}

function sample(id: string, minute: number): LocationSample {
  return {
    id,
    sampleId: id,
    sessionId: "s",
    recordedAt: at(minute),
    geolocationRecordedAt: at(minute),
    positionAgeAtReceiptMs: 0,
    latitude: 35,
    longitude: 139,
    accuracyM: 5,
    speedMps: null,
    headingDeg: null,
    altitudeM: null,
    visibilityState: "visible",
    intervalFromPrevMs: null,
    createdAt: at(minute),
  };
}

const byId = (drafts: ReturnType<typeof buildJoinResultDrafts>) =>
  new Map(drafts.map((draft) => [draft.listeningEventId, draft]));

test("the current algorithm version is v0.3", () => {
  assert.equal(DEFAULT_JOIN_ALGORITHM_VERSION, "v0.3");
});

test("v0.3: a track with a source end time ends there when the next track starts later", () => {
  // a: 0-3 min, gap (paused / skipped track not recorded), b: 10-14 min
  const drafts = byId(buildJoinResultDrafts(
    [event("a", 0, { endMin: 3 }), event("b", 10, { endMin: 14 })],
    [sample("p1", 1), sample("p2", 5), sample("p3", 12)],
  ));
  assert.equal(drafts.get("a")?.endMethod, "source_end");
  assert.equal(drafts.get("a")?.estimatedEndedAt, at(3));
  assert.equal(drafts.get("a")?.locationSampleCount, 1, "the sample in the gap is not assigned to the previous track");
  assert.equal(drafts.get("b")?.endMethod, "source_end", "the last track ends at its own end, not start + 5 min");
  assert.equal(drafts.get("b")?.estimatedEndedAt, at(14));
});

test("v0.3: [start, min(end, next start)) when the next track starts before the source end", () => {
  const drafts = byId(buildJoinResultDrafts(
    [event("a", 0, { endMin: 4 }), event("b", 3, { endMin: 6 })],
    [sample("p1", 1), sample("p2", 3.5)],
  ));
  assert.equal(drafts.get("a")?.endMethod, "source_end_and_next_track");
  assert.equal(drafts.get("a")?.estimatedEndedAt, at(3));
  assert.equal(drafts.get("a")?.locationSampleCount, 1);
  assert.equal(drafts.get("b")?.locationSampleCount, 1);
});

test("tracks without an end time (Last.fm) are joined exactly as in v0.2", () => {
  const events = [event("a", 0), event("b", 4), event("c", 40), event("d", 50)];
  const samples = [sample("p1", 1), sample("p2", 5), sample("p3", 41), sample("p4", 52)];
  const drafts = buildJoinResultDrafts(events, samples);
  const v02 = joinScrobblesWithLocations(
    events.map((item) => ({ ...toTimelineScrobble(item), endedAtUnixMs: undefined })),
    samples.map((item) => ({
      id: item.id,
      recordedAt: item.geolocationRecordedAt ?? item.recordedAt,
      recordedAtUnixMs: Date.parse(item.geolocationRecordedAt ?? item.recordedAt),
      latitude: item.latitude,
      longitude: item.longitude,
      accuracyM: item.accuracyM,
      source: "geolocation" as const,
    })),
  );
  assert.deepEqual(
    drafts.map((draft) => [draft.listeningEventId, draft.estimatedEndedAt, draft.endMethod, draft.matchStatus]),
    v02.map((result) => [result.eventId, result.estimatedEndedAt, result.endMethod, result.matchStatus]),
  );
  assert.deepEqual(drafts.map((draft) => draft.endMethod), ["next_track", "fallback", "next_track", "fallback"]);
});

test("unknown_start tracks are excluded from the join and kept as unmatched with a warning", () => {
  const drafts = buildJoinResultDrafts(
    [
      event("a", 0, { endMin: 3 }),
      // start unknown: started_at is only a placeholder (= listened_at) in the middle of track a's window
      event("x", 2, { endMin: 2, method: "unknown_start" }),
      event("b", 3, { endMin: 6 }),
    ],
    [sample("p1", 1), sample("p2", 2.5), sample("p3", 4)],
  );
  const map = byId(drafts);
  assert.deepEqual(map.get("x"), {
    listeningEventId: "x",
    representativeLocationId: null,
    estimatedEndedAt: null,
    endMethod: "unknown",
    matchStatus: "unmatched",
    locationSampleCount: 0,
    warnings: ["start_time_unknown"],
  });
  assert.equal(map.get("a")?.estimatedEndedAt, at(3), "the excluded track does not cut the previous track");
  assert.equal(map.get("a")?.locationSampleCount, 2);
  assert.equal(drafts.length, 3);
});

test("toTimelineScrobble passes the source end time and source", () => {
  const scrobble = toTimelineScrobble(event("a", 0, { endMin: 3 }));
  assert.equal(scrobble.endedAtUnixMs, Date.parse(at(3)));
  assert.equal(scrobble.source, "listenbrainz");
  assert.equal(toTimelineScrobble(event("b", 0)).endedAtUnixMs, null);
  assert.equal(toTimelineScrobble(event("b", 0)).source, "lastfm");
});
