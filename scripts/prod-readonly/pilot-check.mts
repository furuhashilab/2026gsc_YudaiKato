// パイロット Journey の確認（本番・読み取り専用。docs/music-walk-map-plan-v0.4.md §2 の P1）。
// 使い方：node --experimental-strip-types scripts/prod-readonly/pilot-check.mts <recording_session_id>
// 本人の指示があったときだけ実行する。
//
// - 接続先はリポジトリ直下の .env.prod-readonly.local だけを読む（.env.local は開発用なので読まない）。
// - GET/HEAD 以外のメソッド、/rest/v1/ 以外のパス、本番以外のホストへのリクエストは送信前に止める。
// - 出力は件数・状態・バージョン・日付と、raw_payload の項目名（キー）だけ。座標・曲名・アーティスト名・ユーザー情報・ID などの値は出さない。
// - map-data の曲区間のサンプル数は、#32 より前の実装（受信時刻基準）と #32 以降の実装（測位時刻基準＋入力検証。
//   src/lib/journey-map）の両方で計算し、join_results と比べる。
/* eslint-disable @typescript-eslint/no-explicit-any -- 読み取った行をそのまま集計するだけの確認用スクリプトのため */
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { createClient } from "@supabase/supabase-js";

import { selectSamplesInSegment } from "../../src/lib/journey-map/journey-map-data.ts";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

const sessionId = process.argv[2];
if (!sessionId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(sessionId)) {
  console.error("使い方：node --experimental-strip-types scripts/prod-readonly/pilot-check.mts <recording_session_id（UUID）>");
  process.exit(2);
}

