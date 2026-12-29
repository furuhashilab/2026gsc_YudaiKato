import { NextResponse } from "next/server";

import { loadExtendedCollectionSession } from "@/lib/extended-collection";
import { createSupabaseServiceRoleClient, getAuthenticatedUser } from "@/lib/supabase/server-client.ts";
import { observeWeather } from "@/lib/weather";
import { errorForLog } from "@/lib/error-log";

const REJECTION_MESSAGES = {
  start_only_while_recording: "開始時の天気は記録中にのみ取得できます。",
  end_only_after_session: "終了時の天気は記録の終了後に取得できます。",
  end_too_late: "記録の終了から時間が経っているため、終了時の天気は取得しません。",
} as const;

/**
 * 記録開始時・終了時の天気を取得して保存する。body: { timing: "start" | "end" }
 * 座標はクライアントから受け取らず、保存済みの位置サンプル（開始＝最初、終了＝最後）から
 * サーバーが選び、約1kmに丸めて送る。天気APIの失敗は status=failed として保存し、200で返す
 * （クライアントは結果を待たず、失敗しても記録の開始・終了を止めない）。
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: "認証が必要です。" }, { status: 401 });
  }

  const { id } = await params;
  const body: unknown = await request.json().catch(() => null);
  const timing = body && typeof body === "object" ? (body as { timing?: unknown }).timing : undefined;
  if (timing !== "start" && timing !== "end") {
    return NextResponse.json({ error: "timingはstartまたはendを指定してください。" }, { status: 400 });
  }

  const db = createSupabaseServiceRoleClient();
  try {
    const access = await loadExtendedCollectionSession(db, user.id, id);
    if (!access.ok) {
      return NextResponse.json({ error: access.error }, { status: access.status });
    }

    const result = await observeWeather(db, access.session, timing);
    switch (result.kind) {
      case "pending_location":
        return NextResponse.json({ pending: true }, { status: 202 });
      case "rejected":
        return NextResponse.json({ error: REJECTION_MESSAGES[result.reason] }, { status: 409 });
      case "observation": {
        const { observation } = result;
        // 丸め座標・観測値・状態のみ返す（APIキーやサンプルの正確な座標は含まれない）。
        return NextResponse.json({
          weather: {
            timing: observation.timing,
            status: observation.status,
            dt: observation.dt,
            weatherMain: observation.weatherMain,
            weatherDescription: observation.weatherDescription,
            tempC: observation.tempC,
            errorCode: observation.errorCode,
          },
        });
      }
    }
  } catch (cause) {
    console.error("Failed to save weather observation", errorForLog(cause));
    return NextResponse.json({ error: "天気の保存に失敗しました。" }, { status: 500 });
  }
}
