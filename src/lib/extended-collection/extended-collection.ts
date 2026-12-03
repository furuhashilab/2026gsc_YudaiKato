import type { SupabaseClient } from "@supabase/supabase-js";

import { getRecordingSession } from "@/lib/recording-sessions";
import type { RecordingSession } from "@/lib/recording-sessions";
import {
  EXTENDED_COLLECTION_CONSENT_VERSION,
  getConsentEventById,
  isExtendedDataCollectionEnabled,
} from "@/lib/research-consents";

/**
 * 気分・移動手段（P1）、天気（P2）などの追加データは、v2同意（これらの収集を説明した版）で
 * 記録されたセッションにだけ保存する。アプリ全体の有効化（RESEARCH_CONSENT_VERSION=v2）と
 * セッション単位の同意バージョンの両方を満たす場合のみtrue。
 */
export async function isExtendedCollectionSession(
  client: SupabaseClient,
  session: RecordingSession,
): Promise<boolean> {
  if (!isExtendedDataCollectionEnabled() || !session.consentEventId) return false;
  const consentEvent = await getConsentEventById(client, session.consentEventId);
  return consentEvent?.eventType === "granted" &&
    consentEvent.version === EXTENDED_COLLECTION_CONSENT_VERSION;
}

export type ExtendedCollectionSessionAccess =
  | { ok: true; session: RecordingSession }
  | { ok: false; status: 403 | 404; error: string };

/**
 * 追加データの書き込みAPI共通の前処理。本人のセッションであること（他人のIDは404で
 * 存在を明かさない）と、そのセッションが追加データの収集対象であることを確認する。
 */
export async function loadExtendedCollectionSession(
  client: SupabaseClient,
  userId: string,
  sessionId: string,
): Promise<ExtendedCollectionSessionAccess> {
  const session = await getRecordingSession(client, userId, sessionId);
  if (!session) {
    return { ok: false, status: 404, error: "Recording Sessionが見つかりません。" };
  }
  if (!(await isExtendedCollectionSession(client, session))) {
    return {
      ok: false,
      status: 403,
      error: "この記録は気分・移動手段の記録に対応した同意（v2）で開始されていません。",
    };
  }
  return { ok: true, session };
}
