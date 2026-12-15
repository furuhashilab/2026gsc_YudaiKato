import assert from "node:assert/strict";
import test from "node:test";

import type { SupabaseClient } from "@supabase/supabase-js";

import { LOCATION_SAMPLES_PAGE_SIZE, listLocationSamplesBySession } from "./location-samples.ts";

type Row = Record<string, unknown> & { id: string; session_id: string; recorded_at: string };

function row(i: number, sessionId = "s1", recordedAt?: string): Row {
  return {
    id: `id-${String(i).padStart(5, "0")}`,
    client_sample_id: null,
    session_id: sessionId,
    recorded_at: recordedAt ?? new Date(Date.UTC(2026, 11, 15, 0, 0, 0) + i * 1000).toISOString(),
    geolocation_recorded_at: null,
    position_age_at_receipt_ms: null,
    latitude: 35,
    longitude: 139 + i * 1e-5,
    accuracy_m: 5,
    speed_mps: null,
    heading_deg: null,
    altitude_m: null,
    visibility_state: "visible",
    interval_from_prev_ms: null,
    created_at: "2026-12-15T00:00:00Z",
  };
}

/**
 * PostgREST の行数の上限（maxRows）を再現する偽のクライアント。select → eq → order → order → range の順に呼ばれる前提。
 * 並び順（recorded_at → id）と range を実際に適用し、呼び出しを記録する。
 */
function fakeClient(table: Row[], maxRows: number) {
  const calls: { orders: string[]; range: [number, number] }[] = [];
  const client = {
    from(name: string) {
      assert.equal(name, "location_samples");
      let filtered: Row[] = table;
      const orders: string[] = [];
      const builder = {
        select() { return builder; },
        eq(column: string, value: string) { filtered = filtered.filter((r) => r[column] === value); return builder; },
        order(column: string) { orders.push(column); return builder; },
        range(from: number, to: number) {
          calls.push({ orders: [...orders], range: [from, to] });
          const sorted = [...filtered].sort((a, b) => a.recorded_at.localeCompare(b.recorded_at) || a.id.localeCompare(b.id));
          const page = sorted.slice(from, Math.min(to + 1, from + maxRows));
          return Promise.resolve({ data: page, error: null });
        },
      };
      return builder;
    },
  };
  return { client: client as unknown as SupabaseClient, calls };
}

test("1000 件を超えても全件を読む（上限 1000）", async () => {
  const table = Array.from({ length: 2_500 }, (_, i) => row(i));
  const { client, calls } = fakeClient(table, 1_000);
  const samples = await listLocationSamplesBySession(client, "s1");
  assert.equal(samples.length, 2_500);
  assert.deepEqual(samples.map((s) => s.id), table.map((r) => r.id));
  // 1000・1000・500・空 の 4 回
  assert.deepEqual(calls.map((c) => c.range), [[0, 999], [1000, 1999], [2000, 2999], [2500, 3499]]);
  assert.ok(calls.every((c) => c.orders.join(",") === "recorded_at,id"));
});

test("上限が 1000 より小さく設定されていても全件を読む", async () => {
  const table = Array.from({ length: 1_234 }, (_, i) => row(i));
  const { client } = fakeClient(table, 300);
  const samples = await listLocationSamplesBySession(client, "s1");
  assert.equal(samples.length, 1_234);
});

test("1000 件以下・ちょうど 1000 件・0 件", async () => {
  for (const n of [0, 1, 999, LOCATION_SAMPLES_PAGE_SIZE, 1_001]) {
    const { client } = fakeClient(Array.from({ length: n }, (_, i) => row(i)), 1_000);
    assert.equal((await listLocationSamplesBySession(client, "s1")).length, n, `${n} 件`);
  }
});

test("同じ recorded_at の行は id の順。ほかのセッションの行は含まない", async () => {
  const same = "2026-12-15T00:00:00.000Z";
  const table = [row(3, "s1", same), row(1, "s1", same), row(2, "s2", same), row(0, "s1", same)];
  const { client } = fakeClient(table, 1_000);
  const samples = await listLocationSamplesBySession(client, "s1");
  assert.deepEqual(samples.map((s) => s.id), ["id-00000", "id-00001", "id-00003"]);
});

test("ページの境目で同じ行が返っても重複させない", async () => {
  const table = Array.from({ length: 5 }, (_, i) => row(i));
  let call = 0;
  const pages = [[table[0], table[1]], [table[1], table[2], table[3]], [table[4]], []];
  const client = {
    from() {
      const b = { select: () => b, eq: () => b, order: () => b, range: () => Promise.resolve({ data: pages[call++], error: null }) };
      return b;
    },
  } as unknown as SupabaseClient;
  const samples = await listLocationSamplesBySession(client, "s1");
  assert.deepEqual(samples.map((s) => s.id), table.map((r) => r.id));
});
