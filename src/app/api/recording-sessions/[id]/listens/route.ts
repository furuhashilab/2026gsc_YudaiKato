import { NextResponse } from "next/server";

import { describeListenBrainzError, ingestListensForSession } from "@/lib/listenbrainz";
import { getRecordingSession } from "@/lib/recording-sessions";
import { createSupabaseServiceRoleClient, getAuthenticatedUser } from "@/lib/supabase/server-client.ts";
import { errorForLog } from "@/lib/error-log";

/**
 * 終了済みセッションの時間帯に再生区間が重なるListenBrainzの再生を取り込む。
 * 何度実行しても重複しない。v3より前の同意で記録したセッションでは取り込まず
 * { skipped: true } を返す（結果画面の処理は止めない）。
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
    const session = await getRecordingSession(db, user.id, id);
    if (!session) {
      return NextResponse.json({ error: "Recording Sessionが見つかりません。" }, { status: 404 });
    }

    const outcome = await ingestListensForSession(db, user.id, session);
    switch (outcome.kind) {
      case "session_not_ended":
        return NextResponse.json({ error: "Recording Sessionが終了していません。" }, { status: 409 });
      case "account_missing":
        return NextResponse.json(
          { error: "ListenBrainzのユーザー名が登録されていません。/settings/music から登録してください。" },
          { status: 409 },
        );
      case "not_listenbrainz_session":
        return NextResponse.json({ skipped: true, reason: "consent_before_v3" });
      case "ingested":
        return NextResponse.json({ skipped: false, ...outcome.summary }, { status: 201 });
    }
  } catch (cause) {
    const described = describeListenBrainzError(cause);
    if (described) {
      console.error("ListenBrainz ingestion failed", { status: described.status, ...errorForLog(cause) });
      return NextResponse.json({ error: described.error }, { status: described.status });
    }
    console.error("Failed to ingest ListenBrainz listens", errorForLog(cause));
    return NextResponse.json({ error: "再生履歴の取得または保存に失敗しました。" }, { status: 500 });
  }
}
