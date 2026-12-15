import type { ReactNode } from "react";

import { LegacyLight } from "@/components/shell/LegacyLight.tsx";

// 刷新前の画面のため、AppShell の中でもライトに固定する（刷新するときにこのファイルを外す）。
export default function LegacyLayout({ children }: { children: ReactNode }) {
  return <LegacyLight>{children}</LegacyLight>;
}
