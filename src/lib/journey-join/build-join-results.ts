import type { CreateJoinResultInput } from "../join-results/types.ts";
import type { ListeningEventWithTrack } from "../listening-events/types.ts";
import type { LocationSample } from "../location-samples/types.ts";
import { joinScrobblesWithLocations } from "../timeline-join/join-timeline.ts";
import { toTimelineLocationSample } from "../timeline-join/to-timeline-location-sample.ts";
import type { TimelineScrobble } from "../timeline-join/types.ts";

export type JoinResultDraft = Omit<CreateJoinResultInput, "joinRunId" | "sessionId">;

/** 保存済みの再生イベントを結合の入力に変換する（v0.3：終了時刻があれば渡す）。 */
export function toTimelineScrobble(event: ListeningEventWithTrack): TimelineScrobble {
  return {
    id: event.id,
    externalEventKey: event.externalEventKey,
    trackName: event.trackName,
    artistName: event.artistName,
    playedAt: event.startedAt,
    playedAtUnixMs: Date.parse(event.startedAt),
    durationMs: null,
    endedAtUnixMs: event.endedAt === null ? null : Date.parse(event.endedAt),
    source: event.source === "listenbrainz_listen" ? "listenbrainz" : "lastfm",
  };
}

/**
 * Journey 1件分の結合結果（保存用）を作る純粋関数。
 * 開始時刻が不明な曲（unknown_start）は結合の入力に含めない（前後の曲の区間にも影響させない）。
 * 代わりに、区間なし（end_method = unknown）の unmatched として警告付きで残し、
 * 「曲はあったが位置と結びつけられなかった」ことを分析時に数えられるようにする。
 */
export function buildJoinResultDrafts(
  listeningEvents: readonly ListeningEventWithTrack[],
  locationSamples: readonly LocationSample[],
): JoinResultDraft[] {
  const joinable = listeningEvents.filter((event) => event.startTimeMethod !== "unknown_start");
  const startUnknown = listeningEvents.filter((event) => event.startTimeMethod === "unknown_start");

  const joined = joinScrobblesWithLocations(
    joinable.map(toTimelineScrobble),
    locationSamples.map(toTimelineLocationSample),
  ).map((result): JoinResultDraft => ({
    listeningEventId: result.eventId,
    representativeLocationId: null,
    estimatedEndedAt: result.estimatedEndedAt,
    endMethod: result.endMethod,
    matchStatus: result.matchStatus,
    locationSampleCount: result.locationSampleCount,
    warnings: result.warnings,
  }));

  const excluded = startUnknown.map((event): JoinResultDraft => ({
    listeningEventId: event.id,
    representativeLocationId: null,
    estimatedEndedAt: null,
    endMethod: "unknown",
    matchStatus: "unmatched",
    locationSampleCount: 0,
    warnings: ["start_time_unknown"],
  }));

  return [...joined, ...excluded];
}
