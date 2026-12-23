import { NextResponse } from "next/server";

import { errorForLog } from "@/lib/error-log";
import { loadOwnRouteSummary } from "@/lib/journey-overview";
import { createSupabaseServiceRoleClient, getAuthenticatedUser } from "@/lib/supabase/server-client.ts";

/**
 * GET /api/journeys/[id]/route-summary：Library の 1 行に出す経路の図（SVG のパス）と距離。読み取りだけ。
 *
 * - 本人の Journey だけを返す。他人の ID・存在しない ID は 404（存在するかどうかを明かさない）。未ログインは 401。
 * - 返すのは SVG のパス（64×64 の座標）と距離だけで、緯度経度は返さない。
 * - キャッシュしない（no-store）。削除の依頼があったデータがキャッシュに残らないようにするため。
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const headers = { "Cache-Control": "private, no-store" };
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: "認証が必要です。" }, { status: 401, headers });

  const { id } = await params;
  try {
    const summary = await loadOwnRouteSummary(createSupabaseServiceRoleClient(), user.id, id);
    if (!summary) return NextResponse.json({ error: "Journeyが見つかりません。" }, { status: 404, headers });
    return NextResponse.json(summary, { headers });
  } catch (cause) {
    console.error("Failed to load route summary", errorForLog(cause));
    return NextResponse.json({ error: "経路の読み込みに失敗しました。" }, { status: 500, headers });
  }
}
