"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { NAV_ITEMS } from "./nav-items.ts";

type Props = {
  listClassName: string;
  linkClassName: string;
  labelClassName: string;
};

/** BottomNav と Sidebar で共通のタブのリンク。選択中のタブには aria-current="page" を付ける。 */
export function NavLinks({ listClassName, linkClassName, labelClassName }: Props) {
  const pathname = usePathname() ?? "/";
  return (
    <ul className={listClassName}>
      {NAV_ITEMS.map(({ href, label, icon: Icon, matches }) => {
        const current = matches(pathname);
        return (
          <li key={href}>
            <Link href={href} className={linkClassName} aria-current={current ? "page" : undefined}>
              <Icon aria-hidden="true" size={22} strokeWidth={current ? 2.25 : 1.75} />
              <span className={labelClassName}>{label}</span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
