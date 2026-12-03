import assert from "node:assert/strict";
import test from "node:test";

import { formatTrackTime } from "./annotations-client.ts";

const track = (overrides: Partial<Parameters<typeof formatTrackTime>[0]>) => ({
  listeningEventId: "e",
  trackName: "t",
  artistName: "a",
  startedAt: new Date(2026, 11, 5, 17, 8, 36).toISOString(),
  startTimeKnown: true,
  endedAt: null,
  estimatedEndedAt: null,
  ...overrides,
});

test("a track with a known start shows its start time", () => {
  assert.equal(formatTrackTime(track({ startedAt: new Date(2026, 11, 5, 17, 4, 46).toISOString() })), "17:04:46");
});

test("a track whose start is unknown shows 開始時刻不明（終了 HH:MM）, never the placeholder as a start", () => {
  const label = formatTrackTime(track({
    startTimeKnown: false,
    endedAt: new Date(2026, 11, 5, 17, 8, 36).toISOString(),
  }));
  assert.equal(label, "開始時刻不明（終了 17:08）");
});
