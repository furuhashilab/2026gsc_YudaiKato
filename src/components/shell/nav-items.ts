import { House, Library, Settings, type LucideIcon } from "lucide-react";

export type NavItem = {
  href: string;
  label: string;
  icon: LucideIcon;
  /** このタブを選択中として扱うパス（前方一致。"/" だけは完全一致）。 */
  matches: (pathname: string) => boolean;
};

/**
 * タブ（仕様書 §4.1）。収集前は Home・Library・Settings の3つ。
 * Map は【収集後】に追加する（ここには入れない）。
 */
export const NAV_ITEMS: readonly NavItem[] = [
  { href: "/", label: "Home", icon: House, matches: (pathname) => pathname === "/" },
  {
    href: "/journey",
    label: "Library",
    icon: Library,
    matches: (pathname) => pathname === "/journey",
  },
  {
    href: "/settings",
    label: "Settings",
    icon: Settings,
    matches: (pathname) => pathname === "/settings" || pathname.startsWith("/settings/"),
  },
];
