import { createClient } from "@supabase/supabase-js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { existsSync, readFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";

/**
 * 指定ユーザーの関連データを整合的に削除するスクリプト（Option A: アカウント全体の削除）。
 *
 * auth.admin.deleteUser()でauth.usersの行を削除すると、public.profiles(ON DELETE CASCADE)
 * を起点に、既存のFK設計がmusic_accounts/recording_sessions/journeys/consent_events まで
 * カスケード削除する。recording_sessionsの削除はさらにlocation_samples/listening_events/
 * journeys/transport_segments/mood_responses/weather_observationsへ、journeysの削除はjoin_runs/join_resultsへと連鎖する。個別テーブルを手動でDELETE
 * する実装にしない（順序ミス・削除漏れのリスクを避けるため、既存のFKカスケードだけに頼る）。
 *
 * 削除しないもの: tracks / track_external_ids は共有カタログであり、このユーザー以外の
 * listening_eventsからも参照されうるため、ユーザー削除の対象にしない。
 *
 * 手順はdocs/user-data-deletion-runbook.mdを参照。現時点ではテスト環境のダミーデータでのみ
 * 検証済み。本番ユーザーに対して実行する前に、必ずテスト環境で動作確認すること。
 *
 * 接続先（2026-12-15 変更）:
 *   接続先は --target-env=<ファイル> で必ず指定する。指定がなければ止まる。
 *   （名前を --env-file にしないこと：Node 22 はスクリプト名の後ろの --env-file も自分のオプションとして解釈し、
 *   そのファイルを process.env に読み込んでしまう。2026-12-15 に確認。）.env.local（開発用）や
 *   シェルの環境変数は読まない（P3 で .env.local が開発用になり、以前の作りでは手順書どおりに実行すると
 *   開発用 DB で削除されていたため）。使う値は NEXT_PUBLIC_SUPABASE_URL と SUPABASE_SERVICE_ROLE_KEY だけ。
 *   実行すると、接続先の ref の先頭4文字と、それが本番（.env.prod-readonly.local）・開発用（.env.local）の
 *   どちらと一致するかを表示する。削除の前には、その ref の先頭4文字を人が入力しないと進まない。
 *
 * 使い方:
 *   node --experimental-strip-types scripts/delete-user-data.mts --target-env=<ファイル> --user-id=<uuid>
 *     接続先と件数サマリーだけを表示する（書き込みなし）。
 *   node --experimental-strip-types scripts/delete-user-data.mts --target-env=<ファイル> --user-id=<uuid> --confirm=<uuid>
 *     実際に削除する。--confirmに同じuser-idを明示的に渡し（コピペミスでの誤爆を避けるため、フラグの有無だけでなく
 *     値の一致も要求する）、さらに表示された接続先の ref の先頭4文字を入力した場合のみ実行する。
 */

function requireEnv(env: Record<string, string>, name: string, file: string): string {
  const value = env[name];
  if (!value) throw new Error(`${file} に ${name} がありません。`);
  return value;
}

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

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** https://<ref>.supabase.co → ref（check-supabase-target.mts と同じ規則）。 */
function refFromApiUrl(url: string | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname.match(/^([a-z0-9]{20})\.supabase\.co$/)?.[1] ?? null;
  } catch {
    return null;
  }
}

/** 接続先が、手元のどの環境ファイルと同じプロジェクトかを示す（ref は先頭4文字だけ表示する）。 */
function describeTarget(repoRoot: string, ref: string): string {
  const sameAs = (file: string) => refFromApiUrl(loadEnvFile(resolve(repoRoot, file)).NEXT_PUBLIC_SUPABASE_URL) === ref;
  if (sameAs(".env.prod-readonly.local")) return "本番（.env.prod-readonly.local と同じプロジェクト）";
  if (sameAs(".env.local")) return "開発用（.env.local と同じプロジェクト）";
  return "不明（.env.prod-readonly.local とも .env.local とも違うプロジェクト）";
}

