import { NextResponse } from "next/server";

import { ListenBrainzError, listenBrainzUserExists } from "@/lib/listenbrainz";
import { getListenBrainzAccount, getMusicAccount, upsertListenBrainzUsername } from "@/lib/music-accounts";
import { createSupabaseServiceRoleClient, getAuthenticatedUser } from "@/lib/supabase/server-client.ts";
import { errorForLog } from "@/lib/error-log";

/** ユーザー名の長さの上限（入力ミスや不正な値を弾くための緩い上限）。 */
const MAX_USERNAME_LENGTH = 64;

export async function GET() {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: "認証が必要です。" }, { status: 401 });
  }

  const db = createSupabaseServiceRoleClient();
  try {
    const [listenbrainz, lastfm] = await Promise.all([
      getListenBrainzAccount(db, user.id),
      getMusicAccount(db, user.id, "lastfm"),
    ]);
    return NextResponse.json({ listenbrainz, lastfm });
  } catch (cause) {
    console.error("Failed to get music accounts", errorForLog(cause));
    return NextResponse.json({ error: "音楽サービスの連携情報の取得に失敗しました。" }, { status: 500 });
  }
}

/**
 * ListenBrainzのユーザー名を登録する。保存前に公開APIでユーザーが存在するか確認する。
 * Last.fmの登録（既存データの来歴）は変更しない。
 */
export async function PUT(request: Request) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: "認証が必要です。" }, { status: 401 });
  }

  const body = await request.json().catch(() => null) as { listenbrainzUsername?: unknown } | null;
  const username = typeof body?.listenbrainzUsername === "string" ? body.listenbrainzUsername.trim() : "";
  if (!username || username.length > MAX_USERNAME_LENGTH || /[\s/?#]/.test(username)) {
    return NextResponse.json({ error: "ListenBrainzのユーザー名を正しく入力してください。" }, { status: 400 });
  }

  try {
    if (!(await listenBrainzUserExists(username))) {
      return NextResponse.json(
        { error: "ListenBrainzにこのユーザー名が見つかりません。プロフィールページのURLで確認してください。" },
        { status: 404 },
      );
    }
  } catch (cause) {
    console.error("ListenBrainz user check failed", errorForLog(cause));
    const message = cause instanceof ListenBrainzError && cause.code === "rate_limited"
      ? "ListenBrainzが混み合っています。しばらくしてから保存してください。"
      : "ListenBrainzに接続できませんでした。しばらくしてから保存してください。";
    return NextResponse.json({ error: message }, { status: 502 });
  }

  const db = createSupabaseServiceRoleClient();
  try {
    const musicAccount = await upsertListenBrainzUsername(db, user.id, username);
    return NextResponse.json({ musicAccount });
  } catch (cause) {
    console.error("Failed to save music account", errorForLog(cause));
    return NextResponse.json({ error: "ListenBrainzアカウントの保存に失敗しました。" }, { status: 500 });
  }
}
