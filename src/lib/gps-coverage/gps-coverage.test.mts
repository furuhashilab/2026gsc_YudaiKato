import assert from "node:assert/strict";
import test from "node:test";

import {
  assessGpsCoverage,
  GPS_LONG_GAP_MS,
  GPS_STALE_WARNING_MS,
  isGpsStale,
} from "./gps-coverage.ts";

const START = Date.parse("2026-12-03T09:00:00Z");
const SEC = 1_000;
const MIN = 60 * SEC;

test("isGpsStale measures from the last sample, or from the start before any sample", () => {
  assert.equal(GPS_STALE_WARNING_MS, 30 * SEC);
  assert.equal(isGpsStale(START + 29 * SEC, null, START), false);
  assert.equal(isGpsStale(START + 30 * SEC, null, START), true);
  assert.equal(isGpsStale(START + 60 * SEC, START + 31 * SEC, START), false);
  assert.equal(isGpsStale(START + 61 * SEC, START + 31 * SEC, START), true);
});

test("a dense 10-minute recording has no issues", () => {
  const times = Array.from({ length: 600 }, (_, index) => START + index * SEC);
  const coverage = assessGpsCoverage({ sampleTimesMs: times, startMs: START, endMs: START + 10 * MIN });
  assert.equal(coverage.sampleCount, 600);
  assert.equal(coverage.durationMs, 10 * MIN);
  assert.equal(coverage.samplesPerMinute, 60);
  assert.deepEqual(coverage.issues, []);
});

test("no samples is reported as no_samples with the whole duration as the gap", () => {
  const coverage = assessGpsCoverage({ sampleTimesMs: [], startMs: START, endMs: START + 3 * MIN });
  assert.deepEqual(coverage.issues, ["no_samples"]);
  assert.equal(coverage.maxGapMs, 3 * MIN);
});

test("low sample rate is flagged only for recordings of at least a minute", () => {
  const sparse = assessGpsCoverage({
    sampleTimesMs: [START + 1 * MIN, START + 2 * MIN, START + 3 * MIN, START + 4 * MIN],
    startMs: START,
    endMs: START + 4 * MIN,
  });
  assert.equal(sparse.samplesPerMinute, 1);
  assert.deepEqual(sparse.issues, ["low_rate"]);

  const short = assessGpsCoverage({ sampleTimesMs: [START + 10 * SEC], startMs: START, endMs: START + 30 * SEC });
  assert.deepEqual(short.issues, []);
});

test("long gaps include the start and the end of the recording", () => {
  const atStart = assessGpsCoverage({
    sampleTimesMs: Array.from({ length: 300 }, (_, index) => START + 6 * MIN + index * SEC),
    startMs: START,
    endMs: START + 11 * MIN,
  });
  assert.equal(atStart.maxGapMs, 6 * MIN);
  assert.ok(atStart.issues.includes("long_gap"));

  const inMiddle = assessGpsCoverage({
    sampleTimesMs: [
      ...Array.from({ length: 120 }, (_, index) => START + index * SEC),
      ...Array.from({ length: 120 }, (_, index) => START + 2 * MIN + GPS_LONG_GAP_MS + index * SEC),
    ],
    startMs: START,
    endMs: START + 9 * MIN,
  });
  assert.ok(inMiddle.issues.includes("long_gap"));
  assert.ok(inMiddle.maxGapMs >= GPS_LONG_GAP_MS);
});

test("unsorted, out-of-range and invalid times are tolerated", () => {
  const coverage = assessGpsCoverage({
    sampleTimesMs: [START + 2 * SEC, Number.NaN, START - 10 * SEC, START + 1 * SEC, START + 99 * MIN],
    startMs: START,
    endMs: START + 3 * SEC,
  });
  assert.equal(coverage.sampleCount, 4);
  assert.equal(coverage.maxGapMs, 1 * SEC);
});
