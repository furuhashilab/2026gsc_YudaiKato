import type { SupabaseClient } from "@supabase/supabase-js";

import type { TransportMode, TransportSegment, TransportTimelineItem } from "./types.ts";

type TransportSegmentRow = {
  id: string;
  session_id: string;
  mode: TransportMode;
  started_at: string;
  ended_at: string | null;
  source: TransportSegment["source"];
  created_at: string;
};

function mapRow(row: TransportSegmentRow): TransportSegment {
  return {
    id: row.id,
    sessionId: row.session_id,
    mode: row.mode,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    source: row.source,
    createdAt: row.created_at,
  };
}

/** 有効な（事後修正で置き換えられていない）区間を開始時刻順に返す。 */
export async function listActiveTransportSegments(
  client: SupabaseClient,
  sessionId: string,
): Promise<TransportSegment[]> {
  const { data, error } = await client
    .from("transport_segments")
    .select("id, session_id, mode, started_at, ended_at, source, created_at")
    .eq("session_id", sessionId)
    .is("superseded_at", null)
    .order("started_at", { ascending: true });
  if (error) throw error;
  return (data ?? []).map(mapRow);
}

/** PostgreSQLのcheck_violation。切替時刻が現在の区間より前（古い・順序が逆の要求）の場合に返る。 */
export const STALE_TRANSPORT_SWITCH_ERROR_CODE = "23514";

/**
 * 記録中の切替（mwm_switch_transport_mode）。開いている区間をatで閉じ、新しい区間を開く。
 * clientEventIdで冪等（再送しても区間は増えない）。
 */
export async function switchTransportMode(
  client: SupabaseClient,
  input: { sessionId: string; mode: TransportMode; at: string; clientEventId: string },
): Promise<TransportSegment> {
  const { data, error } = await client
    .rpc("mwm_switch_transport_mode", {
      p_session_id: input.sessionId,
      p_mode: input.mode,
      p_at: input.at,
      p_client_event_id: input.clientEventId,
    })
    .single();
  if (error) throw error;
  return mapRow(data as TransportSegmentRow);
}

/**
 * 記録終了時に、開いたままの区間をendedAt（端末の終了タップ時刻）で閉じる。
 * 終了時刻より後に始まった区間は閉じられない（CHECK違反になる）ため対象外にする。
 * 何度呼んでも結果は同じ（冪等）。
 */
export async function closeOpenTransportSegment(
  client: SupabaseClient,
  sessionId: string,
  endedAt: string,
): Promise<void> {
  const { error } = await client
    .from("transport_segments")
    .update({ ended_at: endedAt })
    .eq("session_id", sessionId)
    .is("superseded_at", null)
    .is("ended_at", null)
    .lt("started_at", endedAt);
  if (error) throw error;
}

/** 事後修正（mwm_replace_transport_timeline）。itemsは検証済み・正規化済みの全区間。 */
export async function replaceTransportTimeline(
  client: SupabaseClient,
  sessionId: string,
  items: readonly TransportTimelineItem[],
): Promise<TransportSegment[]> {
  const { data, error } = await client.rpc("mwm_replace_transport_timeline", {
    p_session_id: sessionId,
    p_segments: items.map((item) => ({
      id: item.id ?? null,
      mode: item.mode,
      started_at: item.startedAt,
      ended_at: item.endedAt,
    })),
  });
  if (error) throw error;
  return ((data ?? []) as TransportSegmentRow[]).map(mapRow);
}
