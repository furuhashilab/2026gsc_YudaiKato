import { NextResponse } from "next/server";

import { withdrawResearchConsent } from "@/lib/research-consents";
import { createSupabaseServiceRoleClient, getAuthenticatedUser } from "@/lib/supabase/server-client.ts";
import { errorForLog } from "@/lib/error-log";

/**
 * 同意を撤回する（冪等）。既に未同意状態なら何もせず現状を返す。
 * 撤回後は新規Recording Sessionの作成ができなくなる（POST /api/recording-sessions側で検証）。
 * 既に記録済みのデータ（Journey等）は撤回だけでは削除されない。削除は別途、研究担当者への
 * 連絡と手順書に基づく削除スクリプトの実行が必要。
 */
export async function POST() {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: "認証が必要です。" }, { status: 401 });
  }

  const db = createSupabaseServiceRoleClient();
  try {
    const latestEvent = await withdrawResearchConsent(db, user.id);
    return NextResponse.json({ latestEvent }, { status: 200 });
  } catch (cause) {
    console.error("Failed to withdraw research consent", errorForLog(cause));
    return NextResponse.json(
      { error: "同意の撤回に失敗しました。" },
      { status: 500 },
    );
  }
}
