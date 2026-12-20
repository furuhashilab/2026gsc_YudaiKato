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
 *   - join_runs：件数とアルゴリズムのバージョン、最新の join_run の join_results（曲の順に match_status・end_method・
 *     位置サンプル数・代表地点の有無・推定終了時刻の有無）
 *   - mood_responses の曲ごとの回答は、曲（listening_events を開始時刻の順に並べた番号）に対応づけて比べる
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

/**
 * 1 回に読む件数。Supabase の API は 1 回の応答の行数に上限（Max rows、既定 1000）があり、
 * limit を大きくしても切れる（1000 件を超える位置サンプルが比べられていなかった）。range でページに分け、
 * 空のページが返るまで読む。並び順に id を加え、ページの境目で行が抜けたり重複したりしないようにする。
 */
const PAGE_SIZE = 1000;

async function rows<T>(table: string, columns: string, sessionColumn: string, sessionId: string, order: string): Promise<T[]> {
  const all: T[] = [];
  for (let from = 0; ; ) {
    const { data, error } = await db.from(table).select(columns).eq(sessionColumn, sessionId)
      .order(order).order("id").range(from, from + PAGE_SIZE - 1);
    if (error) throw new Error(`${table}: ${error.message}`);
    const page = (data ?? []) as T[];
    if (page.length === 0) break;
    all.push(...page);
    from += page.length;
  }
  return all;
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
  const events = await rows<Record<string, string>>("listening_events", "id, started_at", "session_id", sessionId, "started_at");
  const trackIndex = new Map(events.map((e, i) => [e.id, i + 1]));
  const joinRuns = journeys.length > 0
    ? await rows<Record<string, string>>("join_runs", "id, algorithm_version, created_at", "journey_id", journeys[0].id, "created_at")
    : [];
  const latestRun = joinRuns.at(-1);
  const joinResults = latestRun
    ? await rows<Record<string, unknown>>("join_results",
      "listening_event_id, match_status, end_method, location_sample_count, representative_location_id, estimated_ended_at",
      "join_run_id", latestRun.id, "listening_event_id")
    : [];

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
    moods: moods
      .map((m) => ({ timing: m.timing, track: m.listening_event_id === null ? null : trackIndex.get(m.listening_event_id) ?? "?", mood: m.mood, note: m.note, instrumentVersion: m.instrument_version }))
      .sort((a, b) => `${a.timing}:${a.track}`.localeCompare(`${b.timing}:${b.track}`)),
    weather: weather.map((w) => ({ timing: w.timing, status: w.status, errorCode: w.error_code })),
    journey: journeys.length,
    joinRuns: { count: joinRuns.length, versions: joinRuns.map((r) => r.algorithm_version) },
    joinResults: joinResults
      .map((r) => ({
        track: trackIndex.get(r.listening_event_id as string) ?? "?",
        matchStatus: r.match_status,
        endMethod: r.end_method,
        locationSampleCount: r.location_sample_count,
        hasRepresentative: r.representative_location_id !== null,
        hasEstimatedEnd: r.estimated_ended_at !== null,
      }))
      .sort((a, b) => String(a.track).localeCompare(String(b.track))),
  };
}

const left = JSON.parse(readFileSync(leftPath, "utf8"));
const right = JSON.parse(readFileSync(rightPath, "utf8"));
const [a, b] = await Promise.all([snapshot(left.rawIds.sessionId), snapshot(right.rawIds.sessionId)]);
// どちらかのセッションが DB に無い（削除済みなど）と、比較の意味がないので止める。
for (const [side, snap] of [[left, a], [right, b]] as const) {
  if (!snap.session) {
    console.error(`${side.variant} のセッションが開発用 DB にありません（削除済みの可能性）。記録をとり直してください。`);
    process.exit(2);
  }
}

let differences = 0;
for (const key of Object.keys(a) as (keyof typeof a)[]) {
  const same = isDeepStrictEqual(a[key], b[key]);
  if (!same) differences++;
  console.log(`${same ? "一致" : "違い"}：${key}`);
  if (!same) {
    console.log(`  ${left.variant}: ${String(JSON.stringify(a[key])).slice(0, 1_500)}`);
    console.log(`  ${right.variant}: ${String(JSON.stringify(b[key])).slice(0, 1_500)}`);
  }
}
console.log(`\n${left.variant} の要約：${JSON.stringify({ ...a, locationSamples: { ...a.locationSamples, coordinates: "…" } })}`);
console.log(differences === 0 ? "\n結果：違いなし" : `\n結果：${differences} 件の違い`);
process.exit(differences === 0 ? 0 : 1);
