import { createClient } from "@supabase/supabase-js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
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
 * 使い方:
 *   DRY_RUN=1 node --experimental-strip-types scripts/delete-user-data.mts --user-id=<uuid>
 *     件数サマリーだけを表示する（書き込みなし）。
 *   node --experimental-strip-types scripts/delete-user-data.mts --user-id=<uuid> --confirm=<uuid>
 *     実際に削除する。--confirmに同じuser-idを明示的に渡した場合のみ実行する
 *     （コピペミスでの誤爆を避けるため、フラグの有無だけでなく値の一致も要求する）。
 */

function requireEnv(env: Record<string, string>, name: string): string {
  const value = env[name];
  if (!value) throw new Error(`環境変数 ${name} が.env.localにありません。`);
  return value;
}

function loadEnvLocal(path: string): Record<string, string> {
  if (!existsSync(path)) return {};
  return Object.fromEntries(
    readFileSync(path, "utf8")
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith("#") && line.includes("="))
      .map((line) => {
        const idx = line.indexOf("=");
        return [line.slice(0, idx), line.slice(idx + 1)];
      }),
  );
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
      "user-id": { type: "string" },
      confirm: { type: "string" },
    },
  });

  const userId = values["user-id"];
  if (!userId || !UUID_PATTERN.test(userId)) {
    throw new Error("--user-id=<uuid> を指定してください（Supabaseダッシュボードで確認したuser id）。");
  }

  const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
  const processEnv = Object.fromEntries(
    Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined),
  );
  const env = { ...loadEnvLocal(resolve(repoRoot, ".env.local")), ...processEnv };
  const db: SupabaseClient = createClient(
    requireEnv(env, "NEXT_PUBLIC_SUPABASE_URL"),
    requireEnv(env, "SUPABASE_SERVICE_ROLE_KEY"),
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
