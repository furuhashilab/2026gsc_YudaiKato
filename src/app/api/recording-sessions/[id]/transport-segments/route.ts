import { NextResponse } from "next/server";

import { loadExtendedCollectionSession } from "@/lib/extended-collection";
import { createSupabaseServiceRoleClient, getAuthenticatedUser } from "@/lib/supabase/server-client.ts";
import {
  listActiveTransportSegments,
  parseTimelineItems,
  replaceTransportTimeline,
  sessionTimelineBounds,
  validateTimeline,
} from "@/lib/transport-segments";
import { errorForLog } from "@/lib/error-log";

/** PostgreSQLのexclusion_violation（区間の重なり）。検証をすり抜けた場合の最終防衛線。 */
const EXCLUSION_VIOLATION = "23P01";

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
    const access = await loadExtendedCollectionSession(db, user.id, id);
    if (!access.ok) {
      return NextResponse.json({ error: access.error }, { status: access.status });
    }
    const segments = await listActiveTransportSegments(db, access.session.id);
    return NextResponse.json({ segments });
  } catch (cause) {
    console.error("Failed to list transport segments", errorForLog(cause));
    return NextResponse.json({ error: "移動手段の取得に失敗しました。" }, { status: 500 });
  }
}

/**
 * 事後修正（source=post）。body: { segments: [{ id?, mode, startedAt, endedAt }] }
 * 修正後のタイムライン全体を送る。idが付いていて内容が同じ区間はそのまま残り、
 * それ以外の既存区間はsupersededになる（削除はしない）。記録終了後のみ受け付ける。
 */
export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: "認証が必要です。" }, { status: 401 });
  }

  const { id } = await params;
  const body: unknown = await request.json().catch(() => null);
  const parsed = parseTimelineItems(
    body && typeof body === "object" ? (body as { segments?: unknown }).segments : undefined,
  );
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }

  const db = createSupabaseServiceRoleClient();
  try {
    const access = await loadExtendedCollectionSession(db, user.id, id);
    if (!access.ok) {
      return NextResponse.json({ error: access.error }, { status: access.status });
    }
    if (access.session.status === "recording") {
      return NextResponse.json(
        { error: "記録中は記録画面で移動手段を切り替えてください。" },
        { status: 409 },
      );
    }

    const validated = validateTimeline(parsed.items, sessionTimelineBounds(access.session, Date.now()));
    if (!validated.ok) {
      return NextResponse.json({ error: validated.error }, { status: 400 });
    }

    const segments = await replaceTransportTimeline(db, access.session.id, validated.items);
    return NextResponse.json({ segments });
  } catch (cause) {
    if ((cause as { code?: unknown })?.code === EXCLUSION_VIOLATION) {
      return NextResponse.json({ error: "区間どうしが重なっています。" }, { status: 400 });
    }
    console.error("Failed to replace transport timeline", errorForLog(cause));
    return NextResponse.json({ error: "移動手段の保存に失敗しました。" }, { status: 500 });
  }
}