/** 人が接続先の ref の先頭4文字を入力して確かめる。一致しなければ false。 */
async function confirmTargetByTyping(ref: string): Promise<boolean> {
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  try {
    const answer = await rl.question(
      `削除を実行します。接続先の ref の先頭4文字（${ref.slice(0, 4)}）を入力してください（中止するには Enter）：`,
    );
    return answer.trim() === ref.slice(0, 4);
  } finally {
    rl.close();
  }
}

// head:trueは、このSupabase環境ではテーブルが存在しない等のエラー時にも
// error:null・count:null・HTTP 204を返すことが確認できたため使わない（削除確認
// スクリプトで「本当は失敗しているのに0件」と誤判定するのを避けるため）。
// select("id", {count:"exact"}).limit(0)は行を取得せずcountだけを取りつつ、
// 失敗時は通常どおりerrorを返す。
async function countWhere(
  db: SupabaseClient,
  table: string,
  column: string,
  values: readonly string[],
): Promise<number> {
  if (values.length === 0) return 0;
  const { count, error } = await db
    .from(table)
    .select("id", { count: "exact" })
    .in(column, values as string[])
    .limit(0);
  if (error) throw error;
  if (count === null) throw new Error(`${table}.${column}の件数取得に失敗しました（countがnull）。`);
  return count;
}

async function countByColumn(
  db: SupabaseClient,
  table: string,
  column: string,
  userId: string,
): Promise<number> {
  const { count, error } = await db
    .from(table)
    .select("id", { count: "exact" })
    .eq(column, userId)
    .limit(0);
  if (error) throw error;
  if (count === null) throw new Error(`${table}.${column}の件数取得に失敗しました（countがnull）。`);
  return count;
}

async function idsByUserId(db: SupabaseClient, table: string, userId: string): Promise<string[]> {
  const { data, error } = await db.from(table).select("id").eq("user_id", userId);
  if (error) throw error;
  return (data ?? []).map((row: { id: string }) => row.id);
}

type DeletionSummary = {
  profiles: number;
  music_accounts: number;
  recording_sessions: number;
  location_samples: number;
  listening_events: number;
  journeys: number;
  join_runs: number;
  join_results: number;
  consent_events: number;
  transport_segments: number;
  mood_responses: number;
  weather_observations: number;
};

/** 子テーブルを数えるための親ID。削除後の確認でも削除前のIDを使う（下記summarizeUserData参照）。 */
type DeletionScope = { sessionIds: string[]; journeyIds: string[] };

async function collectDeletionScope(db: SupabaseClient, userId: string): Promise<DeletionScope> {
  return {
    sessionIds: await idsByUserId(db, "recording_sessions", userId),
    journeyIds: await idsByUserId(db, "journeys", userId),
  };
}

/**
 * scopeは削除前に取得したID。削除後にIDを取り直すと親行が消えているため空になり、
 * 子テーブル（location_samples・transport_segments・mood_responsesなど）が残っていても
 * 常に0件と判定してしまう。削除前のIDで数え直すことで、カスケード漏れを検出できるようにする。
 */
async function summarizeUserData(
  db: SupabaseClient,
  userId: string,
  { sessionIds, journeyIds }: DeletionScope,
): Promise<DeletionSummary> {

  const [
    profiles,
    musicAccounts,
    recordingSessions,
    locationSamples,
    listeningEvents,
    journeys,
    joinRuns,
    joinResults,
    consentEvents,
    transportSegments,
    moodResponses,
    weatherObservations,
  ] = await Promise.all([
    countByColumn(db, "profiles", "id", userId),
    countByColumn(db, "music_accounts", "user_id", userId),
    countByColumn(db, "recording_sessions", "user_id", userId),
    countWhere(db, "location_samples", "session_id", sessionIds),
    countWhere(db, "listening_events", "session_id", sessionIds),
    countByColumn(db, "journeys", "user_id", userId),
    countWhere(db, "join_runs", "journey_id", journeyIds),
    countWhere(db, "join_results", "session_id", sessionIds),
    countByColumn(db, "consent_events", "user_id", userId),
    countWhere(db, "transport_segments", "session_id", sessionIds),
    countWhere(db, "mood_responses", "session_id", sessionIds),
    countWhere(db, "weather_observations", "session_id", sessionIds),
  ]);

  return {
    profiles,
    music_accounts: musicAccounts,
    recording_sessions: recordingSessions,
    location_samples: locationSamples,
    listening_events: listeningEvents,
    journeys,
    join_runs: joinRuns,
    join_results: joinResults,
    consent_events: consentEvents,
    transport_segments: transportSegments,
    mood_responses: moodResponses,
    weather_observations: weatherObservations,
  };
}

