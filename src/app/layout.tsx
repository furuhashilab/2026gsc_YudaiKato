import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Music Walk Map",
  description: "移動と音楽聴取の関係を記録・可視化する研究用アプリ",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="ja">
      <body>{children}</body>
    </html>
  );
}
