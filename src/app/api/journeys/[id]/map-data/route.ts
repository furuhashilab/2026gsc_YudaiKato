import { NextResponse } from "next/server";

import { journeyEndedAt } from "@/lib/journey-display";
import { buildGpsTrack, buildSegmentGeometry, selectSamplesInSegment } from "@/lib/journey-map";
import type { SegmentGeometry } from "@/lib/journey-map";
import { getJourney } from "@/lib/journeys";
import { listJoinResultsByJoinRunId } from "@/lib/join-results";
import type { JoinResult } from "@/lib/join-results";
import { getLatestJoinRunByJourney } from "@/lib/join-runs";
import { listConfirmedListeningEventsWithTrack } from "@/lib/listening-events";
import type { ListeningEventWithTrack } from "@/lib/listening-events";
import { listLocationSamplesBySession } from "@/lib/location-samples";
import type { LocationSample } from "@/lib/location-samples";
import { getRecordingSession } from "@/lib/recording-sessions";
import { createSupabaseServiceRoleClient, getAuthenticatedUser } from "@/lib/supabase/server-client.ts";
import { errorForLog } from "@/lib/error-log";

type SegmentProperties = {
  joinResultId: string;
  trackName: string;
  artistName: string;
  startedAt: string;
  estimatedEndedAt: string;
  matchStatus: string;
};

type SegmentFeature = {
  type: "Feature";
  geometry: SegmentGeometry;
  properties: SegmentProperties;
};

/** 曲区間[event.startedAt, joinResult.estimatedEndedAt)に含まれる位置サンプルからFeatureを組み立てる。 */
function buildSegmentFeature(
  joinResult: JoinResult & { estimatedEndedAt: string },
  event: ListeningEventWithTrack,
  samplesInRange: LocationSample[],
): SegmentFeature {
  return {
    type: "Feature",
    geometry: buildSegmentGeometry(samplesInRange),
    properties: {
      joinResultId: joinResult.id,
      trackName: event.trackName,
      artistName: event.artistName,
      startedAt: event.startedAt,
      estimatedEndedAt: joinResult.estimatedEndedAt,
      matchStatus: joinResult.matchStatus,
    },
  };
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: "認証が必要です。" }, { status: 401 });
  }

  const { id } = await params;
  const db = createSupabaseServiceRoleClient();

  try {
    const journey = await getJourney(db, user.id, id);
    if (!journey) {
      return NextResponse.json({ error: "Journeyが見つかりません。" }, { status: 404 });
    }

    const [locationSamples, listeningEvents, joinRun, session] = await Promise.all([
      listLocationSamplesBySession(db, journey.sessionId),
      listConfirmedListeningEventsWithTrack(db, journey.sessionId),
      getLatestJoinRunByJourney(db, journey.id),
      getRecordingSession(db, user.id, journey.sessionId),
    ]);

    const joinResults = joinRun ? await listJoinResultsByJoinRunId(db, joinRun.id) : [];
    const eventsById = new Map(listeningEvents.map((event) => [event.id, event]));

    const segments = joinResults.flatMap((joinResult) => {
      const event = eventsById.get(joinResult.listeningEventId);
      // 開始時刻が不明な曲（end_method = unknown）は区間を持たないため地図には出さない。
      if (!event || joinResult.estimatedEndedAt === null) return [];
      const placedResult = { ...joinResult, estimatedEndedAt: joinResult.estimatedEndedAt };

      const startedAtMs = new Date(event.startedAt).getTime();
      const estimatedEndedAtMs = new Date(placedResult.estimatedEndedAt).getTime();
      // 時刻結合と同じ基準（測位時刻優先）・同じ半開区間で切り出す。
      const samplesInRange = selectSamplesInSegment(locationSamples, startedAtMs, estimatedEndedAtMs);

      return [{
        joinResultId: joinResult.id,
        trackName: event.trackName,
        artistName: event.artistName,
        startedAt: event.startedAt,
        estimatedEndedAt: placedResult.estimatedEndedAt,
        matchStatus: joinResult.matchStatus,
        geoJson: buildSegmentFeature(placedResult, event, samplesInRange),
      }];
    });

    return NextResponse.json({
      journey: {
        id: journey.id,
        startedAt: journey.startedAt,
        // journeys.ended_at は書き込まれないため、セッションの終了時刻（サーバーの時刻）を返す（journey-display/end-time.ts）。
        endedAt: journeyEndedAt(journey, session),
      },
      gpsTrack: buildGpsTrack(locationSamples),
      segments,
    });
  } catch (cause) {
    console.error("Failed to build journey map data", errorForLog(cause));
    return NextResponse.json(
      { error: "Journeyの地図データ取得に失敗しました。" },
      { status: 500 },
    );
  }
}
