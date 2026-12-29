/**
 * 全員の記録について「曲を再取得」と同じ処理を、研究者がまとめて順に実行するスクリプト。
 *
 * 1件ごとの処理は POST /api/journeys/[id]/refetch-listens（結果画面・Detail の「曲を再取得」）と同じ関数を同じ順に呼ぶ：
 *   1. getRecordingSession（Journey の持ち主のセッション）
 *   2. ingestListensForSession（ListenBrainz から取り込み直す。取り込み済みの曲は重複しない）
 *   3. 取り込めた場合だけ runJourneyJoin（現行の結合で新しい join_run を追加する。前の join_run は消さない）
 * 記録の処理・取り込み・結合のロジックはここでは持たない（src/lib のものをそのまま使う）。
 * 「曲を再取得」と同じく、セッションが終わっていない・ListenBrainz のユーザー名がない・v3 より前の同意の記録は飛ばす。
 *
 * 接続先：
 *   --target-env=<ファイル> で必ず指定する（delete-user-data.mts と同じ。.env.local やシェルの環境変数は読まない）。
 *   使う値は NEXT_PUBLIC_SUPABASE_URL と SUPABASE_SERVICE_ROLE_KEY だけ。
 *   接続先の ref の先頭4文字と、本番（.env.prod-readonly.local）・開発用（.env.local）のどちらと同じかを表示する。
 * --consent-version=<v3 など>：
 *   本番の Vercel の RESEARCH_CONSENT_VERSION と同じ値を必ず指定する（ListenBrainz からの取り込みを許すかの判定に使われるため。
 *   アプリと同じ判定にするのが目的で、値を変えて動きを変えるためのものではない）。
 *
 * 使い方：
 *   node --experimental-strip-types scripts/refetch-all-journeys.mts --target-env=<ファイル> --consent-version=v3
 *     確認だけ（書き込みなし・ListenBrainz への問い合わせなし）。対象の記録ごとに、再取得できるか・今の曲の数・最新の結合を表示する。
 *   ... --execute
 *     実行する。表示された接続先の ref の先頭4文字を入力した場合だけ進む。記録ごとに ListenBrainz に問い合わせ、
 *     間を空けて（既定 2 秒。ListenBrainz の「1秒に1回まで」に合わせる）順に処理する。1件が失敗しても残りは続ける。
 *   --journey-id=<uuid>：この記録だけを対象にする（何度でも指定できる）。
 *   --started-from=<ISO 日時>：この時刻以降に始まった記録だけを対象にする（例：収集開始の時刻）。
 *
 * 出力には ID の先頭8文字・件数・状態だけを出す。ユーザー名・曲名・座標は出さない。
 */
