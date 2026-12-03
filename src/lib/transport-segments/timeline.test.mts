import assert from "node:assert/strict";
import test from "node:test";

import {
  formatTimeOfDay,
  insertSegmentAt,
  MAX_TIMELINE_SEGMENTS,
  modeAtTime,
  parseTimelineItems,
  resolveTimeOfDay,
  sessionTimelineBounds,
  splitTimelineAt,
  validateTimeline,
} from "./timeline.ts";
import type { TransportTimelineItem } from "./types.ts";

const T0 = Date.parse("2026-12-03T09:00:00.000Z");
const min = (n: number) => new Date(T0 + n * 60_000).toISOString();
const BOUNDS = { startMs: T0, endMs: T0 + 60 * 60_000 };
const ID_A = "11111111-1111-4111-8111-111111111111";
const ID_B = "22222222-2222-4222-8222-222222222222";

test("sessionTimelineBounds prefers device-clock times and falls back to server/now", () => {
  assert.deepEqual(
    sessionTimelineBounds(
      { startedAt: min(1), endedAt: min(31), clientStartedAt: min(0), clientEndedAt: min(30) },
      0,
    ),
    { startMs: T0, endMs: T0 + 30 * 60_000 },
  );
  assert.deepEqual(
    sessionTimelineBounds({ startedAt: min(0), endedAt: null, clientStartedAt: null, clientEndedAt: null }, T0 + 5_000),
    { startMs: T0, endMs: T0 + 5_000 },
  );
});

test("parseTimelineItems validates shape, mode and id format", () => {
  assert.equal(parseTimelineItems("x").ok, false);
  assert.equal(parseTimelineItems([{ mode: "plane", startedAt: min(0), endedAt: null }]).ok, false);
  assert.equal(parseTimelineItems([{ id: "not-a-uuid", mode: "walk", startedAt: min(0), endedAt: null }]).ok, false);
  assert.equal(parseTimelineItems([{ mode: "walk", startedAt: min(0) }]).ok, false, "endedAt must be explicit");
  const ok = parseTimelineItems([{ id: ID_A, mode: "walk", startedAt: min(0), endedAt: null }]);
  assert.deepEqual(ok, { ok: true, items: [{ id: ID_A, mode: "walk", startedAt: min(0), endedAt: null }] });
  assert.equal(
    parseTimelineItems(Array.from({ length: MAX_TIMELINE_SEGMENTS + 1 }, () => ({ mode: "walk", startedAt: min(0), endedAt: null }))).ok,
    false,
  );
});

test("validateTimeline sorts, normalizes and allows gaps", () => {
  const result = validateTimeline([
    { mode: "train", startedAt: "2026-12-03T09:20:00+00:00", endedAt: min(40) },
    { id: ID_A, mode: "walk", startedAt: min(0), endedAt: min(10) },
  ], BOUNDS);
  assert.deepEqual(result, {
    ok: true,
    items: [
      { id: ID_A, mode: "walk", startedAt: min(0), endedAt: min(10) },
      { mode: "train", startedAt: min(20), endedAt: min(40) },
    ],
  });
});

test("validateTimeline rejects overlaps, inverted ranges, out-of-bounds and non-final open ends", () => {
  const cases: TransportTimelineItem[][] = [
    [{ mode: "walk", startedAt: min(0), endedAt: min(20) }, { mode: "bus", startedAt: min(10), endedAt: min(30) }],
    [{ mode: "walk", startedAt: min(10), endedAt: min(10) }],
    [{ mode: "walk", startedAt: min(10), endedAt: min(5) }],
    [{ mode: "walk", startedAt: min(-11), endedAt: min(5) }],
    [{ mode: "walk", startedAt: min(0), endedAt: min(71) }],
    [{ mode: "walk", startedAt: min(0), endedAt: null }, { mode: "bus", startedAt: min(10), endedAt: min(20) }],
    [{ id: ID_A, mode: "walk", startedAt: min(0), endedAt: min(5) }, { id: ID_A, mode: "bus", startedAt: min(5), endedAt: min(9) }],
    [{ mode: "walk", startedAt: "garbage", endedAt: null }],
  ];
  for (const items of cases) {
    assert.equal(validateTimeline(items, BOUNDS).ok, false, JSON.stringify(items));
  }
});

test("validateTimeline accepts touching segments, tolerance edges and a final open segment", () => {
  const result = validateTimeline([
    { mode: "walk", startedAt: min(-10), endedAt: min(10) },
    { id: ID_B, mode: "train", startedAt: min(10), endedAt: null },
  ], BOUNDS);
  assert.equal(result.ok, true);
});

