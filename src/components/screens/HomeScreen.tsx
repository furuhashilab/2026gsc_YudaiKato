import Link from "next/link";
import { Play, Settings } from "lucide-react";

import { AppShell } from "@/components/shell/AppShell.tsx";
import { EmptyState } from "@/components/ui/EmptyState.tsx";
import { PrimaryButton } from "@/components/ui/PrimaryButton.tsx";

import styles from "./screens.module.css";

/**
 * Home（ログイン後の /。仕様書 §5.1）。A1 では枠だけ（直近の Journey などの中身は A2 で作る）。
 * 記録開始のボタンは、スマホではタブバーの上、PC ではサイドバーの下部に置く（§4.1）。
 */
export function HomeScreen() {
  return (
    <AppShell action={<PrimaryButton href="/journey/record" icon={<Play size={20} />} fullWidth>Journeyをはじめる</PrimaryButton>}>
      <main className={styles.page}>
        <header className={`${styles.header} ${styles.hideOnWide}`}>
          <p className={styles.logo}>Music Walk Map</p>
          <Link href="/settings" className={styles.iconLink} aria-label="Settings">
            <Settings size={22} aria-hidden="true" />
          </Link>
        </header>
        <h1 className={styles.title}>Home</h1>
        <EmptyState
          title="これまでの Journey"
          description={<>記録した Journey は <Link href="/journey">Library</Link> で見られます。</>}
        />
      </main>
    </AppShell>
  );
}
