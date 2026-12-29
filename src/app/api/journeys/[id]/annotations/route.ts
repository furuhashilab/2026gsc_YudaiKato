import { NextResponse } from "next/server";

import { isExtendedCollectionSession } from "@/lib/extended-collection";
import { listJoinResultsByJoinRunId } from "@/lib/join-results";
import { getLatestJoinRunByJourney } from "@/lib/join-runs";
import { getJourney } from "@/lib/journeys";
import { listConfirmedListeningEventsWithTrack } from "@/lib/listening-events";
import { listLocationSamplesBySession } from "@/lib/location-samples";
import { listMoodResponses } from "@/lib/mood-responses";
import { getRecordingSession } from "@/lib/recording-sessions";
import { createSupabaseServiceRoleClient, getAuthenticatedUser } from "@/lib/supabase/server-client.ts";
import { listActiveTransportSegments } from "@/lib/transport-segments";
import { listWeatherObservations } from "@/lib/weather";
import { errorForLog } from "@/lib/error-log";

/**
 * 結果画面・移動手段の修正画面で使う、本人申告データ（気分・移動手段）と曲一覧。
 * ?include=gps を付けると、修正画面の地図用に測位時刻つきの位置（本人のデータのみ）も返す。
 * 研究用の生データであり、本人以外には返さない（getJourneyが所有者で絞り込む）。
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: "認証が必要です。" }, { status: 401 });
  }

  const { id } = await params;
  const includeGps = new URL(request.url).searchParams.get("include") === "gps";
  const db = createSupabaseServiceRoleClient();

  try {
    const journey = await getJourney(db, user.id, id);
    if (!journey) {
      return NextResponse.json({ error: "Journeyが見つかりません。" }, { status: 404 });
    }
    const session = await getRecordingSession(db, user.id, journey.sessionId);
    if (!session) {
      return NextResponse.json({ error: "Recording Sessionが見つかりません。" }, { status: 404 });
    }

    const extendedCollection = await isExtendedCollectionSession(db, session);
    const [listeningEvents, latestJoinRun, moods, transportSegments, locationSamples, weather] = await Promise.all([
      listConfirmedListeningEventsWithTrack(db, session.id),
      getLatestJoinRunByJourney(db, journey.id),
      extendedCollection ? listMoodResponses(db, session.id) : Promise.resolve([]),
      extendedCollection ? listActiveTransportSegments(db, session.id) : Promise.resolve([]),
      includeGps ? listLocationSamplesBySession(db, session.id) : Promise.resolve([]),
      extendedCollection ? listWeatherObservations(db, session.id) : Promise.resolve([]),
    ]);
    const joinResults = latestJoinRun ? await listJoinResultsByJoinRunId(db, latestJoinRun.id) : [];
    const estimatedEndByEvent = new Map(
      joinResults.map((result) => [result.listeningEventId, result.estimatedEndedAt]),
    );

    return NextResponse.json({
      extendedCollection,
      session: {
        id: session.id,
        status: session.status,
        startedAt: session.startedAt,
        endedAt: session.endedAt,
        clientStartedAt: session.clientStartedAt,
        clientEndedAt: session.clientEndedAt,
      },
      tracks: listeningEvents.map((event) => ({
        listeningEventId: event.id,
        trackName: event.trackName,
        artistName: event.artistName,
        startedAt: event.startedAt,
        // unknown_start の曲は startedAt が仮置き（＝再生終了）なので、画面では開始時刻として扱わない。
        startTimeKnown: event.startTimeMethod !== "unknown_start",
        endedAt: event.endedAt,
        estimatedEndedAt: estimatedEndByEvent.get(event.id) ?? null,
      })),
      moods: moods.map((mood) => ({
        timing: mood.timing,
        listeningEventId: mood.listeningEventId,
        mood: mood.mood,
        note: mood.note,
        answeredAt: mood.answeredAt,
      })),
      transportSegments: transportSegments.map((segment) => ({
        id: segment.id,
        mode: segment.mode,
        startedAt: segment.startedAt,
        endedAt: segment.endedAt,
        source: segment.source,
      })),
      weather: weather.map((observation) => ({
        timing: observation.timing,
        status: observation.status,
        dt: observation.dt,
        weatherMain: observation.weatherMain,
        weatherDescription: observation.weatherDescription,
        tempC: observation.tempC,
        rain1hMm: observation.rain1hMm,
        errorCode: observation.errorCode,
      })),
      gpsPoints: locationSamples.map((sample) => ({
        t: sample.geolocationRecordedAt ?? sample.recordedAt,
        lon: sample.longitude,
        lat: sample.latitude,
      })),
    });
  } catch (cause) {
    console.error("Failed to get journey annotations", errorForLog(cause));
    return NextResponse.json({ error: "記録の詳細の取得に失敗しました。" }, { status: 500 });
  }
}
