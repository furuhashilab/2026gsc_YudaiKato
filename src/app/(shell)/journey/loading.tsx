import { LoadingState } from "@/components/ui/LoadingState.tsx";
import styles from "@/components/screens/screens.module.css";
import { UI_FLAGS } from "@/lib/ui-flags.ts";

export default function Loading() {
  if (UI_FLAGS.homeLibrary) {
    return (
      <main className={styles.page}>
        <h1 className={styles.title}>Library</h1>
        <LoadingState />
      </main>
    );
  }
  return (
    <main className="journey-list">
      <h1>Journey一覧</h1>
      <p className="summary">読み込み中…</p>
    </main>
  );
}
