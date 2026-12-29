import { NavLinks } from "./NavLinks.tsx";
import styles from "./AppShell.module.css";

/** スマホのタブバー（仕様書 §4.1・§7）。幅が広い画面では CSS で隠し、Sidebar を出す。 */
export function BottomNav() {
  return (
    <nav className={styles.bottomNav} aria-label="メイン">
      <NavLinks listClassName={styles.bottomNavList} linkClassName={styles.bottomNavLink} labelClassName={styles.bottomNavLabel} />
    </nav>
  );
}
