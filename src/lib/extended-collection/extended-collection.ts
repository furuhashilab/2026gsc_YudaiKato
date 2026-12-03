import type { SupabaseClient } from "@supabase/supabase-js";

import { getRecordingSession } from "@/lib/recording-sessions";
import type { RecordingSession } from "@/lib/recording-sessions";
import {
  EXTENDED_COLLECTION_CONSENT_VERSION,
  getConsentEventById,
  isConsentVersionAtLeast,
  isExtendedDataCollectionEnabled,
  isListenBrainzSourceEnabled,
  LISTENBRAINZ_CONSENT_VERSION,
} from "@/lib/research-consents";
import type { ConsentVersion } from "@/lib/research-consents";

/** セッション作成時に有効だった同意（granted）のバージョン。スナップショットが無ければnull。 */
async function getSessionConsentVersion(
  client: SupabaseClient,
  session: RecordingSession,
): Promise<ConsentVersion | null> {
  if (!session.consentEventId) return null;
  const consentEvent = await getConsentEventById(client, session.consentEventId);
  return consentEvent?.eventType === "granted" ? consentEvent.version : null;
}

/**
 * 気分・移動手段（P1）、天気（P2）などの追加データは、v2以降の同意（これらの収集を説明した版）で
 * 記録されたセッションにだけ保存する。アプリ全体の有効化（RESEARCH_CONSENT_VERSIONがv2以降）と
 * セッション単位の同意バージョンの両方を満たす場合のみtrue。
 */
export async function isExtendedCollectionSession(
  client: SupabaseClient,
  session: RecordingSession,
): Promise<boolean> {
  if (!isExtendedDataCollectionEnabled()) return false;
  const version = await getSessionConsentVersion(client, session);
  return version !== null && isConsentVersionAtLeast(version, EXTENDED_COLLECTION_CONSENT_VERSION);
}

/**
 * ListenBrainzから再生履歴を取り込んでよいセッションか。音楽履歴の取得元をListenBrainzと
 * 説明し、その再生履歴が公開されることを明記したv3以降の同意で記録されたセッションに限る。
 */
export async function isListenBrainzSession(
  client: SupabaseClient,
  session: RecordingSession,
): Promise<boolean> {
  if (!isListenBrainzSourceEnabled()) return false;
  const version = await getSessionConsentVersion(client, session);
  return version !== null && isConsentVersionAtLeast(version, LISTENBRAINZ_CONSENT_VERSION);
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
      error: "この記録は気分・移動手段の記録に対応した同意（v2以降）で開始されていません。",
    };
  }
  return { ok: true, session };
}
