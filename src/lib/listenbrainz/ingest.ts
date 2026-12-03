import type { SupabaseClient } from "@supabase/supabase-js";

import { createListeningEvents } from "@/lib/listening-events";
import type { CreateListeningEventInput } from "@/lib/listening-events";
import type { RecordingSession } from "@/lib/recording-sessions";
import type { Track } from "@/lib/tracks";
import { addTrackExternalId, findOrCreateTrack } from "@/lib/tracks";

import { fetchListensInRange } from "./client.ts";
import type { ListenBrainzClientOptions } from "./client.ts";
import { listenFetchRange, overlapsSession, parseListen } from "./to-listening-event.ts";
import type { ParsedListen } from "./types.ts";

export type ListenIngestSummary = {
  /** 取得範囲（セッション前後60分を含む）で取得した件数。 */
  fetchedCount: number;
  /** 再生区間がセッションと重なった件数（保存対象）。 */
  inSessionCount: number;
  /** 今回新たに保存した件数（既に保存済みの曲は数えない）。 */
  savedCount: number;
  /** 再生時間が無く開始時刻が分からない曲の件数（保存はするが結合の対象外）。 */
  startUnknownCount: number;
};

/**
 * 終了済みセッションの時間帯に再生区間が重なるListenBrainzの再生を取り込む。
 * 範囲の判定はサーバー時刻（started_at / ended_at）で行う。
 * external_event_keyでON CONFLICT DO NOTHINGのため、何度実行しても重複しない（再取得に使える）。
 */
export async function ingestListenBrainzListens(
  client: SupabaseClient,
  input: { session: RecordingSession & { endedAt: string }; username: string },
  options: ListenBrainzClientOptions = {},
): Promise<ListenIngestSummary> {
  const sessionStartMs = Date.parse(input.session.startedAt);
  const sessionEndMs = Date.parse(input.session.endedAt);
  const range = listenFetchRange(sessionStartMs, sessionEndMs);

  const listens = await fetchListensInRange({ username: input.username, ...range }, options);

  const inSession = new Map<string, ParsedListen>();
  for (const listen of listens) {
    const parsed = parseListen(listen, input.username);
    if (parsed && overlapsSession(parsed, sessionStartMs, sessionEndMs)) {
      inSession.set(parsed.externalEventKey, parsed);
    }
  }

  const trackCache = new Map<string, Promise<Track>>();
  const inputs: CreateListeningEventInput[] = [];
  for (const parsed of [...inSession.values()].sort((a, b) => a.startedAtMs - b.startedAtMs)) {
    const cacheKey = `${parsed.artistName}\u0000${parsed.trackName}`;
    let trackPromise = trackCache.get(cacheKey);
    if (!trackPromise) {
      trackPromise = findOrCreateTrack(client, {
        title: parsed.trackName,
        artistName: parsed.artistName,
        albumName: parsed.albumName,
        durationMs: parsed.durationMs,
      });
      trackCache.set(cacheKey, trackPromise);
    }
    const track = await trackPromise;
    if (parsed.recordingMbid) {
      await addTrackExternalId(client, track.id, "musicbrainz_recording", parsed.recordingMbid);
    }

    inputs.push({
      sessionId: input.session.id,
      trackId: track.id,
      externalEventKey: parsed.externalEventKey,
      startedAt: new Date(parsed.startedAtMs).toISOString(),
      endedAt: parsed.endedAtMs === null ? null : new Date(parsed.endedAtMs).toISOString(),
      startTimeMethod: parsed.startTimeMethod,
      source: "listenbrainz_listen",
      // 元のlistened_atを含むレスポンスの1件をそのまま残す。
      rawPayload: parsed.raw as Record<string, unknown>,
    });
  }

  const saved = await createListeningEvents(client, inputs);
  return {
    fetchedCount: listens.length,
    inSessionCount: inputs.length,
    savedCount: saved.length,
    startUnknownCount: inputs.filter((item) => item.startTimeMethod === "unknown_start").length,
  };
}
