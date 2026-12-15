import type { ReactNode } from "react";

import { NavLinks } from "./NavLinks.tsx";
import styles from "./AppShell.module.css";

/** PC の左サイドバー（仕様書 §4.1・§7）。下部に画面ごとの操作（例：Home の開始ボタン）を置ける。 */
export function Sidebar({ action }: { action?: ReactNode }) {
  return (
    <nav className={styles.sidebar} aria-label="メイン">
      <p className={styles.logo}>Music Walk Map</p>
      <NavLinks listClassName={styles.sidebarList} linkClassName={styles.sidebarLink} labelClassName={styles.sidebarLabel} />
      {action && <div className={styles.sidebarAction}>{action}</div>}
    </nav>
  );
}
