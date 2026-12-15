import assert from "node:assert/strict";
import test from "node:test";

import { joinScrobblesWithLocations } from "../timeline-join/join-timeline.ts";
import { toTimelineLocationSample } from "../timeline-join/to-timeline-location-sample.ts";
import { validateTimelineInputs } from "../timeline-join/validation.ts";
import type { TimelineScrobble } from "../timeline-join/types.ts";
import {
  buildGpsTrack,
  buildSegmentGeometry,
  effectiveSampleTimeMs,
  filterValidMapSamples,
  GPS_TRACK_GAP_MS,
  selectSamplesInSegment,
} from "./journey-map-data.ts";
import type { MapLocationSample } from "./journey-map-data.ts";

const T0 = Date.parse("2026-12-03T08:00:00Z");
const SEC = 1_000;
const iso = (ms: number) => new Date(T0 + ms).toISOString();

/**
 * recordedAtMs = ブラウザが受け取った時刻、geoMs = 端末の測位時刻（nullなら測位時刻なし）。
 * 経度に通し番号を入れ、どのサンプルが選ばれたかを座標で確認できるようにする。
 */
function sample(id: string, recordedAtMs: number, geoMs: number | null, lng = 139): MapLocationSample {
  return {
    id,
    recordedAt: iso(recordedAtMs),
    geolocationRecordedAt: geoMs === null ? null : iso(geoMs),
    latitude: 35,
    longitude: lng,
    accuracyM: 5,
  };
}

const ids = (samples: MapLocationSample[]) => samples.map((s) => s.id);

test("effectiveSampleTimeMs uses geolocationRecordedAt when present, otherwise recordedAt (same as the time join)", () => {
  const withGeo = sample("a", 10 * SEC, 9 * SEC);
  const withoutGeo = sample("b", 10 * SEC, null);
  assert.equal(effectiveSampleTimeMs(withGeo), T0 + 9 * SEC);
  assert.equal(effectiveSampleTimeMs(withoutGeo), T0 + 10 * SEC);
  for (const s of [withGeo, withoutGeo]) {
    assert.equal(effectiveSampleTimeMs(s), toTimelineLocationSample(s).recordedAtUnixMs);
  }
});

test("selectSamplesInSegment: a sample received after the segment end but measured before it belongs to the segment", () => {
  // 曲区間 [0s, 60s)。測位は59.5s、ブラウザ受信は61s（受け渡しの遅れ1.5s）。
  const late = sample("late", 61 * SEC, 59.5 * SEC);
  assert.deepEqual(ids(selectSamplesInSegment([late], T0, T0 + 60 * SEC)), ["late"]);
  // 次の曲区間 [60s, 120s) には入らない（旧実装はrecordedAtで判定していたため、こちらに入っていた）。
  assert.deepEqual(ids(selectSamplesInSegment([late], T0 + 60 * SEC, T0 + 120 * SEC)), []);
});

test("selectSamplesInSegment: a sample measured before the segment start is excluded even if received after it", () => {
  const early = sample("early", 60.5 * SEC, 59 * SEC);
  assert.deepEqual(ids(selectSamplesInSegment([early], T0 + 60 * SEC, T0 + 120 * SEC)), []);
});

test("selectSamplesInSegment falls back to recordedAt when geolocationRecordedAt is null", () => {
  const noGeo = sample("no-geo", 30 * SEC, null);
  assert.deepEqual(ids(selectSamplesInSegment([noGeo], T0, T0 + 60 * SEC)), ["no-geo"]);
  assert.deepEqual(ids(selectSamplesInSegment([noGeo], T0 + 31 * SEC, T0 + 60 * SEC)), []);
});

test("selectSamplesInSegment uses a half-open interval [start, end)", () => {
  const atStart = sample("start", 0, 0);
  const atEnd = sample("end", 60 * SEC, 60 * SEC);
  assert.deepEqual(ids(selectSamplesInSegment([atStart, atEnd], T0, T0 + 60 * SEC)), ["start"]);
});