const ENV_PATH = `${REPO}/.env.prod-readonly.local`;
if (!existsSync(ENV_PATH)) {
  console.error(".env.prod-readonly.local がありません（本番の接続先を明示したファイル）。作成してから実行してください。");
  process.exit(2);
}
const env = Object.fromEntries(
  readFileSync(ENV_PATH, "utf8").split("\n")
    .map((line) => line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/)).filter(Boolean)
    .map((m) => [m![1], m![2].replace(/^["']|["']$/g, "")]),
);
const PROD_HOST = new URL(env.NEXT_PUBLIC_SUPABASE_URL).host;

const requestLog: Record<string, number> = {};
const readOnlyFetch: typeof fetch = async (input, init) => {
  const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
  const url = new URL(input instanceof Request ? input.url : String(input));
  requestLog[method] = (requestLog[method] ?? 0) + 1;
  if (method !== "GET" && method !== "HEAD") throw new Error(`blocked non-read request: ${method}`);
  if (url.host !== PROD_HOST) throw new Error("blocked: unexpected host");
  if (!url.pathname.startsWith("/rest/v1/")) throw new Error("blocked non-REST path");
  return fetch(input, init);
};
const db = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
  global: { fetch: readOnlyFetch },
});

async function rows(table: string, columns: string, filter: (q: any) => any): Promise<any[]> {
  const out: any[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await filter(db.from(table).select(columns)).range(from, from + 999);
    if (error) throw new Error(`${table}: ${error.code ?? ""} ${error.message}`);
    out.push(...data);
    if (data.length < 1000) return out;
  }
}
const count = (items: any[], key: (x: any) => string) =>
  items.reduce((acc: Record<string, number>, x) => ({ ...acc, [key(x)]: (acc[key(x)] ?? 0) + 1 }), {});
const day = (v: string | null) => (v ? v.slice(0, 10) : null);
const verdict = (ok: boolean) => (ok ? "OK" : "要確認");
const report: Record<string, unknown> = {};

// --- 0. セッション ---
const [session] = await rows("recording_sessions",
  "id, status, started_at, ended_at, client_started_at, client_ended_at, consent_event_id", (q) => q.eq("id", sessionId));
if (!session) { console.error("セッションが見つかりません。"); process.exit(1); }
report["0. セッション"] = {
  status: session.status, 開始日: day(session.started_at),
  ended_at: session.ended_at ? "あり" : "なし", client_started_at: session.client_started_at ? "あり" : "なし",
  client_ended_at: session.client_ended_at ? "あり" : "なし",
};

// --- 1. 同意バージョン ---
const [consent] = session.consent_event_id
  ? await rows("consent_events", "event_type, version", (q) => q.eq("id", session.consent_event_id)) : [];
report["1. 同意"] = {
  スナップショット: consent ? `${consent.event_type} ${consent.version}` : "なし",
  判定: verdict(consent?.event_type === "granted" && consent?.version === "v3"),
};

// --- 2. 再生履歴 ---
const events = await rows("listening_events", "id, source, start_time_method, started_at, ended_at, raw_payload, created_at",
  (q) => q.eq("session_id", sessionId));
let endMinusDurationConsistent = 0, endMinusDurationChecked = 0;
for (const e of events.filter((x) => x.start_time_method === "end_minus_duration")) {
  endMinusDurationChecked++;
  const info = e.raw_payload?.track_metadata?.additional_info ?? {};
  const durationMs = typeof info.duration_ms === "number" ? info.duration_ms
    : typeof info.duration === "number" ? info.duration * 1000 : null;
  const listenedAtMs = typeof e.raw_payload?.listened_at === "number" ? e.raw_payload.listened_at * 1000 : null;
  const endOk = listenedAtMs !== null && e.ended_at !== null && Math.abs(Date.parse(e.ended_at) - listenedAtMs) < 1000;
  const startOk = durationMs !== null && e.ended_at !== null
    && Math.abs(Date.parse(e.ended_at) - Date.parse(e.started_at) - durationMs) < 1000;
  if (endOk && startOk) endMinusDurationConsistent++;
}
const isSpotify = (e: any) => {
  const info = e.raw_payload?.track_metadata?.additional_info ?? {};
  return info.music_service === "spotify.com" && info.submission_client === "listenbrainz";
};
report["2. 再生履歴"] = {
  件数: events.length,
  取得元別: count(events, (e) => e.source),
  開始時刻の求め方別: count(events, (e) => e.start_time_method),
  Spotify経由の件数: events.filter(isSpotify).length,
  "end_minus_duration の整合（終了=listened_at、終了−開始=duration）": `${endMinusDurationConsistent}/${endMinusDurationChecked}`,
  最新の取り込み日: day(events.map((e) => e.created_at).sort().at(-1) ?? null),
  判定: verdict(events.length > 0 && events.every((e) => e.source === "listenbrainz_listen")
    && endMinusDurationConsistent === endMinusDurationChecked),
};

// --- 3. 結合 ---
const [journey] = await rows("journeys", "id, started_at, algorithm_version", (q) => q.eq("session_id", sessionId));
const runs = journey ? await rows("join_runs", "id, algorithm_version, created_at", (q) => q.eq("journey_id", journey.id)) : [];
runs.sort((a, b) => b.created_at.localeCompare(a.created_at));
const latest = runs[0] ?? null;
const results = latest ? await rows("join_results",
  "listening_event_id, estimated_ended_at, end_method, match_status, location_sample_count, representative_location_id",
  (q) => q.eq("join_run_id", latest.id)) : [];
report["3. 結合"] = {
  Journey: journey ? "あり" : "なし",
  join_runs: count(runs, (r) => r.algorithm_version),
  最新の結合日: day(latest?.created_at ?? null),
  最新のバージョン: latest?.algorithm_version ?? null,
  join_results: results.length,
  match_status別: count(results, (r) => r.match_status),
  end_method別: count(results, (r) => r.end_method),
  代表地点あり: results.filter((r) => r.representative_location_id).length,
  "再生履歴の件数と一致": verdict(results.length === events.length),
  判定: verdict(latest?.algorithm_version === "v0.3" && results.length === events.length),
};

// --- 4. 気分・移動手段・天気 ---
const moods = await rows("mood_responses", "timing, mood, listening_event_id", (q) => q.eq("session_id", sessionId));
const transport = await rows("transport_segments", "mode, source, ended_at, superseded_at", (q) => q.eq("session_id", sessionId));
const weather = await rows("weather_observations", "timing, status, error_code, dt, location_sampled_at",
  (q) => q.eq("session_id", sessionId));
const active = transport.filter((t) => t.superseded_at === null);
report["4. 気分・移動手段・天気"] = {
  気分: {
    開始時: moods.some((m) => m.timing === "start") ? "あり" : "なし",
    終了時: moods.some((m) => m.timing === "end") ? "あり" : "なし",
    曲ごと: moods.filter((m) => m.timing === "retrospective").length,
  },
  移動手段: {
    区間数_有効: active.length,
    live: active.filter((t) => t.source === "live").length,
    post: active.filter((t) => t.source === "post").length,
    置き換え済み: transport.length - active.length,
    "live の乗換（2区間目以降）": Math.max(0, transport.filter((t) => t.source === "live").length - 1),
    終了時刻なしの区間: active.filter((t) => t.ended_at === null).length,
    手段の種類数: new Set(active.map((t) => t.mode)).size,
  },
  天気: Object.fromEntries(["start", "end"].map((timing) => {
    const w = weather.find((x) => x.timing === timing);
    if (!w) return [timing, "行なし"];
    const lagMin = w.dt && w.location_sampled_at
      ? Math.round(Math.abs(Date.parse(w.dt) - Date.parse(w.location_sampled_at)) / 60_000) : null;
    return [timing, `${w.status}${w.error_code ? `（${w.error_code}）` : ""}${lagMin !== null ? `、観測時刻と測位時刻の差 約${lagMin}分` : ""}`];
  })),
  判定: verdict(weather.some((w) => w.timing === "start") && weather.some((w) => w.timing === "end")),
};

// --- 5. map-data の曲区間と join_results のサンプル数 ---
const samples = (await rows("location_samples",
  "id, recorded_at, geolocation_recorded_at, latitude, longitude, accuracy_m", (q) => q.eq("session_id", sessionId).order("recorded_at")))
  .map((r) => ({ id: r.id, recordedAt: r.recorded_at, geolocationRecordedAt: r.geolocation_recorded_at,
    latitude: r.latitude, longitude: r.longitude, accuracyM: r.accuracy_m }));
const startById = new Map(events.map((e) => [e.id, Date.parse(e.started_at)]));
const segments = results.filter((r) => r.estimated_ended_at !== null && startById.has(r.listening_event_id));
let matchBefore32 = 0, matchPr32 = 0;
for (const r of segments) {
  const a = startById.get(r.listening_event_id)!, b = Date.parse(r.estimated_ended_at);
  const before32Count = samples.filter((s) => { const t = Date.parse(s.recordedAt); return t >= a && t < b; }).length;
  const prCount = selectSamplesInSegment(samples, a, b).length;
  if (before32Count === r.location_sample_count) matchBefore32++;
  if (prCount === r.location_sample_count) matchPr32++;
}
report["5. 地図（map-data）"] = {
  位置サンプル: samples.length,
  測位時刻なし: samples.filter((s) => s.geolocationRecordedAt === null).length,
  曲区間の数: segments.length,
  "サンプル数が join_results と一致（#32 より前の実装：受信時刻基準）": `${matchBefore32}/${segments.length}`,
  "サンプル数が join_results と一致（#32 以降の実装）": `${matchPr32}/${segments.length}`,
  判定_PR32: verdict(matchPr32 === segments.length),
};

// --- 6. listening_events.raw_payload の項目名（キー）だけ（値は出さない。プライバシー調査 2026-12-15） ---
// ListenBrainz のユーザー名（user_name）などの識別情報が raw_payload に含まれるかを確かめる。
// セッション内の全行の項目名を合わせ、入れ子は「親.子」で示す。配列の中身は見ない。
const keyPaths = (value: unknown, prefix = ""): string[] =>
  value && typeof value === "object" && !Array.isArray(value)
    ? Object.keys(value).flatMap((key) => [`${prefix}${key}`, ...keyPaths((value as Record<string, unknown>)[key], `${prefix}${key}.`)])
    : [];
const rawPayloadKeys = [...new Set(events.flatMap((e) => keyPaths(e.raw_payload)))].sort();
report["6. raw_payload の項目名（値は出さない）"] = {
  対象の行数: events.length,
  項目名: rawPayloadKeys,
  "user_name を含む": rawPayloadKeys.includes("user_name"),
};

console.log(JSON.stringify(report, null, 2));
console.log("\nrequests by method:", requestLog);
