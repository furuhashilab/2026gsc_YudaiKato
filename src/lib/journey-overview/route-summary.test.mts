import assert from "node:assert/strict";
import { test } from "node:test";

import type { SupabaseClient } from "@supabase/supabase-js";

import { journeyDistanceM } from "../journey-display/distance.ts";
import type { LocationSample } from "../location-samples/types.ts";

import {
  listRouteSamplesBySession,
  loadOwnRouteSummary,
  ROUTE_SAMPLE_COLUMNS,
  summarizeRoute,
} from "./route-summary.ts";
import { buildRouteThumbnail } from "./route-thumbnail.ts";

// ---- テスト用のデータ ----

const BASE_MS = Date.parse("2026-12-27T01:00:00.000Z");
const SESSION = "11111111-1111-4111-8111-111111111111";
const OTHER_SESSION = "22222222-2222-4222-8222-222222222222";

/** 決まった順に値を返す疑似乱数（テストを毎回同じにする）。 */
function random(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state / 2_147_483_648;
  };
}

function uuid(n: number) {
  return `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
}

/** 位置サンプル（DB の行と同じ全 15 列）。 */
type FullRow = {
  id: string; client_sample_id: string | null; session_id: string; recorded_at: string;
  geolocation_recorded_at: string | null; position_age_at_receipt_ms: number | null; latitude: number; longitude: number;
  accuracy_m: number | null; speed_mps: number | null; heading_deg: number | null; altitude_m: number | null;
  visibility_state: "visible" | "hidden" | null; interval_from_prev_ms: number | null; created_at: string;
};

/**
 * 実際の記録に近い行：1 秒ごと、途中に 60 秒以上の欠測、測位時刻なし、範囲外の座標・不正な精度、
 * 同じ時刻の点（id で並ぶ）を含む。
 */
function makeRows(count: number, sessionId = SESSION, seed = 7): FullRow[] {
  const next = random(seed);
  const rows: FullRow[] = [];
  let t = BASE_MS;
  for (let i = 0; i < count; i++) {
    t += i > 0 && i % 700 === 0 ? 95_000 : 1_000; // 700 点ごとに 95 秒の欠測
    const sameTime = i % 333 === 1; // ときどき前の点と同じ時刻
    const at = sameTime ? rows[i - 1].geolocation_recorded_at ?? rows[i - 1].recorded_at : new Date(t).toISOString();
    let latitude = 35.6812 + i * 0.00001 + (next() - 0.5) * 0.00004;
    let accuracy: number | null = 5 + next() * 20;
    if (i % 911 === 5) latitude = 123; // 範囲外（地図・結合と同じく除外される）
    if (i % 977 === 9) accuracy = -1; // 不正な精度
    rows.push({
      id: uuid(i + 1),
      client_sample_id: uuid(100_000 + i),
      session_id: sessionId,
      recorded_at: new Date(Date.parse(at) + 40).toISOString(),
      geolocation_recorded_at: i % 250 === 3 ? null : at, // ときどき測位時刻なし（受信時刻で並ぶ）
      position_age_at_receipt_ms: 40,
      latitude,
      longitude: 139.7671 + i * 0.000012 + (next() - 0.5) * 0.00004,
      accuracy_m: accuracy,
      speed_mps: 1.3,
      heading_deg: 45,
      altitude_m: 20,
      visibility_state: i % 50 === 0 ? "hidden" : "visible",
      interval_from_prev_ms: i === 0 ? null : 1_000,
      created_at: new Date(t + 500).toISOString(),
    });
  }
  return rows;
}

/** 今までの読み方（listLocationSamplesBySession の mapRow）と同じ形。 */
function toLocationSample(row: FullRow): LocationSample {
  return {
    id: row.id, sampleId: row.client_sample_id, sessionId: row.session_id, recordedAt: row.recorded_at,
    geolocationRecordedAt: row.geolocation_recorded_at, positionAgeAtReceiptMs: row.position_age_at_receipt_ms,
    latitude: row.latitude, longitude: row.longitude, accuracyM: row.accuracy_m, speedMps: row.speed_mps,
    headingDeg: row.heading_deg, altitudeM: row.altitude_m, visibilityState: row.visibility_state,
    intervalFromPrevMs: row.interval_from_prev_ms, createdAt: row.created_at,
  };
}

/** 刷新後（#42）の Home・Library と同じ計算：全列のサンプルで距離とサムネイル。 */
function previousSummary(rows: FullRow[]) {
  const samples = rows.map(toLocationSample);
  return { distanceM: journeyDistanceM(samples), thumbnail: buildRouteThumbnail(samples) };
}

// ---- 最小限の偽の Supabase クライアント（select・eq・order・range・maybeSingle） ----

type Request = { table: string; columns: string; count: boolean; from: number; to: number };

function fakeDb(options: {
  rows: FullRow[];
  journeys?: { id: string; user_id: string; session_id: string }[];
  /** API の 1 回の応答の行数の上限（Supabase の Max rows）。 */
  maxRows?: number;
  /** 各要求の直前に呼ぶ（読んでいる間に行が増える場合の再現）。 */
  beforeRequest?: (request: Request, rows: FullRow[]) => void;
}) {
  const requests: Request[] = [];
  const rows = options.rows;
  const maxRows = options.maxRows ?? 1000;

  function builder(table: string) {
    const state = { columns: "*", count: false, filters: [] as [string, string][], from: 0, to: Number.POSITIVE_INFINITY };
    const project = (row: Record<string, unknown>) => state.columns === "*"
      ? row
      : Object.fromEntries(state.columns.split(",").map((column) => column.trim()).map((column) => [column, row[column]]));
    const matching = () => {
      const source = (table === "journeys" ? options.journeys ?? [] : rows) as Record<string, unknown>[];
      return source.filter((row) => state.filters.every(([key, value]) => row[key] === value));
    };
    const run = () => {
      const request = { table, columns: state.columns, count: state.count, from: state.from, to: state.to };
      options.beforeRequest?.(request, rows);
      requests.push(request);
      const all = matching();
      if (table === "location_samples") {
        all.sort((a, b) => String(a.recorded_at).localeCompare(String(b.recorded_at)) || String(a.id).localeCompare(String(b.id)));
      }
      const end = Math.min(state.to + 1, state.from + maxRows);
      return { data: all.slice(state.from, end).map(project), error: null, count: state.count ? all.length : null };
    };
    const api = {
      select(columns?: string, opts?: { count?: string }) {
        state.columns = columns ?? "*";
        state.count = opts?.count === "exact";
        return api;
      },
      eq(key: string, value: string) { state.filters.push([key, value]); return api; },
      order() { return api; },
      range(from: number, to: number) { state.from = from; state.to = to; return api; },
      maybeSingle() {
        const result = run();
        return Promise.resolve({ data: result.data[0] ?? null, error: null });
      },
      then<T>(resolve: (value: ReturnType<typeof run>) => T) { return Promise.resolve(run()).then(resolve); },
    };
    return api;
  }

  return { db: { from: builder } as unknown as SupabaseClient, requests };
}

// ---- 計算結果が今までと同じこと ----

test("6 列だけのサンプルでも、距離とサムネイルは全列のときと同じ", () => {
  for (const count of [0, 1, 2, 999, 1000, 1001, 3600]) {
    const rows = makeRows(count);
    const projected = rows.map((row) => ({
      id: row.id, recordedAt: row.recorded_at, geolocationRecordedAt: row.geolocation_recorded_at,
      latitude: row.latitude, longitude: row.longitude, accuracyM: row.accuracy_m,
    }));
    assert.deepEqual(summarizeRoute(projected), previousSummary(rows), `count=${count}`);
  }
});

test("読んだ順番が変わっても、距離とサムネイルは同じ（並べ直してから計算する）", () => {
  const rows = makeRows(2500);
  const shuffled = [...rows].sort((a, b) => a.client_sample_id!.localeCompare(b.client_sample_id!) * -1);
  const next = random(3);
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  assert.deepEqual(previousSummary(shuffled), previousSummary(rows));
  assert.deepEqual(summarizeRoute(shuffled.map(toLocationSample)), previousSummary(rows));
});

test("DB から読んで計算した結果が、今までの読み方（全列・全件）で計算した結果と同じ（3600 点）", async () => {
  const rows = makeRows(3600);
  const { db } = fakeDb({ rows: [...rows, ...makeRows(50, OTHER_SESSION, 9)] });
  const summary = summarizeRoute(await listRouteSamplesBySession(db, SESSION));
  assert.deepEqual(summary, previousSummary(rows));
  assert.equal(summary.thumbnail.kind, "path");
});

// ---- 読み方 ----

test("6 列だけを読み、1 ページ目で件数を取り、残りのページを読む（空のページは読まない）", async () => {
  const rows = makeRows(2500);
  const { db, requests } = fakeDb({ rows });
  const samples = await listRouteSamplesBySession(db, SESSION);
  assert.equal(samples.length, 2500);
  assert.deepEqual(new Set(samples.map((s) => s.id)), new Set(rows.map((r) => r.id)));
  assert.deepEqual(requests.map((r) => [r.from, r.to, r.count]), [[0, 999, true], [1000, 1999, false], [2000, 2999, false]]);
  assert.ok(requests.every((r) => r.columns === ROUTE_SAMPLE_COLUMNS));
});

test("ちょうど 1000 件なら 1 回、0 件なら 1 回だけ読む", async () => {
  for (const count of [1000, 0]) {
    const { db, requests } = fakeDb({ rows: makeRows(count) });
    assert.equal((await listRouteSamplesBySession(db, SESSION)).length, count);
    assert.equal(requests.length, 1, `count=${count}`);
  }
});

test("API の行数の上限が 1000 より小さいとき：順番に読む方法に切り替えて全件を読む", async () => {
  const rows = makeRows(2300);
  const { db } = fakeDb({ rows, maxRows: 400 });
  const samples = await listRouteSamplesBySession(db, SESSION);
  assert.equal(samples.length, 2300);
  assert.deepEqual(summarizeRoute(samples), previousSummary(rows));
});

test("読んでいる間に行が増えたとき：順番に読み直し、重複なく全件を読む", async () => {
  const rows = makeRows(2500);
  const late = makeRows(2510).slice(2500); // 後から届く 10 件
  let inserted = false;
  const { db } = fakeDb({
    rows,
    beforeRequest: (request, all) => {
      if (!inserted && request.from === 1000) {
        all.push(...late);
        inserted = true;
      }
    },
  });
  const samples = await listRouteSamplesBySession(db, SESSION);
  assert.equal(samples.length, 2510);
  assert.equal(new Set(samples.map((s) => s.id)).size, 2510);
  assert.deepEqual(summarizeRoute(samples), previousSummary([...rows, ...late]));
});

// ---- 本人の Journey だけ ----

const OWNER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER_USER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const JOURNEY = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

test("本人の Journey なら経路を返し、他人・存在しない ID・UUID でない文字列は null（API は 404）", async () => {
  const rows = makeRows(1200);
  const { db, requests } = fakeDb({ rows, journeys: [{ id: JOURNEY, user_id: OWNER, session_id: SESSION }] });

  assert.deepEqual(await loadOwnRouteSummary(db, OWNER, JOURNEY), previousSummary(rows));

  requests.length = 0;
  assert.equal(await loadOwnRouteSummary(db, OTHER_USER, JOURNEY), null);
  assert.equal(await loadOwnRouteSummary(db, OWNER, "dddddddd-dddd-4ddd-8ddd-dddddddddddd"), null);
  // 他人・存在しない ID では位置サンプルを読まない。
  assert.ok(requests.every((r) => r.table === "journeys"));

  requests.length = 0;
  assert.equal(await loadOwnRouteSummary(db, OWNER, "not-a-uuid"), null);
  assert.equal(requests.length, 0);
});
