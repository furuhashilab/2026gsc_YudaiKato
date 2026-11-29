import type { SupabaseClient } from "@supabase/supabase-js";

import { CURRENT_RESEARCH_CONSENT_VERSION } from "@/lib/research-consents";

import { DEFAULT_JOURNEY_ALGORITHM_VERSION } from "./types.ts";
import type { AnalysisEligibleJourney, CreateJourneyInput, Journey } from "./types.ts";

type JourneyRow = {
  id: string;
  session_id: string;
  user_id: string;
  started_at: string;
  ended_at: string | null;
  status: Journey["status"];
  algorithm_version: string;
  visibility: Journey["visibility"];
  title: string | null;
  created_at: string;
  updated_at: string;
};

function mapRow(row: JourneyRow): Journey {
  return {
    id: row.id,
    sessionId: row.session_id,
    userId: row.user_id,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    status: row.status,
    algorithmVersion: row.algorithm_version,
    visibility: row.visibility,
    title: row.title,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function createJourney(
  client: SupabaseClient,
  input: CreateJourneyInput,
): Promise<Journey> {
  const { data, error } = await client
    .from("journeys")
    .insert({
      session_id: input.sessionId,
      user_id: input.userId,
      started_at: input.startedAt,
      algorithm_version: input.algorithmVersion ?? DEFAULT_JOURNEY_ALGORITHM_VERSION,
      title: input.title ?? null,
    })
    .select()
    .single();
  if (error) throw error;
  return mapRow(data);
}

export async function getJourney(
  client: SupabaseClient,
  userId: string,
  id: string,
): Promise<Journey | null> {
  const { data, error } = await client
    .from("journeys")
    .select()
    .eq("id", id)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw error;
  return data ? mapRow(data) : null;
}

/** journeys.session_idはUNIQUEのため、作成前にこれで存在確認し、再試行時の衝突エラーを避ける。 */
export async function getJourneyBySessionId(
  client: SupabaseClient,
  userId: string,
  sessionId: string,
): Promise<Journey | null> {
  const { data, error } = await client
    .from("journeys")
    .select()
    .eq("session_id", sessionId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw error;
  return data ? mapRow(data) : null;
}

export async function listJourneys(
  client: SupabaseClient,
  userId: string,
): Promise<Journey[]> {
  const { data, error } = await client
    .from("journeys")
    .select()
    .eq("user_id", userId)
    .order("started_at", { ascending: false });
  if (error) throw error;
  return (data ?? []).map(mapRow);
}

type AnalysisEligibleJourneyRow = JourneyRow & {
  consent_version: string;
  consented_at: string;
};

function mapAnalysisEligibleRow(row: AnalysisEligibleJourneyRow): AnalysisEligibleJourney {
  return {
    ...mapRow(row),
    consentVersion: row.consent_version,
    consentedAt: row.consented_at,
  };
}

/**
 * 分析対象Journey（記録開始時点でversionへの有効な同意があったもの）を全ユーザー分返す。
 * public.analysis_eligible_journeys（DB View）はservice_roleにのみSELECTを許可しているため、
 * 呼び出しは必ずcreateSupabaseServiceRoleClient()で作成したクライアントで行うこと
 * （anon/authenticatedクライアントでは権限エラーになる）。
 * 撤回済みユーザーの過去Journeyも対象に含まれる（撤回は新規記録の開始のみを妨げる）。
 */
export async function listAnalysisEligibleJourneys(
  client: SupabaseClient,
  version: string = CURRENT_RESEARCH_CONSENT_VERSION,
): Promise<AnalysisEligibleJourney[]> {
  const { data, error } = await client
    .from("analysis_eligible_journeys")
    .select()
    .eq("consent_version", version)
    .order("started_at", { ascending: true });
  if (error) throw error;
  return (data ?? []).map(mapAnalysisEligibleRow);
}
