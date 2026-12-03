import type { User } from "@supabase/supabase-js";
import { redirect } from "next/navigation";

import { getListenBrainzAccount, getMusicAccount } from "@/lib/music-accounts";
import { getResearchConsentStatus, isListenBrainzSourceEnabled } from "@/lib/research-consents";
import { createSupabaseServiceRoleClient, getAuthenticatedUser } from "@/lib/supabase/server-client.ts";

/** Server Componentの先頭で呼び、未ログインなら/authへリダイレクトする。 */
export async function requireAuthenticatedUser(): Promise<User> {
  const user = await getAuthenticatedUser();
  if (!user) redirect("/auth");
  return user;
}

/** ログイン済みかつ研究同意済みであることを要求する。未同意なら/consentへリダイレクトする。 */
export async function requireConsentedUser(): Promise<User> {
  const user = await requireAuthenticatedUser();

  const db = createSupabaseServiceRoleClient();
  const consentStatus = await getResearchConsentStatus(db, user.id);
  if (!consentStatus.consented) redirect("/consent");

  return user;
}

/**
 * Journey関連画面向け。ログイン・研究同意・音楽サービス連携の3条件を順に確認する。
 * 認証確認（ネットワーク往復を伴う）は1回のみ行い、互いに依存しない同意確認・
 * 連携確認はPromise.allで並列に問い合わせる。ただしリダイレクトの優先順位
 * （未ログイン→/auth、同意未完了→/consent、連携未登録→/settings/music）は、
 * 判定の順序をそのままにすることで並列化前と変えない。
 *
 * 音楽サービスの連携は、同意v3以降（取得元＝ListenBrainz）ではListenBrainzの登録を必須とする。
 * v3より前の同意が有効な間は、従来どおりLast.fm（またはListenBrainz）の登録があればよい。
 */
export async function requireJourneyReadyUser(): Promise<User> {
  const user = await requireAuthenticatedUser();

  const db = createSupabaseServiceRoleClient();
  const [consentStatus, listenbrainz, lastfm] = await Promise.all([
    getResearchConsentStatus(db, user.id),
    getListenBrainzAccount(db, user.id),
    getMusicAccount(db, user.id, "lastfm"),
  ]);
  if (!consentStatus.consented) redirect("/consent");
  const hasMusicAccount = isListenBrainzSourceEnabled() ? listenbrainz !== null : listenbrainz !== null || lastfm !== null;
  if (!hasMusicAccount) redirect("/settings/music");

  return user;
}
