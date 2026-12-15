import type { ReactNode } from "react";

import { LegacyLight } from "@/components/shell/LegacyLight.tsx";
import { UI_FLAGS } from "@/lib/ui-flags.ts";

// 刷新前の画面のため、AppShell の中でもライトに固定する。A5（onboarding）の新しい画面はテーマに従う。
export default function LegacyLayout({ children }: { children: ReactNode }) {
  if (UI_FLAGS.onboarding) return children;
  return <LegacyLight>{children}</LegacyLight>;
}
