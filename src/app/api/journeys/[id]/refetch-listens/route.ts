import { NextResponse } from "next/server";

import { runJourneyJoin } from "@/lib/journey-join";
import { getJourney } from "@/lib/journeys";
import { describeListenBrainzError, ingestListensForSession } from "@/lib/listenbrainz";
import { getRecordingSession } from "@/lib/recording-sessions";
import { createSupabaseServiceRoleClient, getAuthenticatedUser } from "@/lib/supabase/server-client.ts";
import { errorForLog } from "@/lib/error-log";

/**
 * 「曲を再取得」：ListenBrainzから取り込み直し、続けて再結合する。
 * ListenBrainzへの反映は再生から1.5時間ほど遅れるため、記録直後に取得できなかった曲を後から追加できる。
 * 取り込み済みの曲は重複せず、曲ごとの気分（listening_event_idに紐づく）も消えない。
 * 再結合は新しいjoin_runとして追加する。
 */
export async function POST(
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
    const session = await getRecordingSession(db, user.id, journey.sessionId);
    if (!session) {
      return NextResponse.json({ error: "Recording Sessionが見つかりません。" }, { status: 404 });
    }

    const outcome = await ingestListensForSession(db, user.id, session);
    if (outcome.kind === "session_not_ended") {
      return NextResponse.json({ error: "Recording Sessionが終了していません。" }, { status: 409 });
    }
    if (outcome.kind === "account_missing") {
      return NextResponse.json(
        { error: "ListenBrainzのユーザー名が登録されていません。/settings/music から登録してください。" },
        { status: 409 },
      );
    }
    if (outcome.kind === "not_listenbrainz_session") {
      return NextResponse.json(
        { error: "この記録は、音楽履歴をListenBrainzから取得する同意（v3）より前に記録されたため、再取得できません。" },
        { status: 409 },
      );
    }

    const join = await runJourneyJoin(db, journey);
    return NextResponse.json({
      fetchedAt: new Date().toISOString(),
      ...outcome.summary,
      joinRunId: join.joinRun.id,
      listeningEventCount: join.listeningEventCount,
      joinedCount: join.joinedCount,
    });
  } catch (cause) {
    const described = describeListenBrainzError(cause);
    if (described) {
      console.error("ListenBrainz refetch failed", { status: described.status, ...errorForLog(cause) });
      return NextResponse.json({ error: described.error }, { status: described.status });
    }
    console.error("Failed to refetch listens", errorForLog(cause));
    return NextResponse.json({ error: "曲の再取得に失敗しました。" }, { status: 500 });
  }
}
