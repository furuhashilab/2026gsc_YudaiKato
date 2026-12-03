import type { SupabaseClient } from "@supabase/supabase-js";

import type { Mood, MoodResponse, MoodTiming, SetMoodInput } from "./types.ts";

type MoodResponseRow = {
  id: string;
  session_id: string;
  timing: MoodTiming;
  listening_event_id: string | null;
  mood: Mood;
  note: string | null;
  instrument_version: string;
  answered_at: string;
  created_at: string;
  updated_at: string;
};

function mapRow(row: MoodResponseRow): MoodResponse {
  return {
    id: row.id,
    sessionId: row.session_id,
    timing: row.timing,
    listeningEventId: row.listening_event_id,
    mood: row.mood,
    note: row.note,
    instrumentVersion: row.instrument_version,
    answeredAt: row.answered_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function listMoodResponses(
  client: SupabaseClient,
  sessionId: string,
): Promise<MoodResponse[]> {
  const { data, error } = await client
    .from("mood_responses")
    .select()
    .eq("session_id", sessionId)
    .order("created_at", { ascending: true });
  if (error) throw error;
  return (data ?? []).map(mapRow);
}

/**
 * 回答を上書き保存する（mood=nullなら取り消し＝行を削除してnullを返す）。
 * 上書きのたびにanswered_atは渡された端末時刻で更新される。
 */
export async function setMoodResponse(
  client: SupabaseClient,
  sessionId: string,
  input: SetMoodInput,
): Promise<MoodResponse | null> {
  const { data, error } = await client.rpc("mwm_set_mood_response", {
    p_session_id: sessionId,
    p_timing: input.timing,
    p_listening_event_id: input.listeningEventId,
    p_mood: input.mood,
    p_note: input.note,
    p_answered_at: input.answeredAt,
  });
  if (error) throw error;
  const rows = (data ?? []) as MoodResponseRow[];
  return rows[0] ? mapRow(rows[0]) : null;
}