async function main() {
  const { values } = parseArgs({
    options: {
      "target-env": { type: "string" },
      "user-id": { type: "string" },
      confirm: { type: "string" },
    },
  });

  const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
  const envFileArg = values["target-env"];
  if (!envFileArg) {
    throw new Error(
      "--target-env=<ファイル> で接続先を必ず指定してください（本番の削除は .env.prod-readonly.local。手順書 §3 を参照）。",
    );
  }
  const envFile = resolve(process.cwd(), envFileArg);
  if (!existsSync(envFile)) throw new Error(`${envFileArg} がありません。`);
  const envLabel = relative(repoRoot, envFile) || envFileArg;

  const userId = values["user-id"];
  if (!userId || !UUID_PATTERN.test(userId)) {
    throw new Error("--user-id=<uuid> を指定してください（Supabaseダッシュボードで確認したuser id）。");
  }

  // 指定したファイルの値だけを使う（.env.local やシェルの環境変数は読まない）。
  const env = loadEnvFile(envFile);
  const supabaseUrl = requireEnv(env, "NEXT_PUBLIC_SUPABASE_URL", envLabel);
  const ref = refFromApiUrl(supabaseUrl);
  if (!ref) throw new Error(`${envLabel} の NEXT_PUBLIC_SUPABASE_URL から ref を読めません。`);
  console.log(JSON.stringify({
    phase: "target",
    envFile: envLabel,
    ref: `${ref.slice(0, 4)}…`,
    project: describeTarget(repoRoot, ref),
  }, null, 2));

  const db: SupabaseClient = createClient(
    supabaseUrl,
    requireEnv(env, "SUPABASE_SERVICE_ROLE_KEY", envLabel),
    { auth: { autoRefreshToken: false, persistSession: false } },
  );

  const { data: userLookup, error: userLookupError } = await db.auth.admin.getUserById(userId);
  if (userLookupError || !userLookup?.user) {
    throw new Error(`user-id ${userId} はauth.usersに見つかりません。既に削除済みか、IDを確認してください。`);
  }

  const scope = await collectDeletionScope(db, userId);
  const before = await summarizeUserData(db, userId, scope);
  console.log(JSON.stringify({ phase: "before", userId, counts: before }, null, 2));

  const confirmed = values.confirm === userId;
  if (!confirmed) {
    console.log(JSON.stringify({
      phase: "dry-run-only",
      message: "削除は実行していません。実行するには --confirm=<同じuser-id> を指定してください。",
    }, null, 2));
    return;
  }

  if (!(await confirmTargetByTyping(ref))) {
    console.log(JSON.stringify({ phase: "aborted", message: "入力が接続先の ref と一致しないため、削除していません。" }, null, 2));
    process.exitCode = 1;
    return;
  }

  const { error: deleteError } = await db.auth.admin.deleteUser(userId);
  if (deleteError) throw deleteError;

  const after = await summarizeUserData(db, userId, scope);
  console.log(JSON.stringify({ phase: "after", userId, counts: after }, null, 2));

  const remaining = Object.values(after).reduce((sum, count) => sum + count, 0);
  if (remaining > 0) {
    throw new Error(
      `削除後も${remaining}件のデータが残っています。カスケード設定(ON DELETE CASCADE)に漏れがないか確認してください。`,
    );
  }
  console.log("削除完了: 残存データ0件を確認しました。");
}

await main();
