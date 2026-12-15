import type { ReactNode } from "react";
import { CircleAlert } from "lucide-react";

import styles from "./states.module.css";

type Props = { title: string; description?: ReactNode; action?: ReactNode };

/** 読み込み・処理の失敗の表示（仕様書 §3.3）。色だけでなくアイコンと見出しでも伝える。 */
export function ErrorState({ title, description, action }: Props) {
  return (
    <section className={`${styles.state} ${styles.error}`} role="alert">
      <span className={styles.icon} aria-hidden="true"><CircleAlert size={28} strokeWidth={1.75} /></span>
      <h2 className={styles.title}>{title}</h2>
      {description && <p className={styles.description}>{description}</p>}
      {action}
    </section>
  );
}
