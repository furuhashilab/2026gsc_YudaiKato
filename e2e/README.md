# e2e：記録画面の刷新前後の比較（A6）

記録画面（/journey/record）の表示を切り替えても、API に送る内容と DB に保存される行が変わらないことを確かめる。
**開発用 Supabase とローカルのアプリだけに使う**（各スクリプトが check-supabase-target で本番と別であることを確かめ、アクセス先も localhost に限る）。
Vercel のビルドでは実行しない（playwright-core はインストール時にブラウザをダウンロードしない）。

## 準備（初回だけ）

```sh
pnpm exec playwright-core install chromium   # ブラウザはローカルのキャッシュに入る（リポジトリには入らない）
```

## 手順

1. `src/lib/ui-flags.ts` の `recordingScreen` を `false` にして `pnpm build && pnpm start -p 3000`
2. `node --experimental-strip-types e2e/record-flow.mts old http://localhost:3000 /tmp/old.json`
3. サーバーを止め、`recordingScreen` を `true` に戻して `pnpm build && pnpm start -p 3000`
4. `node --experimental-strip-types e2e/record-flow.mts new http://localhost:3000 /tmp/new.json`
5. `node --experimental-strip-types e2e/compare-requests.mts /tmp/old.json /tmp/new.json`（送った内容）
6. `node --experimental-strip-types e2e/compare-db.mts /tmp/old.json /tmp/new.json`（保存された行）

どちらも「結果：違いなし」なら一致。比べ方の詳細は各ファイルの先頭のコメントを参照。

## 注意

- 1 回の記録で、開発用 DB にシードのユーザーの Journey が 1 件増える（約 50 秒の架空の記録）。
- 要求は「送り先の種類（チャネル）」ごとに順番を比べる。開始時の天気は気分・移動手段とは別に非同期で送られるため、
  チャネルをまたぐ順番は同じコードでも実行ごとに入れ替わる（守られるべき順番は別に確かめている）。
- 「何件ずつ送ったか」はタイミングで変わるため、表示だけして比較には含めない（送った位置サンプルそのものは比べる）。
