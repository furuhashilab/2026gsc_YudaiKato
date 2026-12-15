import assert from "node:assert/strict";
import test from "node:test";

import { GPS_TRACK_GAP_MS } from "../journey-map/journey-map-data.ts";
import type { MapLocationSample } from "../journey-map/journey-map-data.ts";
import { EARTH_MEAN_RADIUS_M, formatDistanceKm, haversineDistanceM, journeyDistanceM } from "./distance.ts";

const T0 = Date.parse("2026-12-15T00:00:00Z");
const SEC = 1_000;
const iso = (ms: number) => new Date(T0 + ms).toISOString();
/** 赤道上で経度 0.001 度 ≒ 111.2 m。 */
const STEP_M = (2 * Math.PI * EARTH_MEAN_RADIUS_M) / 360 * 0.001;

function sample(id: string, atMs: number, lng: number, opts: { geoMs?: number | null; lat?: number } = {}): MapLocationSample {
  const geoMs = opts.geoMs === undefined ? atMs : opts.geoMs;
  return {
    id,
    recordedAt: iso(atMs),
    geolocationRecordedAt: geoMs === null ? null : iso(geoMs),
    latitude: opts.lat ?? 0,
    longitude: lng,
    accuracyM: 10,
  };
}

const near = (actual: number, expected: number, tolerance = 0.01) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} は ${expected} ±${tolerance} ではない`);

test("haversine：既知の距離（東京駅→新宿駅 約 6.1 km）", () => {
  const d = haversineDistanceM({ latitude: 35.681236, longitude: 139.767125 }, { latitude: 35.690921, longitude: 139.700258 });
  assert.ok(d > 6_000 && d < 6_200, String(d));
});

test("空・1点なら 0", () => {
  assert.equal(journeyDistanceM([]), 0);
  assert.equal(journeyDistanceM([sample("a", 0, 0)]), 0);
});

test("隣接する点の距離を合計する", () => {
  const samples = [sample("a", 0, 0), sample("b", 5 * SEC, 0.001), sample("c", 10 * SEC, 0.002)];
  near(journeyDistanceM(samples), 2 * STEP_M);
});

test("時刻の差が 60 秒以上の区間（欠測）は加算しない。60 秒ちょうども欠測", () => {
  const samples = [
    sample("a", 0, 0),
    sample("b", 5 * SEC, 0.001),
    sample("c", 5 * SEC + GPS_TRACK_GAP_MS, 0.101), // 欠測（ちょうど 60 秒）
    sample("d", 10 * SEC + GPS_TRACK_GAP_MS, 0.102),
  ];
  near(journeyDistanceM(samples), 2 * STEP_M);
  const justUnder = [sample("a", 0, 0), sample("b", GPS_TRACK_GAP_MS - 1, 0.001)];
  near(journeyDistanceM(justUnder), STEP_M);
});

test("並び順は受信時刻ではなく測位時刻（地図・時刻結合と同じ基準）", () => {
  // b は受信が遅れた（受信は c より後）が、測位は a と c の間。測位時刻順なら a→b→c で往復しない。
  const samples = [
    sample("a", 0, 0),
    sample("c", 10 * SEC, 0.002),
    sample("b", 11 * SEC, 0.001, { geoMs: 5 * SEC }),
  ];
  near(journeyDistanceM(samples), 2 * STEP_M);
});

test("測位時刻が無い点は受信時刻で並べる", () => {
  const samples = [sample("a", 0, 0), sample("b", 5 * SEC, 0.001, { geoMs: null })];
  near(journeyDistanceM(samples), STEP_M);
});

test("不正な座標の点は除く（地図と同じ検証）", () => {
  const samples = [sample("a", 0, 0), sample("bad", 3 * SEC, 0.5, { lat: 200 }), sample("b", 5 * SEC, 0.001)];
  near(journeyDistanceM(samples), STEP_M);
});

test("入力の順番に依存しない", () => {
  const samples = [sample("c", 10 * SEC, 0.002), sample("a", 0, 0), sample("b", 5 * SEC, 0.001)];
  near(journeyDistanceM(samples), 2 * STEP_M);
});

test("表示は「約 x.x km」", () => {
  assert.equal(formatDistanceKm(0), "約 0.0 km");
  assert.equal(formatDistanceKm(49), "約 0.0 km");
  assert.equal(formatDistanceKm(50), "約 0.1 km");
  assert.equal(formatDistanceKm(1_234), "約 1.2 km");
  assert.equal(formatDistanceKm(12_350), "約 12.4 km");
});
