import type { Metadata } from "next";
import { Geist, Archivo } from "next/font/google";
import "./globals.css";

export const metadata: Metadata = {
  title: "Music Walk Map",
  description: "移動と音楽聴取の関係を記録・可視化する研究用アプリ",
};

// 英数字のフォント（仕様書 §3.3）。next/font がビルド時に取得して自サーバーから配信するため、
// 参加者のブラウザから外部のフォント CDN へはリクエストしない。
// variable だけを <html> に付け、フォントの適用は新しい画面（--font-sans を使う部品）に限る。既存の画面のフォントは変えない。
const geist = Geist({ subsets: ["latin"], variable: "--font-geist-sans", display: "swap" });
// 数字用のフォント。幅（wdth）を細くし、桁の幅をそろえた数字（tabular-nums）で、大きく太く使う。Geist と同じく自サーバーから配信する。
const archivo = Archivo({ subsets: ["latin"], variable: "--font-archivo", axes: ["wdth"], display: "swap" });

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="ja" className={`${geist.variable} ${archivo.variable}`}>
      <body>{children}</body>
    </html>
  );
}
