import type { ReactNode } from "react";

import { AppShell } from "@/components/shell/AppShell.tsx";
import { UI_FLAGS } from "@/lib/ui-flags.ts";

/**
 * タブのある画面のグループ（URL には出ない）。中に置くのは /journey（Library）・/settings・/settings/music。
 * 見た目の枠だけで、ガードやデータ取得はしない（各ページの先頭で今までどおり行う）。
 * UI_FLAGS.shell が false なら枠を付けず、今の画面をそのまま出す。
 */
export default function ShellLayout({ children }: { children: ReactNode }) {
  if (!UI_FLAGS.shell) return children;
  return <AppShell>{children}</AppShell>;
}
