/**
 * record-flow.mts で記録した 2 つのセッション（刷新前・刷新後）について、開発用 DB に保存された行を比べる。
 * 違いがあれば終了コード 1。読み取りだけ（GET 以外の要求と、開発用以外のホストへの要求は送る前に止める）。
 *
 * 比べるもの（実行ごとに変わる ID・時刻は除き、時刻どうしの関係は比べる）：
 *   - recording_sessions：状態、同意のスナップショットの有無、端末の開始・終了時刻の有無
 *   - location_samples：件数、座標・精度・visibility の並び、測位時刻の有無
 *   - transport_segments：手段・source・置き換えの有無の並び、最初の区間の開始＝端末の開始時刻、区間がつながっているか
 *   - mood_responses：timing・mood・note
 *   - weather_observations：timing・status・error_code
 *   - journeys：あるか
 *
 * 使い方：node --experimental-strip-types e2e/compare-db.mts <old.json> <new.json>
 */
import { isDeepStrictEqual } from "node:util";
import { readFileSync } from "node:fs";

import { createClient } from "@supabase/supabase-js";

import { assertDevTarget, readDevEnv } from "./lib.mts";

const [leftPath, rightPath] = process.argv.slice(2);
if (!leftPath || !rightPath) {
  console.error("使い方：node --experimental-strip-types e2e/compare-db.mts <old.json> <new.json>");
  process.exit(2);
}
assertDevTarget();
const env = readDevEnv();
const DEV_HOST = new URL(env.NEXT_PUBLIC_SUPABASE_URL).host;
const readOnlyFetch: typeof fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const method = (init?.method ?? "GET").toUpperCase();
  if (url.host !== DEV_HOST) throw new Error("blocked: host other than the dev Supabase project");
  if (method !== "GET" && method !== "HEAD") throw new Error(`blocked: ${method}`);
  return fetch(input, init);
};
const db = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
  global: { fetch: readOnlyFetch },
});

async function rows<T>(table: string, columns: string, sessionColumn: string, sessionId: string, order: string): Promise<T[]> {
  const { data, error } = await db.from(table).select(columns).eq(sessionColumn, sessionId).order(order).limit(5_000);
  if (error) throw new Error(`${table}: ${error.message}`);
  return data as T[];
}

const ms = (value: string | null) => (value === null ? null : Date.parse(value));

async function snapshot(sessionId: string) {
  const [session] = await rows<Record<string, string | null>>("recording_sessions",
    "status, consent_event_id, client_started_at, client_ended_at, started_at, ended_at", "id", sessionId, "started_at");
  const samples = await rows<Record<string, unknown>>("location_samples",
    "latitude, longitude, accuracy_m, visibility_state, geolocation_recorded_at, recorded_at", "session_id", sessionId, "recorded_at");
  const transport = await rows<Record<string, string | null>>("transport_segments",
    "mode, source, started_at, ended_at, superseded_at, created_at", "session_id", sessionId, "created_at");
  const moods = await rows<Record<string, string | null>>("mood_responses",
    "timing, mood, note, listening_event_id, instrument_version, answered_at", "session_id", sessionId, "timing");
  const weather = await rows<Record<string, string | null>>("weather_observations",
    "timing, status, error_code", "session_id", sessionId, "timing");
  const journeys = await rows<Record<string, string>>("journeys", "id", "session_id", sessionId, "id");

  const active = transport.filter((t) => t.superseded_at === null);
  return {
    session: session && {
      status: session.status,
      hasConsentSnapshot: session.consent_event_id !== null,
      hasClientStartedAt: session.client_started_at !== null,
      hasClientEndedAt: session.client_ended_at !== null,
      clientEndedAfterStarted: (ms(session.client_ended_at) ?? 0) > (ms(session.client_started_at) ?? 0),
    },
    locationSamples: {
      count: samples.length,
      coordinates: samples.map((s) => [s.latitude, s.longitude, s.accuracy_m, s.visibility_state]),
      withGeolocationTime: samples.filter((s) => s.geolocation_recorded_at !== null).length,
    },
    transport: {
      rows: transport.map((t) => ({ mode: t.mode, source: t.source, superseded: t.superseded_at !== null, open: t.ended_at === null })),
      firstStartsAtClientStart: active.length > 0 && ms(active[0].started_at) === ms(session?.client_started_at ?? null),
      contiguous: active.every((t, i) => i === 0 || ms(active[i - 1].ended_at) === ms(t.started_at)),
      lastEndsAtClientEnd: active.length > 0 && ms(active.at(-1)!.ended_at) === ms(session?.client_ended_at ?? null),
    },
    moods: moods.map((m) => ({ timing: m.timing, mood: m.mood, note: m.note, instrumentVersion: m.instrument_version, perTrack: m.listening_event_id !== null })),
    weather: weather.map((w) => ({ timing: w.timing, status: w.status, errorCode: w.error_code })),
    journey: journeys.length,
  };
}

const left = JSON.parse(readFileSync(leftPath, "utf8"));
const right = JSON.parse(readFileSync(rightPath, "utf8"));
const [a, b] = await Promise.all([snapshot(left.rawIds.sessionId), snapshot(right.rawIds.sessionId)]);

let differences = 0;
for (const key of Object.keys(a) as (keyof typeof a)[]) {
  const same = isDeepStrictEqual(a[key], b[key]);
  if (!same) differences++;
  console.log(`${same ? "一致" : "違い"}：${key}`);
  if (!same) {
    console.log(`  ${left.variant}: ${JSON.stringify(a[key]).slice(0, 1_500)}`);
    console.log(`  ${right.variant}: ${JSON.stringify(b[key]).slice(0, 1_500)}`);
  }
}
console.log(`\n${left.variant} の要約：${JSON.stringify({ ...a, locationSamples: { ...a.locationSamples, coordinates: "…" } })}`);
console.log(differences === 0 ? "\n結果：違いなし" : `\n結果：${differences} 件の違い`);
process.exit(differences === 0 ? 0 : 1);
