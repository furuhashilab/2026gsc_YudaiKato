import { normalizeExternalKeyPart } from "../timeline-join/lastfm-external-event-key.ts";

import type { ListenBrainzListen, ParsedListen } from "./types.ts";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * ListenBrainzのSpotify連携で取り込まれた曲か。実データ（2026-12-03確認）では、
 * この2つがそろう曲のlistened_atが「再生終了時刻」になっていた。
 * それ以外の送信クライアントでは、listened_atは一般に再生開始時刻である。
 */
export function isSpotifyImport(listen: ListenBrainzListen): boolean {
  const info = listen.track_metadata?.additional_info;
  return info?.music_service === "spotify.com" && info?.submission_client === "listenbrainz";
}

/** 再生時間（ms）。duration_ms → duration（秒）×1000 の順。正の有限数でなければnull。 */
export function resolveDurationMs(listen: ListenBrainzListen): number | null {
  const info = listen.track_metadata?.additional_info;
  const durationMs = info?.duration_ms;
  if (typeof durationMs === "number" && Number.isFinite(durationMs) && durationMs > 0) {
    return Math.round(durationMs);
  }
  const durationSeconds = info?.duration;
  if (typeof durationSeconds === "number" && Number.isFinite(durationSeconds) && durationSeconds > 0) {
    return Math.round(durationSeconds * 1_000);
  }
  return null;
}

/** 取得元を先頭に付けた一意キー（Last.fmの "lastfm:..." と衝突しない）。 */
export function createListenBrainzExternalEventKey(input: {
  username: string;
  listenedAtUnix: number;
  artistName: string;
  trackName: string;
}): string {
  return [
    "listenbrainz",
    normalizeExternalKeyPart(input.username),
    String(Math.trunc(input.listenedAtUnix)),
    normalizeExternalKeyPart(input.artistName),
    normalizeExternalKeyPart(input.trackName),
  ].join(":");
}

/**
 * ListenBrainzの1件をlistening_eventsへ保存する形に変換する純粋関数。
 * 再生中（playing_now）・時刻なし・曲名/アーティスト名なしの項目はnull（保存しない）。
 *
 *  - Spotify連携：listened_at＝再生終了。再生時間があれば 開始＝終了−再生時間（end_minus_duration）。
 *    再生時間が無ければ開始は不明（unknown_start）。開始時刻にはlistened_atを仮置きし、結合の対象から外す。
 *  - それ以外：listened_at＝再生開始（source_start）。再生時間があれば 終了＝開始＋再生時間。
 */
export function parseListen(listen: ListenBrainzListen, username: string): ParsedListen | null {
  if (listen.playing_now) return null;
  const listenedAtUnix = listen.listened_at;
  if (typeof listenedAtUnix !== "number" || !Number.isFinite(listenedAtUnix) || listenedAtUnix <= 0) {
    return null;
  }
  const trackName = listen.track_metadata?.track_name?.trim() ?? "";
  const artistName = listen.track_metadata?.artist_name?.trim() ?? "";
  if (!trackName || !artistName) return null;

  const listenedAtMs = listenedAtUnix * 1_000;
  const durationMs = resolveDurationMs(listen);

  let startedAtMs: number;
  let endedAtMs: number | null;
  let startTimeMethod: ParsedListen["startTimeMethod"];
  if (isSpotifyImport(listen)) {
    endedAtMs = listenedAtMs;
    if (durationMs !== null) {
      startedAtMs = listenedAtMs - durationMs;
      startTimeMethod = "end_minus_duration";
    } else {
      startedAtMs = listenedAtMs;
      startTimeMethod = "unknown_start";
    }
  } else {
    startedAtMs = listenedAtMs;
    endedAtMs = durationMs === null ? null : listenedAtMs + durationMs;
    startTimeMethod = "source_start";
  }

  const mbid = listen.track_metadata?.mbid_mapping?.recording_mbid;
  const releaseName = listen.track_metadata?.release_name?.trim();

  return {
    externalEventKey: createListenBrainzExternalEventKey({ username, listenedAtUnix, artistName, trackName }),
    trackName,
    artistName,
    albumName: releaseName ? releaseName : null,
    listenedAtUnix,
    startedAtMs,
    endedAtMs,
    startTimeMethod,
    durationMs,
    recordingMbid: typeof mbid === "string" && UUID_PATTERN.test(mbid) ? mbid.toLowerCase() : null,
    raw: listen,
  };
}

/** 取得範囲の前後に足す先読み幅（研究者決定 2026-12-04）。長い曲・終了後に終わる曲を取りこぼさないため。 */
export const LISTEN_FETCH_MARGIN_MS = 60 * 60_000;

/**
 * セッション[開始, 終了]（サーバー時刻）に対して、listened_atで取得する範囲（Unix秒、両端とも含まない）。
 * ListenBrainzのmin_ts/max_tsはどちらも境界を含まないため、1秒ずつ外側に広げる。
 */
export function listenFetchRange(sessionStartMs: number, sessionEndMs: number) {
  return {
    minTsExclusive: Math.floor((sessionStartMs - LISTEN_FETCH_MARGIN_MS) / 1_000) - 1,
    maxTsExclusive: Math.ceil((sessionEndMs + LISTEN_FETCH_MARGIN_MS) / 1_000) + 1,
  };
}

/**
 * 再生区間がセッションと重なるか。
 *  - 開始・終了が分かる曲：[開始, 終了) と [セッション開始, セッション終了] が重なる
 *    （再生時間0の場合は開始時刻がセッション内にあるか）
 *  - 終了が分からない曲（source_start・再生時間なし）：開始がセッション内
 *  - 開始が分からない曲（unknown_start）：分かっている終了（listened_at）がセッション内
 */
export function overlapsSession(listen: ParsedListen, sessionStartMs: number, sessionEndMs: number): boolean {
  if (listen.startTimeMethod === "unknown_start") {
    const endMs = listen.endedAtMs ?? listen.startedAtMs;
    return endMs >= sessionStartMs && endMs <= sessionEndMs;
  }
  if (listen.endedAtMs === null || listen.endedAtMs <= listen.startedAtMs) {
    return listen.startedAtMs >= sessionStartMs && listen.startedAtMs <= sessionEndMs;
  }
  return listen.startedAtMs <= sessionEndMs && listen.endedAtMs > sessionStartMs;
}
