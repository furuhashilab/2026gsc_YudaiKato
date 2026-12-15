import Link from "next/link";
import type { ButtonHTMLAttributes, ReactNode } from "react";

import styles from "./PrimaryButton.module.css";

type CommonProps = { children: ReactNode; icon?: ReactNode; fullWidth?: boolean };

type LinkProps = CommonProps & { href: string };
type ButtonProps = CommonProps & Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> & { href?: undefined };

/**
 * 主な操作のボタン（仕様書 §3.3）。href を渡すとリンク、渡さないと button。
 * 色はトークンの primary-button（ブランド色の赤は記録中の表示だけに使うため、ここでは使わない）。
 */
export function PrimaryButton(props: LinkProps | ButtonProps) {
  const { children, icon, fullWidth = false } = props;
  const className = `${styles.button}${fullWidth ? ` ${styles.fullWidth}` : ""}`;
  const content = (
    <>
      {icon && <span className={styles.icon} aria-hidden="true">{icon}</span>}
      <span>{children}</span>
    </>
  );
  if (props.href !== undefined) {
    return <Link href={props.href} className={className}>{content}</Link>;
  }
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { children: _children, icon: _icon, fullWidth: _fullWidth, href: _href, type = "button", ...rest } = props;
  return <button type={type} className={className} {...rest}>{content}</button>;
}
