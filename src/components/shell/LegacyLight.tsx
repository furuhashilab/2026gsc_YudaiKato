import type { ReactNode } from "react";

import { UI_FLAGS } from "@/lib/ui-flags.ts";

/**
 * 刷新前の画面を AppShell の中に置くときの囲み。既存の画面は色を直接書いているため、
 * 端末がダークでもライトに固定する（globals.css の .legacy-light）。
 * UI_FLAGS.shell が false のときは何も付けない（今の画面と同じ DOM にする）。
 */
export function LegacyLight({ children }: { children: ReactNode }) {
  if (!UI_FLAGS.shell) return children;
  return <div className="legacy-light">{children}</div>;
}
