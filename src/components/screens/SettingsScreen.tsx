import Link from "next/link";
import { ChevronRight, FileText, Mail, Map as MapIcon, Music } from "lucide-react";

import { SignOutButton } from "./SignOutButton.tsx";
import styles from "./screens.module.css";

/** 研究担当者の連絡先（同意文 /consent に書いてあるものと同じ）。 */
const CONTACT_EMAIL = "aa123052@gs.gsc.aoyama.ac.jp";

function formatJst(value: string) {
  // Server Component で描画するため、実行環境のタイムゾーンに依存させず JST で表示する。
  return new Date(value).toLocaleString("ja-JP", { timeZone: "Asia/Tokyo", dateStyle: "medium", timeStyle: "short" });
}

type Props = {
  /** 最新の同意（このページはガードにより同意済みのときだけ表示される）。 */
  consent: { version: string; grantedAt: string } | null;
  listenBrainzUsername: string | null;
};

/**
 * Settings の枠（A1）。音楽連携への導線・同意の状態・連絡先・ログアウト・帰属表示だけ。
 * 撤回 UI とテーマ切替は【収集後】（仕様書 §5.8）。
 */
export function SettingsScreen({ consent, listenBrainzUsername }: Props) {
  return (
    <main className={styles.page}>
      <h1 className={styles.title}>Settings</h1>

      <div className={styles.sections}>
        <section className={styles.section} aria-labelledby="settings-music">
          <h2 id="settings-music" className={styles.sectionTitle}><Music size={18} aria-hidden="true" />音楽サービスの連携</h2>
          <p className={styles.sectionBody}>
            ListenBrainz：{listenBrainzUsername ? <>登録済み（{listenBrainzUsername}）</> : "未登録"}
          </p>
          <Link href="/settings/music" className={styles.rowLink}>
            連携の設定を開く
            <ChevronRight size={18} aria-hidden="true" />
          </Link>
        </section>

        <section className={styles.section} aria-labelledby="settings-consent">
          <h2 id="settings-consent" className={styles.sectionTitle}><FileText size={18} aria-hidden="true" />研究参加の同意</h2>
          {consent ? (
            <dl className={styles.definition}>
              <dt>同意した同意文</dt>
              <dd>{consent.version}</dd>
              <dt>同意した日時</dt>
              <dd>{formatJst(consent.grantedAt)}</dd>
            </dl>
          ) : (
            <p className={styles.sectionBody}>同意の記録がありません。</p>
          )}
        </section>

        <section className={styles.section} aria-labelledby="settings-contact">
          <h2 id="settings-contact" className={styles.sectionTitle}><Mail size={18} aria-hidden="true" />連絡先</h2>
          <p className={styles.sectionBody}>
            研究についてのお問い合わせ、同意の撤回、データの削除の希望は、研究担当者までご連絡ください。
          </p>
          <p className={styles.sectionBody}>
            <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>
          </p>
        </section>

        <section className={styles.section} aria-labelledby="settings-account">
          <h2 id="settings-account" className={styles.sectionTitle}>アカウント</h2>
          <SignOutButton />
        </section>

        <section className={styles.section} aria-labelledby="settings-attribution">
          <h2 id="settings-attribution" className={styles.sectionTitle}><MapIcon size={18} aria-hidden="true" />帰属表示</h2>
          <ul className={styles.attributionList}>
            <li>
              地図：
              <a href="https://openfreemap.org/" target="_blank" rel="noopener noreferrer">OpenFreeMap</a>{" "}
              © <a href="https://openmaptiles.org/" target="_blank" rel="noopener noreferrer">OpenMapTiles</a>{" "}
              Data from <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a>
            </li>
            <li>
              天気：Weather data provided by{" "}
              <a href="https://openweathermap.org/" target="_blank" rel="noopener noreferrer">OpenWeather</a>
              {" "}(https://openweathermap.org/)
              {/* 公式ロゴを加工せず自サーバーから配信する。テーマに合わせて明るい背景用・暗い背景用を切り替える（仕様書 §3.3）。 */}
              <picture>
                <source srcSet="/openweather-logo-negative.png" media="(prefers-color-scheme: dark)" />
                <img className={styles.weatherLogo} src="/openweather-logo.png" alt="OpenWeather" width={600} height={340} />
              </picture>
            </li>
            <li>
              再生履歴：
              <a href="https://listenbrainz.org/" target="_blank" rel="noopener noreferrer">ListenBrainz</a>（MetaBrainz Foundation）
            </li>
          </ul>
        </section>
      </div>
    </main>
  );
}