test("selectSamplesInSegment orders by effective time, then id (same order as the time join)", () => {
  // DBはrecorded_at順で返すが、測位時刻の順は逆になりうる。
  const a = sample("a", 10 * SEC, 12 * SEC);
  const b = sample("b", 11 * SEC, 8 * SEC);
  const c2 = sample("c2", 20 * SEC, 15 * SEC);
  const c1 = sample("c1", 21 * SEC, 15 * SEC);
  assert.deepEqual(ids(selectSamplesInSegment([a, b, c2, c1], T0, T0 + 60 * SEC)), ["b", "a", "c1", "c2"]);
});

test("selectSamplesInSegment picks exactly the samples the time join assigns to each track", () => {
  // 受信の遅れ・測位時刻なし・境界付近のサンプルを混ぜた入力で、結合の結果と1件ずつ照合する。
  const samples = [
    sample("s1", 1 * SEC, 0.5 * SEC),
    sample("s2", 30 * SEC, null),
    sample("s3", 61 * SEC, 59.9 * SEC),
    sample("s4", 60 * SEC, 60 * SEC),
    sample("s5", 95 * SEC, 90 * SEC),
    sample("s6", 119.5 * SEC, null),
    sample("s7", 121 * SEC, 119.8 * SEC),
    sample("s8", 150 * SEC, 150 * SEC),
    // 結合の入力検証で除外されるサンプル（地図にも出ないこと）
    { ...sample("bad-lat", 10 * SEC, 10 * SEC), latitude: 91 },
    { ...sample("bad-acc", 70 * SEC, 70 * SEC), accuracyM: -1 },
    { ...sample("bad-time", 0, null), recordedAt: "not-a-date" },
    // 重複ID：結合と同じ1件だけが残ること（測位時刻が早い方）
    sample("dup", 100 * SEC, 100 * SEC, 140),
    sample("dup", 40 * SEC, 40 * SEC, 141),
  ];
  const scrobble = (id: string, startMs: number, endMs: number): TimelineScrobble => ({
    id,
    externalEventKey: `key-${id}`,
    trackName: `Track ${id}`,
    artistName: "Artist",
    playedAt: iso(startMs),
    playedAtUnixMs: T0 + startMs,
    durationMs: endMs - startMs,
    endedAtUnixMs: T0 + endMs,
    source: "listenbrainz",
  });
  const scrobbles = [scrobble("t1", 0, 60 * SEC), scrobble("t2", 60 * SEC, 120 * SEC), scrobble("t3", 120 * SEC, 180 * SEC)];

  const joined = joinScrobblesWithLocations(scrobbles, samples.map(toTimelineLocationSample));
  assert.equal(joined.length, 3);
  for (const result of joined) {
    const selected = selectSamplesInSegment(samples, result.startedAtUnixMs, result.estimatedEndedAtUnixMs);
    assert.deepEqual(ids(selected), result.locationSamples.map((s) => s.id), `track ${result.eventId}`);
    assert.deepEqual(
      selected.map((s) => s.longitude),
      result.locationSamples.map((s) => s.longitude),
      `track ${result.eventId} (same duplicate retained)`,
    );
  }
  assert.deepEqual(joined.map((r) => r.locationSamples.map((s) => s.id)), [
    ["s1", "s2", "dup", "s3"],
    ["s4", "s5", "s6", "s7"],
    ["s8"],
  ]);
});

test("buildGpsTrack splits on gaps measured with the effective time", () => {
  // 受信時刻の差は59s（旧実装では分割しない）だが、測位時刻の差は61s（欠測として分割する）。
  const samples = [
    sample("a", 0, 0, 1),
    sample("b", 5 * SEC, 5 * SEC, 2),
    sample("c", 64 * SEC, 66 * SEC, 3),
    sample("d", 70 * SEC, 70 * SEC, 4),
  ];
  const track = buildGpsTrack(samples);
  assert.equal(track.features.length, 1);
  assert.deepEqual(track.features[0].geometry, {
    type: "MultiLineString",
    coordinates: [[[1, 35], [2, 35]], [[3, 35], [4, 35]]],
  });
});

test("buildGpsTrack does not split when the effective-time gap is under the threshold", () => {
  // 受信時刻の差は61s（旧実装では分割していた）だが、測位時刻の差は59s。
  const samples = [
    sample("a", 0, 0, 1),
    sample("b", 61 * SEC, 59 * SEC, 2),
  ];
  assert.deepEqual(buildGpsTrack(samples).features[0].geometry, {
    type: "LineString",
    coordinates: [[1, 35], [2, 35]],
  });
  assert.equal(GPS_TRACK_GAP_MS, 60 * SEC);
});