import { createClient } from "@supabase/supabase-js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { existsSync, readFileSync } from "node:fs";
import { register } from "node:module";
import { dirname, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const WAIT_BETWEEN_JOURNEYS_MS = 2_000;

function loadEnvFile(path: string): Record<string, string> {
  if (!existsSync(path)) return {};
  return Object.fromEntries(
    readFileSync(path, "utf8")
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith("#") && line.includes("="))
      .map((line) => {
        const idx = line.indexOf("=");
        return [line.slice(0, idx).trim(), line.slice(idx + 1).trim().replace(/^["']|["']$/g, "")];
      }),
  );
}

/** https://<ref>.supabase.co → ref（check-supabase-target.mts と同じ規則）。 */
function refFromApiUrl(url: string | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname.match(/^([a-z0-9]{20})\.supabase\.co$/)?.[1] ?? null;
  } catch {
    return null;
  }
}

function describeTarget(ref: string): string {
  const sameAs = (file: string) => refFromApiUrl(loadEnvFile(resolve(REPO_ROOT, file)).NEXT_PUBLIC_SUPABASE_URL) === ref;
  if (sameAs(".env.prod-readonly.local")) return "本番（.env.prod-readonly.local と同じプロジェクト）";
  if (sameAs(".env.local")) return "開発用（.env.local と同じプロジェクト）";
  return "不明（.env.prod-readonly.local とも .env.local とも違うプロジェクト）";
}

function fail(message: string): never {
  console.error(message);
  process.exit(2);
}

const { values: args } = parseArgs({
  options: {
    "target-env": { type: "string" },
    "consent-version": { type: "string" },
    "journey-id": { type: "string", multiple: true },
    "started-from": { type: "string" },
    execute: { type: "boolean", default: false },
  },
  strict: true,
});

const targetEnvPath = args["target-env"] ? resolve(process.cwd(), args["target-env"]) : null;
if (!targetEnvPath) fail("--target-env=<ファイル> で接続先を指定してください。");
if (!existsSync(targetEnvPath)) fail(`${args["target-env"]} がありません。`);
const targetEnv = loadEnvFile(targetEnvPath);
const supabaseUrl = targetEnv.NEXT_PUBLIC_SUPABASE_URL;
const serviceRoleKey = targetEnv.SUPABASE_SERVICE_ROLE_KEY;
if (!supabaseUrl || !serviceRoleKey) fail(`${args["target-env"]} に NEXT_PUBLIC_SUPABASE_URL と SUPABASE_SERVICE_ROLE_KEY が必要です。`);
const ref = refFromApiUrl(supabaseUrl);
if (!ref) fail("NEXT_PUBLIC_SUPABASE_URL から ref を読み取れません。");

const consentVersion = args["consent-version"];
if (!consentVersion) fail("--consent-version=<本番の RESEARCH_CONSENT_VERSION と同じ値> を指定してください。");
// src/lib/research-consents は読み込み時に RESEARCH_CONSENT_VERSION を読むため、動的 import より前に入れる。
process.env.RESEARCH_CONSENT_VERSION = consentVersion;

const journeyIds = args["journey-id"] ?? [];
for (const id of journeyIds) if (!UUID_PATTERN.test(id)) fail(`--journey-id が UUID ではありません：${id}`);
const startedFrom = args["started-from"];
if (startedFrom !== undefined && Number.isNaN(Date.parse(startedFrom))) fail("--started-from を日時として読み取れません。");

register(new URL("./lib/src-alias-hooks.mjs", import.meta.url));
const { getRecordingSession } = await import("../src/lib/recording-sessions/index.ts");
const { ingestListensForSession, describeListenBrainzError } = await import("../src/lib/listenbrainz/index.ts");
const { runJourneyJoin } = await import("../src/lib/journey-join/index.ts");
const { isListenBrainzSession } = await import("../src/lib/extended-collection/index.ts");
const { getListenBrainzAccount } = await import("../src/lib/music-accounts/index.ts");
const { CURRENT_RESEARCH_CONSENT_VERSION } = await import("../src/lib/research-consents/index.ts");

const db: SupabaseClient = createClient(supabaseUrl, serviceRoleKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});

type JourneyRow = { id: string; user_id: string; session_id: string; started_at: string };

async function listTargetJourneys(): Promise<JourneyRow[]> {
  const out: JourneyRow[] = [];
  for (let from = 0; ; from += 1000) {
    let query = db.from("journeys").select("id, user_id, session_id, started_at").order("started_at", { ascending: true });
    if (journeyIds.length > 0) query = query.in("id", journeyIds);
    if (startedFrom !== undefined) query = query.gte("started_at", new Date(startedFrom).toISOString());
    const { data, error } = await query.range(from, from + 999);
    if (error) throw error;
    out.push(...(data as JourneyRow[]));
    if (data.length < 1000) return out;
  }
}

async function countListeningEvents(sessionId: string): Promise<number> {
  const { count, error } = await db.from("listening_events").select("id", { count: "exact", head: true }).eq("session_id", sessionId);
  if (error) throw error;
  return count ?? 0;
}

async function latestJoinRun(journeyId: string): Promise<string> {
  const { data, error } = await db.from("join_runs").select("algorithm_version, created_at")
    .eq("journey_id", journeyId).order("created_at", { ascending: false }).limit(1);
  if (error) throw error;
  return data[0] ? `${data[0].algorithm_version} ${data[0].created_at}` : "なし";
}

const short = (id: string) => id.slice(0, 8);
const SKIP_REASON = {
  session_not_ended: "セッションが終わっていない",
  not_listenbrainz_session: "v3 より前の同意の記録",
  account_missing: "ListenBrainz のユーザー名がない",
} as const;

console.log(`接続先：ref ${ref.slice(0, 4)}…（${describeTarget(ref)}）`);
console.log(`同意の版（RESEARCH_CONSENT_VERSION）：${CURRENT_RESEARCH_CONSENT_VERSION}`);
const journeys = await listTargetJourneys();
console.log(`対象の記録：${journeys.length} 件${startedFrom ? `（${startedFrom} 以降に開始）` : ""}${journeyIds.length ? "（--journey-id で指定）" : ""}`);
console.log(args.execute ? "モード：実行（書き込みあり・ListenBrainz に問い合わせる）" : "モード：確認だけ（書き込みなし）");

if (!args.execute) {
  for (const journey of journeys) {
    const session = await getRecordingSession(db, journey.user_id, journey.session_id);
    let status: string;
    if (!session) status = "セッションなし";
    else if (session.status !== "completed" || !session.endedAt) status = "飛ばす：セッションが終わっていない";
    else if (!(await isListenBrainzSession(db, session))) status = "飛ばす：v3 より前の同意の記録";
    else if (!(await getListenBrainzAccount(db, journey.user_id))?.listenbrainzUsername) status = "飛ばす：ListenBrainz のユーザー名がない";
    else status = "再取得できる";
    const events = session ? await countListeningEvents(session.id) : 0;
    console.log(`- ${short(journey.id)} 開始 ${journey.started_at}｜${status}｜今の曲 ${events} 件｜最新の結合 ${await latestJoinRun(journey.id)}`);
  }
  console.log("\n確認だけで終わりました。実行するには --execute を付けてください。");
  process.exit(0);
}

const rl = createInterface({ input: process.stdin, output: process.stdout });
const typed = (await rl.question(`実行すると ${journeys.length} 件の記録に取り込みと結合を書き込みます。接続先の ref の先頭4文字を入力してください：`)).trim();
rl.close();
if (typed !== ref.slice(0, 4)) fail("入力が接続先と一致しないため、何もせずに終わります。");

const tally = { joined: 0, skipped: 0, failed: 0, savedEvents: 0 };
for (const [index, journey] of journeys.entries()) {
  if (index > 0) await new Promise((done) => setTimeout(done, WAIT_BETWEEN_JOURNEYS_MS));
  const label = `- ${short(journey.id)} 開始 ${journey.started_at}`;
  try {
    const session = await getRecordingSession(db, journey.user_id, journey.session_id);
    if (!session) {
      tally.skipped += 1;
      console.log(`${label}｜飛ばす：セッションなし`);
      continue;
    }
    const outcome = await ingestListensForSession(db, journey.user_id, session);
    if (outcome.kind !== "ingested") {
      tally.skipped += 1;
      console.log(`${label}｜飛ばす：${SKIP_REASON[outcome.kind]}`);
      continue;
    }
    const join = await runJourneyJoin(db, { id: journey.id, sessionId: journey.session_id });
    tally.joined += 1;
    tally.savedEvents += outcome.summary.savedCount;
    console.log(`${label}｜取得 ${outcome.summary.fetchedCount}・記録中 ${outcome.summary.inSessionCount}・新しく保存 ${outcome.summary.savedCount}｜結合 ${join.joinRun.algorithmVersion}：曲 ${join.listeningEventCount}・結果 ${join.joinedCount}`);
  } catch (cause) {
    tally.failed += 1;
    const described = describeListenBrainzError(cause);
    const message = described ? `ListenBrainz（HTTP ${described.status}）` : cause instanceof Error ? cause.message : String(cause);
    console.log(`${label}｜失敗：${message}`);
  }
}
console.log(`\n終わりました：結合 ${tally.joined} 件・飛ばした ${tally.skipped} 件・失敗 ${tally.failed} 件・新しく保存した曲 ${tally.savedEvents} 件`);
