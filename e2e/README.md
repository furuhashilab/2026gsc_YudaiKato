# e2e：記録・保存・振り返りの画面の刷新前後の比較（A6・A3）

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

## Saved・Detail（A3）

保存後の処理（セッション終了の確認 → 取り込み → 結合）、終了時の気分・天気（Saved）、曲ごとの気分（Detail）を比べる。

1. `savedScreen`・`detailScreen` を `false` にして build・start
2. `node --experimental-strip-types e2e/fixture-saved.mts /tmp/fx-old.json`（比較用の Journey を開発用 DB に 1 件作る。毎回新しく作る）
3. `node --experimental-strip-types e2e/saved-flow.mts old http://localhost:3000 /tmp/fx-old.json /tmp/saved-old.json`
4. フラグを `true` に戻して build・start し、2・3 を `new`（/tmp/fx-new.json、/tmp/saved-new.json）で行う
5. `compare-requests.mts` と `compare-db.mts` に `/tmp/saved-old.json /tmp/saved-new.json` を渡す

- fixture は **v2 の同意を付けた**セッションを作る。v2 の記録では取り込みが「対象外」として飛ばされるので、
  架空の ListenBrainz ユーザー名でも結合（join_runs・join_results）まで通せる。そのかわり「曲を再取得」のボタンは
  刷新前後とも出ない（出たかどうかを比べる）。v3 の記録での再取得は、実際のユーザー名で確かめる。
- new では、Detail を開いただけの要求が GET だけであること（保存後の処理を走らせないこと）も確かめる。
- 刷新前の結果画面には、終了時の天気の再要求の応答を待つ数秒の間に選んだ気分が、画面の上でだけ未回答に戻る
  競合がある（保存はされる）。比較が安定するよう、再要求が終わってから操作している。

## オンボーディング（A5）

`onboarding` を `false` → `true` で build・start し、それぞれ
`node --experimental-strip-types e2e/onboarding-flow.mts <old|new> http://localhost:3000 /tmp/onb-<old|new>.json` を実行して、
`compare-requests.mts` で比べる。実行ごとに架空のユーザー（e2e-onb-…@example.com）が開発用 DB に 1 人増える。
ListenBrainz のユーザー名は架空なので、登録は「見つからない」（404）になる（両方で同じであること）。