test("buildGpsTrack falls back to recordedAt for samples without geolocationRecordedAt", () => {
  const samples = [
    sample("a", 0, null, 1),
    sample("b", 10 * SEC, null, 2),
    sample("c", 80 * SEC, null, 3),
    sample("d", 90 * SEC, null, 4),
  ];
  assert.deepEqual(buildGpsTrack(samples).features[0].geometry, {
    type: "MultiLineString",
    coordinates: [[[1, 35], [2, 35]], [[3, 35], [4, 35]]],
  });
});

test("buildGpsTrack drops isolated single-sample runs and returns an empty collection when nothing remains", () => {
  assert.deepEqual(buildGpsTrack([]), { type: "FeatureCollection", features: [] });
  assert.deepEqual(buildGpsTrack([sample("a", 0, 0)]), { type: "FeatureCollection", features: [] });
  assert.deepEqual(
    buildGpsTrack([sample("a", 0, 0), sample("b", 120 * SEC, 120 * SEC)]),
    { type: "FeatureCollection", features: [] },
  );
});

test("buildSegmentGeometry returns null, Point, or LineString by sample count", () => {
  assert.equal(buildSegmentGeometry([]), null);
  assert.deepEqual(buildSegmentGeometry([sample("a", 0, 0, 1)]), { type: "Point", coordinates: [1, 35] });
  assert.deepEqual(buildSegmentGeometry([sample("a", 0, 0, 1), sample("b", 1, 1, 2)]), {
    type: "LineString",
    coordinates: [[1, 35], [2, 35]],
  });
});

test("filterValidMapSamples excludes exactly what the time join's input validation excludes", () => {
  const samples: MapLocationSample[] = [
    sample("ok", 0, 0),
    { ...sample("lat", 1 * SEC, 1 * SEC), latitude: -90.0001 },
    { ...sample("lng", 2 * SEC, 2 * SEC), longitude: 180.5 },
    { ...sample("nan", 3 * SEC, 3 * SEC), latitude: Number.NaN },
    { ...sample("acc-neg", 4 * SEC, 4 * SEC), accuracyM: -0.1 },
    { ...sample("acc-inf", 5 * SEC, 5 * SEC), accuracyM: Number.POSITIVE_INFINITY },
    { ...sample("acc-null", 6 * SEC, 6 * SEC), accuracyM: null },
    { ...sample("time", 7 * SEC, null), recordedAt: "invalid" },
    { ...sample("geo-time", 8 * SEC, null), geolocationRecordedAt: "invalid" },
  ];
  const expected = validateTimelineInputs([], samples.map(toTimelineLocationSample))
    .validLocationSamples.map((s) => s.id);
  assert.deepEqual(ids(filterValidMapSamples(samples)), expected);
  assert.deepEqual(expected, ["ok", "acc-null"]);
});

test("filterValidMapSamples keeps the same duplicate-id sample as the time join, by position not by id", () => {
  const first = sample("dup", 10 * SEC, 10 * SEC, 1);
  const second = sample("dup", 5 * SEC, 5 * SEC, 2);
  const kept = filterValidMapSamples([first, second]);
  assert.equal(kept.length, 1);
  assert.equal(kept[0], second);
  const joinKept = validateTimelineInputs([], [first, second].map(toTimelineLocationSample)).validLocationSamples;
  assert.equal(kept[0].longitude, joinKept[0].longitude);
});

test("buildGpsTrack and buildSegmentGeometry inputs skip invalid samples (no line drawn through them)", () => {
  const samples = [
    sample("a", 0, 0, 1),
    { ...sample("bad", 5 * SEC, 5 * SEC, 99), latitude: 200 },
    sample("b", 10 * SEC, 10 * SEC, 2),
  ];
  assert.deepEqual(buildGpsTrack(samples).features[0].geometry, {
    type: "LineString",
    coordinates: [[1, 35], [2, 35]],
  });
  assert.deepEqual(ids(selectSamplesInSegment(samples, T0, T0 + 60 * SEC)), ["a", "b"]);
});
