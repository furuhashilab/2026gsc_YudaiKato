import { NextResponse } from "next/server";

import { getResearchConsentStatus, recordResearchConsent } from "@/lib/research-consents";
import { createSupabaseServiceRoleClient, getAuthenticatedUser } from "@/lib/supabase/server-client.ts";
import { errorForLog } from "@/lib/error-log";

export async function GET() {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: "認証が必要です。" }, { status: 401 });
  }

  const db = createSupabaseServiceRoleClient();
  try {
    const researchConsentStatus = await getResearchConsentStatus(db, user.id);
    return NextResponse.json({ researchConsentStatus });
  } catch (cause) {
    console.error("Failed to get research consent status", errorForLog(cause));
    return NextResponse.json(
      { error: "研究同意状態の取得に失敗しました。" },
      { status: 500 },
    );
  }
}

/** 現行バージョンへの同意を記録する。既に現行バージョンへ同意済みなら冪等（新規イベントは追加しない）。 */
export async function POST() {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: "認証が必要です。" }, { status: 401 });
  }

  const db = createSupabaseServiceRoleClient();
  try {
    const latestEvent = await recordResearchConsent(db, user.id);
    return NextResponse.json({ latestEvent }, { status: 201 });
  } catch (cause) {
    console.error("Failed to record research consent", errorForLog(cause));
    return NextResponse.json(
      { error: "研究同意の保存に失敗しました。" },
      { status: 500 },
    );
  }
}
