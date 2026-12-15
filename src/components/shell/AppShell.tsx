import type { ReactNode } from "react";

import { BottomNav } from "./BottomNav.tsx";
import { Sidebar } from "./Sidebar.tsx";
import styles from "./AppShell.module.css";

type Props = {
  children: ReactNode;
  /**
   * 画面ごとの主な操作（例：Home の「Journeyをはじめる」）。
   * スマホではタブバーの上に固定し、PC ではサイドバーの下部に置く（仕様書 §4.1）。
   */
  action?: ReactNode;
};

/**
 * タブのある画面の枠（見た目だけ）。ルートガードもデータ取得もしない。
 * ガードは各ページの先頭で今までどおり呼ぶ（レイアウトはページ移動で再実行されないことがあり、
 * ページごとに必要なガードの段階も違うため）。
 * 記録画面（/journey/record）と保存画面（/journey/[id]/result）はこの枠に入れない（仕様書 §4.3）。
 */
export function AppShell({ children, action }: Props) {
  return (
    <div className={styles.shell}>
      <a className={styles.skipLink} href="#main-content">メインコンテンツへ移動</a>
      <Sidebar action={action} />
      <div id="main-content" className={styles.content} tabIndex={-1}>
        {children}
      </div>
      {action && <div className={styles.mobileAction}>{action}</div>}
      <BottomNav />
    </div>
  );
}
