import { LogIn } from "lucide-react";

import { PrimaryButton } from "@/components/ui/PrimaryButton.tsx";

import styles from "./screens.module.css";

/**
 * Welcome（ログイン前の /。仕様書 §6）。A1 では枠だけ（中身は A5 で作る）。
 * タブは出さない。
 */
export function WelcomeScreen() {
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
