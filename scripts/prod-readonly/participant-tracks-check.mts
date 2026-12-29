// 参加者ごとの記録の数と、曲が 0 件の記録の数（本番・読み取り専用。docs/music-walk-map-plan-v0.4.md §9）。
// 使い方：node --experimental-strip-types scripts/prod-readonly/participant-tracks-check.mts [--started-from=<収集開始の時刻（ISO）>]
// 本人の指示があったときだけ実行する。
//
// - 接続先はリポジトリ直下の .env.prod-readonly.local だけを読む（.env.local は開発用なので読まない）。
// - GET/HEAD 以外のメソッド、/rest/v1/ 以外のパス、本番以外のホストへのリクエストは送信前に止める（pilot-check.mts と同じ）。
// - 出力は件数と日付だけ。ID・表示名・ListenBrainz のユーザー名・曲名・座標は出さない。
//   参加者は登録の古い順に「参加者1, 2, …」と番号で示し、手がかりとして登録日（JST の日付）だけを出す。
// - --started-from を付けると、その時刻以降に始まった記録だけを数える（収集開始の時刻を渡す）。
/* eslint-disable @typescript-eslint/no-explicit-any -- 読み取った行をそのまま集計するだけの確認用スクリプトのため */
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";

import { createClient } from "@supabase/supabase-js";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
/** 終了からこの時間以内の記録は、ListenBrainz への反映待ちで 0 件のことがあるため別に数える。 */
const RECENT_MS = 2 * 60 * 60_000;

const { values: args } = parseArgs({ options: { "started-from": { type: "string" } }, strict: true });
const startedFrom = args["started-from"];
if (startedFrom !== undefined && Number.isNaN(Date.parse(startedFrom))) {
  console.error("--started-from を日時として読み取れません（例：2026-12-30T10:00:00+09:00）。");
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

const jstDay = (v: string) => new Date(Date.parse(v) + 9 * 3600_000).toISOString().slice(0, 10);

const profiles = await rows("profiles", "id, created_at", (q) => q.order("created_at", { ascending: true }).order("id"));
const accounts = await rows("music_accounts", "user_id, listenbrainz_username", (q) => q.eq("provider", "listenbrainz"));
const sessions = await rows("recording_sessions", "id, user_id, status, ended_at",
  (q) => (startedFrom === undefined ? q : q.gte("started_at", new Date(startedFrom).toISOString())).order("started_at"));

const trackCounts = new Map<string, number>();
for (let i = 0; i < sessions.length; i += 100) {
  const ids = sessions.slice(i, i + 100).map((s) => s.id);
  for (const e of await rows("listening_events", "session_id", (q) => q.in("session_id", ids))) {
    trackCounts.set(e.session_id, (trackCounts.get(e.session_id) ?? 0) + 1);
  }
}

const hasListenBrainz = new Set(accounts.filter((a) => a.listenbrainz_username?.trim()).map((a) => a.user_id));
const now = Date.now();
const participants = profiles.map((profile, index) => {
  const own = sessions.filter((s) => s.user_id === profile.id);
  const completed = own.filter((s) => s.status === "completed" && s.ended_at);
  const zero = completed.filter((s) => !trackCounts.get(s.id));
  const zeroRecent = zero.filter((s) => now - Date.parse(s.ended_at) < RECENT_MS);
  const settled = completed.length - zeroRecent.length;
  const settledZero = zero.length - zeroRecent.length;
  return {
    参加者: `参加者${index + 1}`,
    登録日: jstDay(profile.created_at),
    ListenBrainzのユーザー名: hasListenBrainz.has(profile.id) ? "登録あり" : "なし",
    記録: own.length,
    完了した記録: completed.length,
    曲が0件の記録: zero.length,
    "うち終了から2時間以内": zeroRecent.length,
    // 終了から2時間以内で 0 件の記録は、反映待ちの可能性があるため判定から除く。
    要確認: settledZero > 0 && settledZero === settled ? "曲が入った記録がない" : settledZero > 0 ? "曲が0件の記録あり" : "",
  };
});

console.log(`数えた記録：${startedFrom === undefined ? "すべて" : `${startedFrom} 以降に開始`}（読んだ時刻 ${new Date(now + 9 * 3600_000).toISOString().slice(0, 16)} JST）`);
console.table(participants);
const completedAll = participants.reduce((n, p) => n + p.完了した記録, 0);
const zeroAll = participants.reduce((n, p) => n + p.曲が0件の記録, 0);
console.log(JSON.stringify({
  参加者: participants.length,
  記録のある参加者: participants.filter((p) => p.記録 > 0).length,
  記録: sessions.length,
  完了した記録: completedAll,
  曲が0件の記録: zeroAll,
  "曲が入った記録がない参加者（2時間以内の記録を除く）": participants.filter((p) => p.要確認 === "曲が入った記録がない").length,
}, null, 2));
console.log("\nrequests by method:", requestLog);
