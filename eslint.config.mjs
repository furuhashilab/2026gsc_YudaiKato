import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTypeScript from "eslint-config-next/typescript";

export default defineConfig([
  ...nextVitals,
  ...nextTypeScript,
  globalIgnores([".next/**", "out/**", "next-env.d.ts", "public/**"]),
  {
    // A3 で /journey/[id]（Detail）を追加したため、この規則が /journey/record を動的ルートの一つと誤認する
    // （実際のルーティングでは静的な /journey/record が優先される）。刷新前の画面の行は変えないため、
    // 該当する刷新前の2ファイルだけ外す。
    files: ["src/app/journey/[[]id]/result/journey-result-view.tsx", "src/app/(shell)/settings/music/music-account-form.tsx"],
    rules: { "@next/next/no-html-link-for-pages": "off" },
  },
]);
