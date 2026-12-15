import { LoaderCircle } from "lucide-react";

import styles from "./states.module.css";

/** 読み込み中の表示（仕様書 §3.3）。動きを減らす設定のときは回転しない。 */
export function LoadingState({ label = "読み込み中…" }: { label?: string }) {
  return (
    <section className={styles.state} role="status" aria-live="polite">
      <span className={`${styles.icon} ${styles.spinner}`} aria-hidden="true"><LoaderCircle size={28} strokeWidth={1.75} /></span>
      <p className={styles.description}>{label}</p>
    </section>
  );
}
