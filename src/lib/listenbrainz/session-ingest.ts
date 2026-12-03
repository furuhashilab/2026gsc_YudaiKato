import type { SupabaseClient } from "@supabase/supabase-js";

import { isListenBrainzSession } from "@/lib/extended-collection";
import { getListenBrainzAccount } from "@/lib/music-accounts";
import type { RecordingSession } from "@/lib/recording-sessions";

import { ListenBrainzError } from "./client.ts";
import { ingestListenBrainzListens } from "./ingest.ts";
import type { ListenIngestSummary } from "./ingest.ts";

export type SessionListenIngestOutcome =
  | { kind: "ingested"; summary: ListenIngestSummary }
  /** v3より前の同意で記録したセッション。ListenBrainzからは取り込まない。 */
  | { kind: "not_listenbrainz_session" }
  | { kind: "session_not_ended" }
  | { kind: "account_missing" };

/** セッション1件分の取り込み（APIルートから共通で使う）。 */
export async function ingestListensForSession(
  client: SupabaseClient,
  userId: string,
  session: RecordingSession,
): Promise<SessionListenIngestOutcome> {
  if (session.status !== "completed" || !session.endedAt) return { kind: "session_not_ended" };
  if (!(await isListenBrainzSession(client, session))) return { kind: "not_listenbrainz_session" };
  const account = await getListenBrainzAccount(client, userId);
  if (!account?.listenbrainzUsername) return { kind: "account_missing" };

  const summary = await ingestListenBrainzListens(client, {
    session: { ...session, endedAt: session.endedAt },
    username: account.listenbrainzUsername,
  });
  return { kind: "ingested", summary };
}

/** ListenBrainzの取得エラーを、利用者向けのメッセージとHTTPステータスに変換する。 */
export function describeListenBrainzError(cause: unknown): { status: number; error: string } | null {
  if (!(cause instanceof ListenBrainzError)) return null;
  switch (cause.code) {
    case "user_not_found":
      return { status: 409, error: "ListenBrainzのユーザー名が見つかりません。/settings/music で登録内容を確認してください。" };
    case "rate_limited":
      return { status: 503, error: "ListenBrainzが混み合っています。しばらくしてから再取得してください。" };
    default:
      return { status: 502, error: "ListenBrainzから再生履歴を取得できませんでした。しばらくしてから再取得してください。" };
  }
}
