import assert from "node:assert/strict";
import { test } from "node:test";

import { buildRouteThumbnail, THUMBNAIL_MAX_POINTS, THUMBNAIL_PADDING, THUMBNAIL_SIZE } from "./route-thumbnail.ts";

const BASE_MS = Date.parse("2026-12-20T03:00:00.000Z");

function sample(id: string, secondsFromBase: number, latitude: number, longitude: number) {
  const at = new Date(BASE_MS + secondsFromBase * 1_000).toISOString();
  return { id, recordedAt: at, geolocationRecordedAt: at, latitude, longitude, accuracyM: 10 };
}

function moveCount(d: string) {
  return (d.match(/M/g) ?? []).length;
}

function pointsIn(d: string) {
  return [...d.matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)].map((m) => ({ x: Number(m[1]), y: Number(m[2]) }));
}

test("空：点が無ければ empty", () => {
  assert.deepEqual(buildRouteThumbnail([]), { kind: "empty" });
});

test("1 点：中央の点", () => {
  assert.deepEqual(buildRouteThumbnail([sample("a", 0, 35.66, 139.7)]), {
    kind: "point",
    point: { x: THUMBNAIL_SIZE / 2, y: THUMBNAIL_SIZE / 2 },
  });
});

test("全点が同じ場所：点", () => {
  const result = buildRouteThumbnail([sample("a", 0, 35.66, 139.7), sample("b", 1, 35.66, 139.7)]);
  assert.equal(result.kind, "point");
});

test("検証を通らない点（範囲外の緯度）は使わない", () => {
  assert.deepEqual(buildRouteThumbnail([sample("a", 0, 95, 139.7)]), { kind: "empty" });
});

test("線：枠の内側に収まり、北が上・東が右", () => {
  const result = buildRouteThumbnail([
    sample("a", 0, 35.66, 139.7),
    sample("b", 1, 35.661, 139.701),
  ]);
  assert.equal(result.kind, "path");
  if (result.kind !== "path") return;
  assert.equal(moveCount(result.d), 1);
  for (const point of pointsIn(result.d)) {
    assert.ok(point.x >= THUMBNAIL_PADDING - 0.1 && point.x <= THUMBNAIL_SIZE - THUMBNAIL_PADDING + 0.1);
    assert.ok(point.y >= THUMBNAIL_PADDING - 0.1 && point.y <= THUMBNAIL_SIZE - THUMBNAIL_PADDING + 0.1);
  }
  assert.ok(result.end.x > result.start.x, "東へ動くと右へ");
  assert.ok(result.end.y < result.start.y, "北へ動くと上へ");
});

test("欠測（60 秒以上の間隔）は線でつながず、別の系列にする", () => {
  const result = buildRouteThumbnail([
    sample("a", 0, 35.66, 139.7),
    sample("b", 1, 35.661, 139.7),
    sample("c", 120, 35.662, 139.701),
    sample("d", 121, 35.663, 139.701),
  ]);
  assert.equal(result.kind, "path");
  if (result.kind === "path") assert.equal(moveCount(result.d), 2);
});

test("2 点未満の孤立した系列は描かない（地図と同じ）", () => {
  const result = buildRouteThumbnail([
    sample("a", 0, 35.66, 139.7),
    sample("b", 1, 35.661, 139.7),
    sample("c", 120, 35.7, 139.8),
  ]);
  assert.equal(result.kind, "path");
  if (result.kind === "path") assert.equal(moveCount(result.d), 1);
});

test("孤立した点しか無ければ点", () => {
  const result = buildRouteThumbnail([sample("a", 0, 35.66, 139.7), sample("b", 120, 35.7, 139.8)]);
  assert.equal(result.kind, "point");
});

test("時刻の順に並べる（DB の並び順に依存しない）", () => {
  const forward = buildRouteThumbnail([sample("a", 0, 35.66, 139.7), sample("b", 1, 35.661, 139.701)]);
  const reversed = buildRouteThumbnail([sample("b", 1, 35.661, 139.701), sample("a", 0, 35.66, 139.7)]);
  assert.deepEqual(reversed, forward);
});

test("点が多ければ間引き、両端は残す", () => {
  const samples = Array.from({ length: 1_500 }, (_, index) => sample(`s${String(index).padStart(4, "0")}`, index, 35.66 + index * 0.00001, 139.7));
  const result = buildRouteThumbnail(samples);
  assert.equal(result.kind, "path");
  if (result.kind !== "path") return;
  const points = pointsIn(result.d);
  assert.ok(points.length <= THUMBNAIL_MAX_POINTS + 1, `${points.length} 点`);
  assert.deepEqual(points[0], result.start);
  assert.deepEqual(points.at(-1), result.end);
  assert.equal(result.start.y, THUMBNAIL_SIZE - THUMBNAIL_PADDING);
  assert.equal(result.end.y, THUMBNAIL_PADDING);
});
