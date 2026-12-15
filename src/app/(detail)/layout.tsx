import type { ReactNode } from "react";

import { AppShell } from "@/components/shell/AppShell.tsx";
import { UI_FLAGS } from "@/lib/ui-flags.ts";

/**
 * Journey Detail（/journey/[id]）のグループ。(shell) と同じくタブを出す。
 * (shell)/journey の loading.tsx の外に置くのは、detailScreen を false にしたときの notFound() を、
 * 刷新前と同じ 404 の状態コードで返すため（loading の内側では、画面を送り始めたあとになり 200 で返る）。
 */
export default function DetailLayout({ children }: { children: ReactNode }) {
  if (!UI_FLAGS.shell) return children;
  return <AppShell>{children}</AppShell>;
}
