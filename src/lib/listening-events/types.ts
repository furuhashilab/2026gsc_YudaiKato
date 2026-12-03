export type ListeningEventSource = "lastfm_scrobble" | "listenbrainz_listen";

/**
 * started_atの求め方。
 *  - source_start: 取得元の時刻＝再生開始（Last.fm、Spotify連携以外のListenBrainz）
 *  - end_minus_duration: ListenBrainzのSpotify連携。listened_atは再生終了なので、開始＝listened_at − duration_ms
 *  - unknown_start: Spotify連携だが再生時間が無く開始時刻を求められない。started_atはlistened_atの仮置きで、時刻結合の対象外
 */
export type StartTimeMethod = "source_start" | "end_minus_duration" | "unknown_start";

export type ListeningEvent = {
  id: string;
  sessionId: string;
  trackId: string;
  externalEventKey: string;
  startedAt: string;
  /** 再生終了時刻（分かる場合のみ。Last.fmはnull）。 */
  endedAt: string | null;
  startTimeMethod: StartTimeMethod;
  source: ListeningEventSource;
  status: "confirmed";
  rawPayload: Record<string, unknown> | null;
  createdAt: string;
};

export type CreateListeningEventInput = {
  sessionId: string;
  trackId: string;
  externalEventKey: string;
  startedAt: string;
  /** 省略時はnull / "source_start" / "lastfm_scrobble"（既存のLast.fm取り込みとの互換）。 */
  endedAt?: string | null;
  startTimeMethod?: StartTimeMethod;
  source?: ListeningEventSource;
  rawPayload?: Record<string, unknown> | null;
};

export type ListeningEventWithTrack = ListeningEvent & {
  trackName: string;
  artistName: string;
};
