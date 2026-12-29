import type { ReactNode } from "react";
import { notFound } from "next/navigation";

/**
 * 開発用ページ（/dev と /dev/*）は、本番（Vercel の Production。VERCEL_ENV=production）では 404 にする。
 * プレビューとローカルでは今までどおり表示する。ナビには出さない（仕様書 §4.2）。
 * VERCEL_ENV はビルド時にも設定されるため、静的に生成するページ（/dev/location-test など）も本番のビルドでは 404 になる。
 */
export default function DevLayout({ children }: { children: ReactNode }) {
  if (process.env.VERCEL_ENV === "production") notFound();
  return children;
}
