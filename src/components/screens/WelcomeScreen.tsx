import Link from "next/link";
import { LogIn, UserPlus } from "lucide-react";

import { PrimaryButton } from "@/components/ui/PrimaryButton.tsx";
import { UI_FLAGS } from "@/lib/ui-flags.ts";

import onboarding from "@/components/onboarding/onboarding.module.css";
import styles from "./screens.module.css";

/**
 * Welcome（ログイン前の /。仕様書 §6）。タブは出さない。
 * UI_FLAGS.onboarding が false なら、A1 の枠（ログイン・新規登録の導線だけ）に戻る。
 */
export function WelcomeScreen() {
  if (!UI_FLAGS.onboarding) {
    return (
      <div className={styles.welcome}>
        <main className={styles.page}>
          <h1 className={styles.welcomeTitle}>Music Walk Map</h1>
          <p className={styles.lead}>歩いた道と、そのとき聴いていた音楽を記録します。</p>
          <div>
            <PrimaryButton href="/auth" icon={<LogIn size={20} />}>ログイン・新規登録</PrimaryButton>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className={onboarding.screen}>
      <main className={onboarding.page}>
        <section className={onboarding.hero}>
          <h1 className={styles.welcomeTitle}>Music Walk Map</h1>
          <p className={onboarding.lead}>
            歩いた道と、そのとき聴いていた音楽を、地図の上で振り返るための記録アプリです。
            卒業研究「Music Walk Map」の調査に使います。
          </p>
          <WelcomeIllustration />
        </section>

        <ol className={`${onboarding.card} ${onboarding.steps}`} aria-label="はじめるまでの流れ">
          <li className={onboarding.step}>
            <div className={onboarding.stepBody}>
              <p className={onboarding.stepTitle}>アカウントを作る</p>
              <p className={onboarding.stepText}>メールアドレスとパスワードで登録します。</p>
            </div>
          </li>
          <li className={onboarding.step}>
            <div className={onboarding.stepBody}>
              <p className={onboarding.stepTitle}>研究参加の説明を読んで同意する</p>
              <p className={onboarding.stepText}>集めるデータや扱い方を確認してから、同意するかどうかを決めてください。</p>
            </div>
          </li>
          <li className={onboarding.step}>
            <div className={onboarding.stepBody}>
              <p className={onboarding.stepTitle}>Spotify と ListenBrainz を連携する</p>
              <p className={onboarding.stepText}>聴いた曲は、Spotify の再生履歴を ListenBrainz 経由で取り込みます。</p>
            </div>
          </li>
        </ol>

        <div className={onboarding.actions}>
          <PrimaryButton href="/auth?mode=sign-up" icon={<UserPlus size={20} />}>はじめる（新規登録）</PrimaryButton>
          <Link href="/auth" className={onboarding.secondary}><LogIn size={18} aria-hidden="true" />ログイン</Link>
        </div>
      </main>
    </div>
  );
}

/** 地図と音楽のイメージ（イラスト。実際の記録や経路ではない）。 */
function WelcomeIllustration() {
  return (
    <figure style={{ margin: 0 }}>
      <svg className={onboarding.illustration} viewBox="0 0 320 160" role="img" aria-label="経路と音符のイラスト">
        <g fill="none" stroke="currentColor" strokeOpacity="0.25" strokeWidth="1">
          <path d="M0 40 H320 M0 100 H320 M60 0 V160 M170 0 V160 M260 0 V160" />
        </g>
        <path
          className={onboarding.illustrationRoute}
          d="M24 132 C70 120, 80 70, 130 76 S200 128, 236 90 S280 40, 300 28"
          fill="none"
          strokeWidth="5"
          strokeLinecap="round"
        />
        <circle cx="24" cy="132" r="6" className={onboarding.illustrationNote} />
        <circle cx="300" cy="28" r="6" className={onboarding.illustrationNote} />
        <g className={onboarding.illustrationNote}>
          <path d="M120 40 v-22 l16 -4 v22" fill="none" stroke="currentColor" strokeWidth="2.5" />
          <ellipse cx="116" cy="41" rx="5" ry="4" />
          <ellipse cx="132" cy="37" rx="5" ry="4" />
          <path d="M214 64 v-20" fill="none" stroke="currentColor" strokeWidth="2.5" />
          <ellipse cx="210" cy="65" rx="5" ry="4" />
        </g>
      </svg>
      <figcaption className={onboarding.illustrationCaption}>イラスト（実際の記録ではありません）</figcaption>
    </figure>
  );
}
