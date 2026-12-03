/** GET /1/user/{user}/listens の1件（使う項目だけ。その他の項目もraw_payloadとして保存する）。 */
export type ListenBrainzListen = {
  inserted_at?: number;
  listened_at?: number;
  playing_now?: boolean;
  recording_msid?: string;
  user_name?: string;
  track_metadata?: {
    track_name?: string;
    artist_name?: string;
    release_name?: string;
    additional_info?: {
      duration_ms?: number;
      /** 秒。duration_msが無い送信クライアントで使われることがある。 */
      duration?: number;
      music_service?: string;
      submission_client?: string;
      [key: string]: unknown;
    };
    mbid_mapping?: {
      recording_mbid?: string;
      [key: string]: unknown;
    };
    [key: string]: unknown;
  };
  [key: string]: unknown;
};

export type ListenBrainzListensResponse = {
  payload?: {
    count?: number;
    listens?: ListenBrainzListen[];
    [key: string]: unknown;
  };
};

export type ListenStartTimeMethod = "source_start" | "end_minus_duration" | "unknown_start";

/** listening_eventsへ保存する形に変換した1件。時刻はUnixミリ秒。 */
export type ParsedListen = {
  externalEventKey: string;
  trackName: string;
  artistName: string;
  albumName: string | null;
  /** 元のlistened_at（Unix秒）。raw_payloadにも残る。 */
  listenedAtUnix: number;
  startedAtMs: number;
  /** 再生終了。分からなければnull。 */
  endedAtMs: number | null;
  startTimeMethod: ListenStartTimeMethod;
  durationMs: number | null;
  recordingMbid: string | null;
  raw: ListenBrainzListen;
};
