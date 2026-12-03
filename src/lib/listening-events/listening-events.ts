import type { SupabaseClient } from "@supabase/supabase-js";

import type {
  CreateListeningEventInput,
  ListeningEvent,
  ListeningEventWithTrack,
} from "./types.ts";

type ListeningEventRow = {
  id: string;
  session_id: string;
  track_id: string;
  external_event_key: string;
  started_at: string;
  ended_at: string | null;
  start_time_method: ListeningEvent["startTimeMethod"];
  source: ListeningEvent["source"];
  status: ListeningEvent["status"];
  raw_payload: Record<string, unknown> | null;
  created_at: string;
};

type ListeningEventWithTrackRow = ListeningEventRow & {
  tracks: { title: string; artist_name: string } | null;
};

function mapRow(row: ListeningEventRow): ListeningEvent {
  return {
    id: row.id,
    sessionId: row.session_id,
    trackId: row.track_id,
    externalEventKey: row.external_event_key,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    startTimeMethod: row.start_time_method,
    source: row.source,
    status: row.status,
    rawPayload: row.raw_payload,
    createdAt: row.created_at,
  };
}

function mapRowWithTrack(row: ListeningEventWithTrackRow): ListeningEventWithTrack {
  return {
    ...mapRow(row),
    trackName: row.tracks?.title ?? "",
    artistName: row.tracks?.artist_name ?? "",
  };
}

/**
 * external_event_keyの単純UNIQUE制約にON CONFLICT DO NOTHINGで重複を防ぐ。
 * listening_eventsはUPDATE禁止(append-only)のため、ここでも常にupsert+ignoreDuplicatesのみを使う。
 * 新規挿入された行のみが返る。
 */
export async function createListeningEvents(
  client: SupabaseClient,
  inputs: CreateListeningEventInput[],
): Promise<ListeningEvent[]> {
  if (inputs.length === 0) return [];

  const { data, error } = await client
    .from("listening_events")
    .upsert(
      inputs.map((input) => ({
        session_id: input.sessionId,
        track_id: input.trackId,
        external_event_key: input.externalEventKey,
        started_at: input.startedAt,
        ended_at: input.endedAt ?? null,
        start_time_method: input.startTimeMethod ?? "source_start",
        source: input.source ?? "lastfm_scrobble",
        raw_payload: input.rawPayload ?? null,
      })),
      { onConflict: "external_event_key", ignoreDuplicates: true },
    )
    .select();
  if (error) throw error;
  return (data ?? []).map(mapRow);
}

export async function listConfirmedListeningEventsWithTrack(
  client: SupabaseClient,
  sessionId: string,
): Promise<ListeningEventWithTrack[]> {
  const { data, error } = await client
    .from("listening_events")
    .select("*, tracks(title, artist_name)")
    .eq("session_id", sessionId)
    .eq("status", "confirmed")
    .order("started_at", { ascending: true });
  if (error) throw error;
  return (data ?? []).map(mapRowWithTrack);
}

/** 一覧表示など件数だけ必要な場合向け。トラック結合やソートをしないため軽量。 */
export async function countConfirmedListeningEventsBySession(
  client: SupabaseClient,
  sessionId: string,
): Promise<number> {
  const { count, error } = await client
    .from("listening_events")
    .select("id", { count: "exact", head: true })
    .eq("session_id", sessionId)
    .eq("status", "confirmed");
  if (error) throw error;
  return count ?? 0;
}
