import assert from "node:assert/strict";
import test from "node:test";

import {
  decideWeatherRequest,
  END_WEATHER_GRACE_MS,
  MAX_WEATHER_ATTEMPTS,
  pickSampleForTiming,
  roundCoordinate,
} from "./weather-rules.ts";

test("roundCoordinate rounds to 2 decimals (~1 km), symmetric for negatives, no -0", () => {
  assert.equal(roundCoordinate(35.681236), 35.68);
  assert.equal(roundCoordinate(139.767125), 139.77);
  assert.equal(roundCoordinate(35.675), 35.68, "35.675 * 100 is 3567.4999… in floating point");
  assert.equal(roundCoordinate(-33.865), -33.87);
  assert.equal(roundCoordinate(-0.001), 0);
  assert.ok(!Object.is(roundCoordinate(-0.001), -0));
  assert.equal(roundCoordinate(179.999), 180);
  assert.equal(roundCoordinate(0), 0);
});

test("pickSampleForTiming uses the first sample for start and the last for end (device time first)", () => {
  const samples = [
    { id: "b", recordedAt: "2026-12-05T09:00:05Z", geolocationRecordedAt: "2026-12-05T09:00:04Z" },
    { id: "a", recordedAt: "2026-12-05T09:00:01Z", geolocationRecordedAt: null },
    { id: "c", recordedAt: "2026-12-05T09:30:00Z", geolocationRecordedAt: "2026-12-05T09:29:59Z" },
  ];
  assert.equal(pickSampleForTiming(samples, "start")?.id, "a");
  assert.equal(pickSampleForTiming(samples, "end")?.id, "c");
  assert.equal(pickSampleForTiming([], "start"), null);
});

test("decideWeatherRequest: existing ok / no_location / exhausted failures are returned as is", () => {
  const base = { timing: "start" as const, sessionStatus: "recording" as const, sessionEndedAtMs: null, nowMs: 0 };
  assert.deepEqual(decideWeatherRequest({ ...base, existing: { status: "ok", attemptCount: 1 } }), { action: "return_existing" });
  assert.deepEqual(decideWeatherRequest({ ...base, existing: { status: "no_location", attemptCount: 1 } }), { action: "return_existing" });
  assert.deepEqual(
    decideWeatherRequest({ ...base, existing: { status: "failed", attemptCount: MAX_WEATHER_ATTEMPTS } }),
    { action: "return_existing" },
  );
  assert.deepEqual(decideWeatherRequest({ ...base, existing: { status: "failed", attemptCount: 1 } }), { action: "fetch" });
});

test("decideWeatherRequest: start only while recording", () => {
  assert.deepEqual(
    decideWeatherRequest({ timing: "start", existing: null, sessionStatus: "recording", sessionEndedAtMs: null, nowMs: 0 }),
    { action: "fetch" },
  );
  assert.deepEqual(
    decideWeatherRequest({ timing: "start", existing: null, sessionStatus: "completed", sessionEndedAtMs: 0, nowMs: 1 }),
    { action: "reject", reason: "start_only_while_recording" },
  );
});

test("decideWeatherRequest: end only after the session, within 10 minutes", () => {
  const endedAt = Date.parse("2026-12-05T10:00:00Z");
  const end = (nowMs: number, sessionStatus: "recording" | "completed" = "completed") =>
    decideWeatherRequest({ timing: "end", existing: null, sessionStatus, sessionEndedAtMs: endedAt, nowMs });
  assert.deepEqual(end(endedAt, "recording"), { action: "reject", reason: "end_only_after_session" });
  assert.deepEqual(end(endedAt + 1_000), { action: "fetch" });
  assert.deepEqual(end(endedAt + END_WEATHER_GRACE_MS), { action: "fetch" });
  assert.deepEqual(end(endedAt + END_WEATHER_GRACE_MS + 1), { action: "reject", reason: "end_too_late" });
  assert.equal(END_WEATHER_GRACE_MS, 10 * 60_000);
});