test("modeAtTime uses half-open ranges and treats an open end as unbounded", () => {
  const items = [
    { mode: "walk" as const, startedAt: min(0), endedAt: min(10) },
    { mode: "train" as const, startedAt: min(10), endedAt: null },
  ];
  assert.equal(modeAtTime(items, T0 - 1), null);
  assert.equal(modeAtTime(items, T0), "walk");
  assert.equal(modeAtTime(items, T0 + 10 * 60_000 - 1), "walk");
  assert.equal(modeAtTime(items, T0 + 10 * 60_000), "train");
  assert.equal(modeAtTime(items, T0 + 999 * 60_000), "train");
  assert.equal(modeAtTime([{ mode: "walk", startedAt: min(0), endedAt: min(5) }], T0 + 6 * 60_000), null);
});

test("splitTimelineAt splits the containing segment and drops the id of the changed first half", () => {
  type Row = TransportTimelineItem & { tag: string };
  const items: Row[] = [
    { id: ID_A, mode: "walk", startedAt: min(0), endedAt: min(30), tag: "a" },
    { id: ID_B, mode: "bus", startedAt: min(30), endedAt: null, tag: "b" },
  ];
  const split = splitTimelineAt(items, T0 + 12 * 60_000, (target, atIso): Row => ({
    mode: "train", startedAt: atIso, endedAt: target.endedAt, tag: "new",
  }));
  assert.deepEqual(split, [
    { mode: "walk", startedAt: min(0), endedAt: min(12), tag: "a" },
    { mode: "train", startedAt: min(12), endedAt: min(30), tag: "new" },
    { id: ID_B, mode: "bus", startedAt: min(30), endedAt: null, tag: "b" },
  ]);
  assert.equal(items[0].id, ID_A, "input must not be mutated");

  // Splitting an open-ended segment keeps the unknown end on the second half.
  const openSplit = splitTimelineAt(items, T0 + 40 * 60_000, (target, atIso): Row => ({
    mode: "walk", startedAt: atIso, endedAt: target.endedAt, tag: "new",
  }));
  assert.equal(openSplit?.[1].endedAt, min(40));
  assert.equal(openSplit?.[2].endedAt, null);

  // Exactly on a boundary or in a gap: nothing to split.
  assert.equal(splitTimelineAt(items, T0 + 30 * 60_000, () => items[0]), null);
  assert.equal(splitTimelineAt([items[0]], T0 + 45 * 60_000, () => items[0]), null);
});

test("insertSegmentAt fills a gap up to the next segment or the end of the recording", () => {
  const items: TransportTimelineItem[] = [{ mode: "bus", startedAt: min(30), endedAt: min(40) }];
  const make = (startedAt: string, endedAt: string): TransportTimelineItem => ({ mode: "walk", startedAt, endedAt });

  assert.deepEqual(insertSegmentAt(items, T0 + 5 * 60_000, BOUNDS.endMs, make), [
    { mode: "walk", startedAt: min(5), endedAt: min(30) },
    { mode: "bus", startedAt: min(30), endedAt: min(40) },
  ]);
  assert.deepEqual(insertSegmentAt(items, T0 + 45 * 60_000, BOUNDS.endMs, make)?.[1], {
    mode: "walk", startedAt: min(45), endedAt: min(60),
  });
  assert.equal(insertSegmentAt(items, T0 + 35 * 60_000, BOUNDS.endMs, make), null, "inside an existing segment");
  assert.deepEqual(insertSegmentAt([], T0, BOUNDS.endMs, make), [{ mode: "walk", startedAt: min(0), endedAt: min(60) }]);
});

test("resolveTimeOfDay picks the date closest to the reference (midnight crossing)", () => {
  const reference = new Date(2026, 11, 3, 23, 50, 0).getTime();
  assert.equal(resolveTimeOfDay("00:10", reference), new Date(2026, 11, 4, 0, 10, 0).getTime());
  assert.equal(resolveTimeOfDay("23:40", reference), new Date(2026, 11, 3, 23, 40, 0).getTime());
  assert.equal(resolveTimeOfDay("23:40:15", reference), new Date(2026, 11, 3, 23, 40, 15).getTime());
  const earlyReference = new Date(2026, 11, 4, 0, 5, 0).getTime();
  assert.equal(resolveTimeOfDay("23:55", earlyReference), new Date(2026, 11, 3, 23, 55, 0).getTime());
  assert.equal(resolveTimeOfDay("24:00", reference), null);
  assert.equal(resolveTimeOfDay("9:00", reference), null);
});

test("formatTimeOfDay round-trips with resolveTimeOfDay", () => {
  const ms = new Date(2026, 11, 3, 8, 5, 9).getTime();
  assert.equal(formatTimeOfDay(ms), "08:05");
  assert.equal(formatTimeOfDay(ms, true), "08:05:09");
  assert.equal(resolveTimeOfDay(formatTimeOfDay(ms, true), ms + 60_000), ms);
});
