import { NextResponse } from "next/server";

import { parseClientTimestamp } from "@/lib/client-time";
import { loadExtendedCollectionSession } from "@/lib/extended-collection";
import { createSupabaseServiceRoleClient, getAuthenticatedUser } from "@/lib/supabase/server-client.ts";
import {
  isTransportMode,
  sessionTimelineBounds,
  STALE_TRANSPORT_SWITCH_ERROR_CODE,
  switchTransportMode,
  TIMELINE_BOUNDS_TOLERANCE_MS,
} from "@/lib/transport-segments";
import { errorForLog } from "@/lib/error-log";

/**
 * 記録中の移動手段の切替（source=live）。body: { mode, at, clientEventId }
 * atは切替タップ時の端末時刻。clientEventIdで冪等なので、通信失敗時はそのまま再送してよい。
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
  const { mode, at, clientEventId } =
    body && typeof body === "object" ? (body as Record<string, unknown>) : {};

  const nowMs = Date.now();
  const atIso = parseClientTimestamp(at, nowMs);
  if (!isTransportMode(mode) || !atIso ||
      typeof clientEventId !== "string" || clientEventId.trim() === "" || clientEventId.length > 100) {
    return NextResponse.json(
      { error: "mode・at（端末時刻）・clientEventIdを正しく指定してください。" },
      { status: 400 },
    );
  }

  const db = createSupabaseServiceRoleClient();
  try {
    const access = await loadExtendedCollectionSession(db, user.id, id);
    if (!access.ok) {
      return NextResponse.json({ error: access.error }, { status: access.status });
    }
    if (access.session.status !== "recording") {
      return NextResponse.json(
        { error: "記録終了後の移動手段は、結果画面の「移動手段を修正」から変更してください。" },
        { status: 409 },
      );
    }

    const bounds = sessionTimelineBounds(access.session, nowMs);
    const atMs = Date.parse(atIso);
    if (atMs < bounds.startMs - TIMELINE_BOUNDS_TOLERANCE_MS || atMs > nowMs + TIMELINE_BOUNDS_TOLERANCE_MS) {
      return NextResponse.json({ error: "切替時刻が記録の範囲外です。" }, { status: 400 });
    }

    const segment = await switchTransportMode(db, {
      sessionId: access.session.id,
      mode,
      at: atIso,
      clientEventId,
    });
    return NextResponse.json({ segment }, { status: 201 });
  } catch (cause) {
    if ((cause as { code?: unknown })?.code === STALE_TRANSPORT_SWITCH_ERROR_CODE) {
      return NextResponse.json(
        { error: "現在の区間より前の時刻には切り替えられません。" },
        { status: 409 },
      );
    }
    console.error("Failed to switch transport mode", errorForLog(cause));
    return NextResponse.json({ error: "移動手段の保存に失敗しました。" }, { status: 500 });
  }
}
