import { NextResponse } from "next/server";

import { parseClientTimestamp } from "@/lib/client-time";
import {
  createRecordingSession,
  listRecordingSessions,
} from "@/lib/recording-sessions";
import { getResearchConsentStatus } from "@/lib/research-consents";
import { createSupabaseServiceRoleClient, getAuthenticatedUser } from "@/lib/supabase/server-client.ts";
import { errorForLog } from "@/lib/error-log";

export async function GET() {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: "認証が必要です。" }, { status: 401 });
  }

  const db = createSupabaseServiceRoleClient();
  try {
    const items = await listRecordingSessions(db, user.id);
    return NextResponse.json({ items });
  } catch (cause) {
    console.error("Failed to list recording sessions", errorForLog(cause));
    return NextResponse.json(
      { error: "Recording Sessionの取得に失敗しました。" },
      { status: 500 },
    );
  }
}

export async function POST(request: Request) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: "認証が必要です。" }, { status: 401 });
  }

  const body = await request.json().catch(() => ({}));
  const deviceInfo =
    body && typeof body === "object" && "deviceInfo" in body
      ? (body as { deviceInfo?: Record<string, unknown> | null }).deviceInfo ?? null
      : null;
  // 開始タップ時の端末時刻。壊れた値・極端にずれた値は保存せずnullにする（記録開始自体は止めない）。
  const clientStartedAt =
    body && typeof body === "object"
      ? parseClientTimestamp((body as { clientStartedAt?: unknown }).clientStartedAt, Date.now())
      : null;

  const db = createSupabaseServiceRoleClient();
  try {
    // ページ側のガード(requireJourneyReadyUser)はUI導線のみで、このAPIを直接叩く経路は
    // 迂回できてしまうため、新規記録の実際の起点であるここでも同意状態を検証する。
    // 同意撤回後に新規記録を開始できないことは、この検証がすべて担保する。
    const consentStatus = await getResearchConsentStatus(db, user.id);
    if (!consentStatus.consented || !consentStatus.latestEvent) {
      return NextResponse.json(
        { error: "記録を開始するには研究参加への同意が必要です。/consent から同意してください。" },
        { status: 403 },
      );
    }

    const recordingSession = await createRecordingSession(db, {
      userId: user.id,
      deviceInfo,
      consentEventId: consentStatus.latestEvent.id,
      clientStartedAt,
    });
    return NextResponse.json({ recordingSession }, { status: 201 });
  } catch (cause) {
    console.error("Failed to create recording session", errorForLog(cause));
    return NextResponse.json(
      { error: "Recording Sessionの作成に失敗しました。" },
      { status: 500 },
    );
  }
}
