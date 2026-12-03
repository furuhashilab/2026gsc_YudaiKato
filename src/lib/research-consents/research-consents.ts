import type { SupabaseClient } from "@supabase/supabase-js";

import {
  assertAllowedConsentVersion,
  CURRENT_RESEARCH_CONSENT_VERSION,
} from "./types.ts";
import type { ConsentEvent, ConsentVersion, ResearchConsentStatus } from "./types.ts";

type ConsentEventRow = {
  id: string;
  user_id: string;
  event_type: ConsentEvent["eventType"];
  version: string;
  created_at: string;
};

function mapRow(row: ConsentEventRow): ConsentEvent {
  assertAllowedConsentVersion(row.version);
  return {
    id: row.id,
    userId: row.user_id,
    eventType: row.event_type,
    version: row.version,
    createdAt: row.created_at,
  };
}

/** そのユーザーの最新の同意イベント（一度も同意したことがなければnull）。 */
export async function getLatestConsentEvent(
  client: SupabaseClient,
  userId: string,
): Promise<ConsentEvent | null> {
  const { data, error } = await client
    .from("consent_events")
    .select()
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data ? mapRow(data) : null;
}

/** IDで同意イベントを取得する（セッションのconsent_event_idスナップショットの解決用）。 */
export async function getConsentEventById(
  client: SupabaseClient,
  id: string,
): Promise<ConsentEvent | null> {
  const { data, error } = await client
    .from("consent_events")
    .select()
    .eq("id", id)
    .maybeSingle();
  if (error) throw error;
  return data ? mapRow(data) : null;
}

async function insertConsentEvent(
  client: SupabaseClient,
  userId: string,
  eventType: ConsentEvent["eventType"],
  version: ConsentVersion,
): Promise<ConsentEvent> {
  // created_at はDBトリガー(mwm_consent_events_force_created_at)がnow()で上書きするため渡さない。
  const { data, error } = await client
    .from("consent_events")
    .insert({ user_id: userId, event_type: eventType, version })
    .select()
    .single();
  if (error) throw error;
  return mapRow(data);
}

/** 最新イベントから現在の同意状態を導出する。 */
export async function getResearchConsentStatus(
  client: SupabaseClient,
  userId: string,
): Promise<ResearchConsentStatus> {
  const latestEvent = await getLatestConsentEvent(client, userId);
  const consented =
    latestEvent?.eventType === "granted" && latestEvent.version === CURRENT_RESEARCH_CONSENT_VERSION;
  return { consented, needsReconsent: !consented, latestEvent };
}

/**
 * 現行バージョンへの同意を記録する。既に現行バージョンへのgrantedが最新なら
 * 新規イベントを追加せず、その既存イベントをそのまま返す（冪等）。
 */
export async function recordResearchConsent(
  client: SupabaseClient,
  userId: string,
): Promise<ConsentEvent> {
  const latestEvent = await getLatestConsentEvent(client, userId);
  if (latestEvent?.eventType === "granted" && latestEvent.version === CURRENT_RESEARCH_CONSENT_VERSION) {
    return latestEvent;
  }
  return insertConsentEvent(client, userId, "granted", CURRENT_RESEARCH_CONSENT_VERSION);
}

/**
 * 同意を撤回する。最新イベントが既にwithdrawn、または一度も同意していなければ
 * 何も追加せずその状態（既存イベント、または一度も同意がなければnull）を返す（冪等）。
 * 撤回後は新規Recording Sessionを作成できなくなる（/api/recording-sessions側で判定）。
 * 既に記録済みのJourneyは撤回だけでは削除されない。
 */
export async function withdrawResearchConsent(
  client: SupabaseClient,
  userId: string,
): Promise<ConsentEvent | null> {
  const latestEvent = await getLatestConsentEvent(client, userId);
  if (!latestEvent || latestEvent.eventType === "withdrawn") {
    return latestEvent;
  }
  // 撤回対象のバージョンを記録として残す（何に対する撤回かを後から追えるように）。
  return insertConsentEvent(client, userId, "withdrawn", latestEvent.version);
}
