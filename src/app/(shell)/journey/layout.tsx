import type { ReactNode } from "react";

import { LegacyLight } from "@/components/shell/LegacyLight.tsx";
import { UI_FLAGS } from "@/lib/ui-flags.ts";

// 刷新前の一覧は AppShell の中でもライトに固定する。刷新後の Library（A2）はトークンで両テーマに対応するので囲まない。
export default function LibraryLayout({ children }: { children: ReactNode }) {
  if (UI_FLAGS.homeLibrary) return children;
  return <LegacyLight>{children}</LegacyLight>;
}
