import type { ReactNode } from "react";
import { Inbox } from "lucide-react";

import styles from "./states.module.css";

type Props = { title: string; description?: ReactNode; icon?: ReactNode; action?: ReactNode };

/** データがまだ無いときの表示（仕様書 §3.3）。 */
export function EmptyState({ title, description, icon, action }: Props) {
  return (
    <section className={styles.state}>
      <span className={styles.icon} aria-hidden="true">{icon ?? <Inbox size={28} strokeWidth={1.5} />}</span>
      <h2 className={styles.title}>{title}</h2>
      {description && <p className={styles.description}>{description}</p>}
      {action}
    </section>
  );
}
