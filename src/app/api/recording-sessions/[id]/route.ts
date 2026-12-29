import { NextResponse } from "next/server";

import { parseClientTimestamp } from "@/lib/client-time";
import { isExtendedCollectionSession } from "@/lib/extended-collection";
import { endRecordingSession, getRecordingSession } from "@/lib/recording-sessions";
import { closeOpenTransportSegment } from "@/lib/transport-segments";
import { createSupabaseServiceRoleClient, getAuthenticatedUser } from "@/lib/supabase/server-client.ts";
import { errorForLog } from "@/lib/error-log";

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
    const recordingSession = await getRecordingSession(db, user.id, id);
    if (!recordingSession) {
      return NextResponse.json({ error: "Recording Sessionが見つかりません。" }, { status: 404 });
    }
    return NextResponse.json({ recordingSession });
  } catch (cause) {
    console.error("Failed to get recording session", errorForLog(cause));
    return NextResponse.json(
      { error: "Recording Sessionの取得に失敗しました。" },
      { status: 500 },
    );
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: "認証が必要です。" }, { status: 401 });
  }

  const { id } = await params;
  // 終了タップ時の端末時刻。結果画面の復旧経路など、送られない場合はnull（終了時刻不明）のまま。
  const body: unknown = await request.json().catch(() => null);
  const clientEndedAt =
    body && typeof body === "object"
      ? parseClientTimestamp((body as { clientEndedAt?: unknown }).clientEndedAt, Date.now())
      : null;

  const db = createSupabaseServiceRoleClient();
  try {
    const recordingSession = await getRecordingSession(db, user.id, id);
    if (!recordingSession) {
      return NextResponse.json({ error: "Recording Sessionが見つかりません。" }, { status: 404 });
    }
    if (recordingSession.status !== "recording") {
      return NextResponse.json(
        { error: "Recording Sessionはすでに終了しています。" },
        { status: 409 },
      );
    }

    // 開いたままの移動手段の区間を終了タップ時刻で閉じる。セッション終了より先に行うことで、
    // ここで失敗してもセッションは記録中のまま残り、クライアントの再試行で両方やり直せる。
    // 端末時刻が無い場合は閉じずに残す（終了時刻不明の区間として、事後修正で直せる）。
    if (clientEndedAt && (await isExtendedCollectionSession(db, recordingSession))) {
      await closeOpenTransportSegment(db, recordingSession.id, clientEndedAt);
    }

    const updated = await endRecordingSession(db, user.id, id, clientEndedAt);
    if (!updated) {
      return NextResponse.json(
        { error: "Recording Sessionの終了に失敗しました。" },
        { status: 409 },
      );
    }
    return NextResponse.json({ recordingSession: updated });
  } catch (cause) {
    console.error("Failed to end recording session", errorForLog(cause));
    return NextResponse.json(
      { error: "Recording Sessionの終了に失敗しました。" },
      { status: 500 },
    );
  }
}
