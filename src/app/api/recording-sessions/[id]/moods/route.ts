import { NextResponse } from "next/server";

import { parseClientTimestamp } from "@/lib/client-time";
import { loadExtendedCollectionSession } from "@/lib/extended-collection";
import { parseMoodInput, setMoodResponse } from "@/lib/mood-responses";
import { createSupabaseServiceRoleClient, getAuthenticatedUser } from "@/lib/supabase/server-client.ts";
import { errorForLog } from "@/lib/error-log";

/** PostgreSQLのforeign_key_violation（他セッションの曲を指定した場合など）。 */
const FOREIGN_KEY_VIOLATION = "23503";

/**
 * 気分の回答を上書き保存する。body: { timing, listeningEventId?, mood | null, note?, answeredAt }
 * mood=nullは回答の取り消し（行を削除し、未回答に戻す）。answeredAtは回答操作時の端末時刻で、
 * 上書きのたびに更新される。
 *  - start: 記録中のみ（記録開始時点の気分のため）
 *  - end / retrospective: 記録終了後のみ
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
  const answeredAt = parseClientTimestamp(
    body && typeof body === "object" ? (body as { answeredAt?: unknown }).answeredAt : undefined,
    Date.now(),
  );
  if (!answeredAt) {
    return NextResponse.json({ error: "answeredAt（端末時刻）を正しく指定してください。" }, { status: 400 });
  }
  const parsed = parseMoodInput(body, answeredAt);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }

  const db = createSupabaseServiceRoleClient();
  try {
    const access = await loadExtendedCollectionSession(db, user.id, id);
    if (!access.ok) {
      return NextResponse.json({ error: access.error }, { status: access.status });
    }
    const recording = access.session.status === "recording";
    if (parsed.input.timing === "start" && !recording) {
      return NextResponse.json({ error: "開始時の気分は記録中にのみ回答できます。" }, { status: 409 });
    }
    if (parsed.input.timing !== "start" && recording) {
      return NextResponse.json({ error: "この気分は記録終了後に回答できます。" }, { status: 409 });
    }

    const moodResponse = await setMoodResponse(db, access.session.id, parsed.input);
    return NextResponse.json({ moodResponse });
  } catch (cause) {
    if ((cause as { code?: unknown })?.code === FOREIGN_KEY_VIOLATION) {
      return NextResponse.json({ error: "この記録の曲ではありません。" }, { status: 400 });
    }
    console.error("Failed to save mood response", errorForLog(cause));
    return NextResponse.json({ error: "気分の保存に失敗しました。" }, { status: 500 });
  }
}
