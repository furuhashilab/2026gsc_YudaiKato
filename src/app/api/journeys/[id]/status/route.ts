import { NextResponse } from "next/server";

import { isListenBrainzSession } from "@/lib/extended-collection";
import { assessGpsCoverage } from "@/lib/gps-coverage";
import { getJourney } from "@/lib/journeys";
import { getLatestJoinRunByJourney } from "@/lib/join-runs";
import { listJoinResultsByJoinRunId } from "@/lib/join-results";
import { listConfirmedListeningEventsWithTrack } from "@/lib/listening-events";
import { listLocationSamplesBySession } from "@/lib/location-samples";
import { getRecordingSession } from "@/lib/recording-sessions";
import { createSupabaseServiceRoleClient, getAuthenticatedUser } from "@/lib/supabase/server-client.ts";
import { sessionTimelineBounds } from "@/lib/transport-segments";
import { errorForLog } from "@/lib/error-log";

/**
 * /journey/[id]/resultが現在の進捗を表示し、復旧（未完了処理の再実行）を判断するための状態を返す。
 * 件数はlistening_events・location_samples・join_resultsの実データから都度集計し、
 * クライアント側に一時的な状態を持たせずページ再読み込み後も同じ結果を再現できるようにする。
 */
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

    const recordingSession = await getRecordingSession(db, user.id, journey.sessionId);
    if (!recordingSession) {
      return NextResponse.json({ error: "Recording Sessionが見つかりません。" }, { status: 404 });
    }

    const [locationSamples, listeningEvents, latestJoinRun, listenBrainzSession] = await Promise.all([
      listLocationSamplesBySession(db, journey.sessionId),
      listConfirmedListeningEventsWithTrack(db, journey.sessionId),
      getLatestJoinRunByJourney(db, journey.id),
      isListenBrainzSession(db, recordingSession),
    ]);
    const joinResults = latestJoinRun ? await listJoinResultsByJoinRunId(db, latestJoinRun.id) : [];
    // 位置サンプルの測位時刻（端末時計）と揃えるため、記録時間も端末時刻を優先する。
    const bounds = sessionTimelineBounds(recordingSession, Date.now());

    return NextResponse.json({
      journey: { id: journey.id, startedAt: journey.startedAt, endedAt: journey.endedAt },
      recordingSession: {
        id: recordingSession.id,
        status: recordingSession.status,
        endedAt: recordingSession.endedAt,
      },
      locationSampleCount: locationSamples.length,
      gpsCoverage: assessGpsCoverage({
        sampleTimesMs: locationSamples.map((sample) =>
          Date.parse(sample.geolocationRecordedAt ?? sample.recordedAt)),
        startMs: bounds.startMs,
        endMs: bounds.endMs,
      }),
      listeningEventCount: listeningEvents.length,
      startUnknownCount: listeningEvents.filter((event) => event.startTimeMethod === "unknown_start").length,
      // listenbrainz: 同意v3以降の記録（ListenBrainzから取り込み・再取得できる）
      // legacy: それより前の記録（Last.fmの終了により、新たな取り込みはしない）
      musicSource: listenBrainzSession ? "listenbrainz" : "legacy",
      joinResultCount: joinResults.length,
      hasJoinRun: latestJoinRun !== null,
    });
  } catch (cause) {
    console.error("Failed to get journey status", errorForLog(cause));
    return NextResponse.json(
      { error: "Journeyの状態取得に失敗しました。" },
      { status: 500 },
    );
  }
}
