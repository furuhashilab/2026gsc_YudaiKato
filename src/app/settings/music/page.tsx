import { getListenBrainzAccount, getMusicAccount } from "@/lib/music-accounts";
import { requireConsentedUser } from "@/lib/route-guards";
import { createSupabaseServiceRoleClient } from "@/lib/supabase/server-client.ts";

import { MusicAccountForm } from "./music-account-form.tsx";

export default async function MusicSettingsPage() {
  const user = await requireConsentedUser();

  const db = createSupabaseServiceRoleClient();
  const [listenbrainz, lastfm] = await Promise.all([
    getListenBrainzAccount(db, user.id),
    getMusicAccount(db, user.id, "lastfm"),
  ]);

  return (
    <main className="music-settings-page">
      <h1>音楽サービスの連携（ListenBrainz）</h1>
      <p className="notice">
        記録したGPSログと音楽の再生履歴を結合するため、ご自身のListenBrainzのユーザー名を登録してください。
        再生履歴は、SpotifyをListenBrainzに連携して記録します（Spotifyの連携はListenBrainzの設定画面から行います）。
      </p>
      <ul>
        <li>
          ユーザー名は、ListenBrainzにログインした状態でプロフィールページを開いたときのURL
          （<code>https://listenbrainz.org/user/あなたのユーザー名/</code>）で確認できます。
        </li>
        <li>ListenBrainzの再生履歴は、ListenBrainz上で誰でも閲覧できる状態で公開されます。</li>
        <li>ListenBrainzへの反映には再生から1〜2時間ほどかかります。</li>
      </ul>

      <MusicAccountForm initialUsername={listenbrainz?.listenbrainzUsername ?? ""} />

      {lastfm?.lastfmUsername && (
        <p className="summary">
          以前登録したLast.fmのユーザー名（{lastfm.lastfmUsername}）は、これまでの記録の来歴として保存しています。
          Last.fmからの新しい取り込みは2026年12月で終了しました。
        </p>
      )}
    </main>
  );
}
