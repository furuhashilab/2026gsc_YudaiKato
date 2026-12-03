import type { SupabaseClient } from "@supabase/supabase-js";

import type { MusicAccount, MusicAccountProvider } from "./types.ts";

type MusicAccountRow = {
  id: string;
  user_id: string;
  provider: MusicAccountProvider;
  lastfm_username: string | null;
  listenbrainz_username: string | null;
  created_at: string;
};

function mapRow(row: MusicAccountRow): MusicAccount {
  return {
    id: row.id,
    userId: row.user_id,
    provider: row.provider,
    lastfmUsername: row.lastfm_username,
    listenbrainzUsername: row.listenbrainz_username,
    createdAt: row.created_at,
  };
}

/** 指定したproviderの連携情報（既定はLast.fm。既存の呼び出し元との互換のため）。 */
export async function getMusicAccount(
  client: SupabaseClient,
  userId: string,
  provider: MusicAccountProvider = "lastfm",
): Promise<MusicAccount | null> {
  const { data, error } = await client
    .from("music_accounts")
    .select()
    .eq("user_id", userId)
    .eq("provider", provider)
    .maybeSingle();
  if (error) throw error;
  return data ? mapRow(data) : null;
}

export function getListenBrainzAccount(
  client: SupabaseClient,
  userId: string,
): Promise<MusicAccount | null> {
  return getMusicAccount(client, userId, "listenbrainz");
}

/** 未登録なら新規作成し、登録済みならlastfm_usernameを上書きする（既存データ用。新規登録のUIからは使わない）。 */
export async function upsertLastFmUsername(
  client: SupabaseClient,
  userId: string,
  lastfmUsername: string,
): Promise<MusicAccount> {
  const { data, error } = await client
    .from("music_accounts")
    .upsert(
      { user_id: userId, provider: "lastfm", lastfm_username: lastfmUsername },
      { onConflict: "user_id,provider" },
    )
    .select()
    .single();
  if (error) throw error;
  return mapRow(data);
}

/** ListenBrainzのユーザー名を登録・上書きする。Last.fmの行には触れない。 */
export async function upsertListenBrainzUsername(
  client: SupabaseClient,
  userId: string,
  listenbrainzUsername: string,
): Promise<MusicAccount> {
  const { data, error } = await client
    .from("music_accounts")
    .upsert(
      { user_id: userId, provider: "listenbrainz", listenbrainz_username: listenbrainzUsername },
      { onConflict: "user_id,provider" },
    )
    .select()
    .single();
  if (error) throw error;
  return mapRow(data);
}
