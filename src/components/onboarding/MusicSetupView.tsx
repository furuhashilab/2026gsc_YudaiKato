import type { ReactNode } from "react";
import Link from "next/link";
import { ExternalLink, House } from "lucide-react";

import styles from "./onboarding.module.css";

type Props = {
  /** 登録済みの ListenBrainz のユーザー名（未登録なら null）。 */
  registeredUsername: string | null;
  /** 刷新前の MusicAccountForm（PUT /api/music-accounts）。処理は変えない。 */
  form: ReactNode;
  /** 以前登録した Last.fm のユーザー名（来歴の表示。刷新前と同じ文面）。 */
  lastfmUsername: string | null;
};

/**
 * Connect your music（仕様書 §6・§6.1、A5）。ListenBrainz のアカウントの準備 → Spotify の連携 →
 * Music Walk Map への登録を、段階に分けて案内する。登録の処理は刷新前の MusicAccountForm をそのまま使う。
 * Spotify（ListenBrainz 経由）だけを案内し、ほかのサービスは出さない（§6.1）。
 */
export function MusicSetupView({ registeredUsername, form, lastfmUsername }: Props) {
  return (
    <main className={styles.page}>
      <h1 className={styles.title}>音楽サービスの連携</h1>
      <p className={styles.lead}>
        記録した位置と、そのとき聴いていた曲を結びつけるため、Spotify の再生履歴を ListenBrainz 経由で取り込みます。
        次の 3 つの手順で設定してください。
      </p>

      <ol className={`${styles.card} ${styles.steps}`}>
        <li className={styles.step}>
          <div className={styles.stepBody}>
            <p className={styles.stepTitle}>ListenBrainz のアカウントを用意する</p>
            <p className={styles.stepText}>
              <a className={styles.textLink} href="https://listenbrainz.org/" target="_blank" rel="noopener noreferrer">
                ListenBrainz <ExternalLink size={14} aria-hidden="true" />
              </a>
              {" "}を開き、ログイン（MusicBrainz のアカウントで登録・ログイン）します。
            </p>
          </div>
        </li>
        <li className={styles.step}>
          <div className={styles.stepBody}>
            <p className={styles.stepTitle}>ListenBrainz で Spotify を連携する</p>
            <p className={styles.stepText}>
              ListenBrainz の設定の
              {" "}
              <a className={styles.textLink} href="https://listenbrainz.org/settings/music-services/details/" target="_blank" rel="noopener noreferrer">
                音楽サービス（Music Services） <ExternalLink size={14} aria-hidden="true" />
              </a>
              {" "}で Spotify を接続し、再生履歴を記録する設定を有効にします。
            </p>
          </div>
        </li>
        <li className={styles.step}>
          <div className={styles.stepBody}>
            <p className={styles.stepTitle}>ListenBrainz のユーザー名をここに登録する</p>
            <p className={styles.stepText}>
              ユーザー名は、ListenBrainz にログインした状態でプロフィールページを開いたときの URL
              （https://listenbrainz.org/user/あなたのユーザー名/）で確認できます。
            </p>
            {registeredUsername && <p className={styles.stepText}>登録済み：{registeredUsername}</p>}
          </div>
        </li>
      </ol>

      <section className={`${styles.card} ${styles.legacyForm}`} aria-label="ユーザー名の登録">
        {form}
      </section>

      <ul className={styles.note}>
        <li>ListenBrainzの再生履歴は、ListenBrainz上で誰でも閲覧できる状態で公開されます。</li>
        <li>ListenBrainzへの反映には再生から1〜2時間ほどかかります。</li>
      </ul>

      {lastfmUsername && (
        <p className={styles.note}>
          以前登録したLast.fmのユーザー名（{lastfmUsername}）は、これまでの記録の来歴として保存しています。
          Last.fmからの新しい取り込みは2026年12月で終了しました。
        </p>
      )}

      <div className={styles.actions}>
        <Link href="/" className={styles.secondary}><House size={18} aria-hidden="true" />Home へ進む</Link>
      </div>
      <p className={styles.lead}>登録が済んでいないと、Home へ進んでもこの画面に戻ります。</p>
    </main>
  );
}
