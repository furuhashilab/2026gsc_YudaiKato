import assert from "node:assert/strict";
import test from "node:test";

import { toTimelineLocationSample } from "./to-timeline-location-sample.ts";

test("geolocation_recorded_atがある場合はそちらを結合時刻として使う", () => {
  const result = toTimelineLocationSample({
    id: "loc-1",
    recordedAt: "2026-05-01T00:00:01.000Z",
    geolocationRecordedAt: "2026-05-01T00:00:00.000Z",
    latitude: 35.68,
    longitude: 139.76,
    accuracyM: 12,
  });

  assert.equal(result.recordedAt, "2026-05-01T00:00:00.000Z");
  assert.equal(result.recordedAtUnixMs, Date.parse("2026-05-01T00:00:00.000Z"));
  assert.equal(result.id, "loc-1");
  assert.equal(result.latitude, 35.68);
  assert.equal(result.longitude, 139.76);
  assert.equal(result.accuracyM, 12);
  assert.equal(result.source, "geolocation");
});

test("geolocation_recorded_atがnullの場合のみrecorded_atへフォールバックする", () => {
  const result = toTimelineLocationSample({
    id: "loc-2",
    recordedAt: "2026-05-01T00:00:01.000Z",
    geolocationRecordedAt: null,
    latitude: 35.68,
    longitude: 139.76,
    accuracyM: null,
  });

  assert.equal(result.recordedAt, "2026-05-01T00:00:01.000Z");
  assert.equal(result.recordedAtUnixMs, Date.parse("2026-05-01T00:00:01.000Z"));
});
