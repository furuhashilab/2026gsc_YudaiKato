# 本番の Supabase API キーを新しい形式に切り替える手順

- 作成日：2026年12月15日
- 実行のタイミング：本番でのパイロット記録の直前（収集開始 12/26 より前）。
- 実行する人：本人。本番の環境変数の変更と再デプロイは本人が行う。Claude Code は実行しない。
- このファイルには秘密情報（キーの値、プロジェクトの ref、接続文字列）を書かない。

## 何を変えるか

| 環境変数（Vercel の Production） | 今 | 切り替え後 |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | 従来の anon キー（JWT、`eyJ` で始まる） | publishable キー（`sb_publishable_` で始まる） |
| `SUPABASE_SERVICE_ROLE_KEY` | 従来の service_role キー（JWT） | secret キー（`sb_secret_` で始まる） |

- 変数の名前は変えない。コードも変えない。
- それぞれのキーを使っている場所は次のとおり。
  - `NEXT_PUBLIC_SUPABASE_ANON_KEY`：ブラウザのクライアント（`src/lib/supabase/browser-client.ts`）、ログイン状態の確認（`src/lib/supabase/server-client.ts`）、`src/proxy.ts`
  - `SUPABASE_SERVICE_ROLE_KEY`：サーバー側の DB 読み書き（`createSupabaseServiceRoleClient`）
- 開発用プロジェクトでは、2026-12-15 に同じバージョン（supabase-js 2.117.2、@supabase/ssr 0.12.7。main と同じ）で、次を確認済み。
  - publishable キー：ログインしていないときは RLS で拒否され（401）、ログインすると自分の行だけ読める。
  - secret キー：RLS を通さずに読める。Auth の管理 API も使える。
  - ログイン・同意・記録・取込・結合が動く。
- コードの中に、キーを JWT として読み解く処理はない。キーは `createClient` に渡すだけ。

## 変えないもの

- **JWT の署名鍵（Settings → JWT Keys）には触れない。** 署名鍵を変えると、ログイン中の参加者のセッションが切れる。API キーの切り替えだけなら、セッションは切れない。
- **従来のキー（Legacy API keys）は無効にしない。** 切り替えに問題があったときの戻し先にするため。無効にするかどうかは収集期間が終わってから決める。
- Vercel の **Preview** と **Development** の環境変数には触れない。Preview は開発用プロジェクト専用の変数で、すでに新しいキーになっている。
- DB・migration・コード。

## 手順

### 0. 準備

- [ ] パイロット記録の直前で、本番で記録中の人がいないことを確かめる（参加者の募集前なので、本人だけのはず）。
- [ ] 本番の Supabase で Settings → API Keys を開き、Legacy API keys のタブに従来の anon / service_role キーがあることを確かめる。手順5で戻すときに、ここから値をコピーする。

### 1. Supabase の本番プロジェクトで、新しいキーを作る

1. Supabase のダッシュボードで**本番のプロジェクト**を開く。開発用プロジェクトと取り違えないよう、プロジェクト名を確かめる。
2. Settings → API Keys → 「API Keys」のタブを開く。
3. publishable キーがなければ作る（「Create new API keys」）。
4. secret キーを作る。名前は例えば `vercel-production`。secret キーは作ったときにしか全体を表示できないので、そのまま手順2で使う。
5. 従来のキーは残る。Legacy API keys のタブで、有効のままであることを確かめる。

### 2. Vercel の Production 環境変数を変える

1. Vercel のプロジェクトで Settings → Environment Variables を開く。
2. 対象の行が **Production だけ**になっていることを確かめてから編集する。Preview と共有している行は編集しない。今は、従来の値は Production だけの行になっている。
3. `NEXT_PUBLIC_SUPABASE_ANON_KEY` を publishable キーにする。
4. `SUPABASE_SERVICE_ROLE_KEY` を secret キーにする。
5. ほかの変数（`NEXT_PUBLIC_SUPABASE_URL`、`RESEARCH_CONSENT_VERSION` など）は変えない。

### 3. main を再デプロイする（コードは変えない）

- `NEXT_PUBLIC_` の付いた値は、ビルドのときに JS に埋め込まれる。そのため、変数を変えただけでは反映されない。
1. Vercel の Deployments で、今の Production（main の最新のコミット）の「Redeploy」を選ぶ。
2. 「Use existing Build Cache」は**外す**。キャッシュが使われると、古いキーが埋め込まれた JS が残るおそれがある。
3. Production のデプロイが Ready になった時刻を控える（手順6の記録に使う）。

### 4. 切り替え後の確認

**4-1. 画面で確かめる（本人のアカウント）**

- [ ] `/auth` でログインできる。ログイン中だった場合は、ページを再読み込みしてもログインしたままである。
- [ ] `/journey`（記録一覧）が表示され、これまでの記録が並ぶ。サーバーが secret キーで DB を読めていることの確認になる。
- [ ] `/settings/music` で、登録済みの ListenBrainz のユーザー名が表示される。
- [ ] 記録画面（`/journey/record`）を開ける。記録はパイロット記録の本番で確かめる。

**4-2. JS に secret キーが含まれていないことを確かめる**

ターミナルで実行する。出力は件数だけで、キーの値は表示しない。

```sh
BASE=https://2026gsc-yudai-kato.vercel.app
OUT=$(mktemp)
for page in /auth /journey/record; do
  curl -s "$BASE$page" | grep -oE '/_next/static/[^"]+\.js' ; done | sort -u |
  while read -r chunk; do curl -s "$BASE$chunk"; done > "$OUT"
echo "secret キー（0 であること）：      $(grep -cE 'sb_secret_[A-Za-z0-9_-]{16,}' "$OUT")"
echo "publishable キー（1 以上であること）：$(grep -cE 'sb_publishable_[A-Za-z0-9_-]{16,}' "$OUT")"
echo "従来の JWT キー（0 であること）：    $(grep -cE 'eyJhbGciOi[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}' "$OUT")"
rm -f "$OUT"
```

- supabase-js の中には、キーの種類を判定するための `"sb_secret_"` という文字列そのものが含まれている。そのため、`sb_secret_` だけで検索すると1件見つかる。上のコマンドは、後ろに16文字以上続くもの（実際のキー）だけを数えている。
- 判定：secret キーが 0、publishable キーが 1 以上、従来の JWT キーが 0 なら OK。

**4-3. サーバーのエラーを確かめる**

- [ ] Vercel の Logs（Production）で、4-1 の操作の時間帯に `Invalid API key`、`401`、`500` が出ていないこと。

### 5. 問題があったときに元のキーへ戻す

次のどれかに当たったら戻す。

- ログインできない
- 記録一覧が出ない、またはエラーになる
- 4-2 で secret キーが 1 件以上見つかった
- ログに `Invalid API key` が出る

**戻し方**

1. Supabase の本番プロジェクトで Settings → API Keys → Legacy API keys を開き、従来の anon / service_role キーの値をコピーする（従来のキーは無効にしていないので、そのまま使える）。
2. Vercel の Production 環境変数を従来の値に戻す。対象は `NEXT_PUBLIC_SUPABASE_ANON_KEY` と `SUPABASE_SERVICE_ROLE_KEY` の2つ。
3. 手順3と同じく、ビルドのキャッシュを使わずに main を再デプロイする。
4. 手順4-1をもう一度行う。4-2 は、従来の JWT キーが 1 件以上・publishable キーが 0 件になっていれば OK。
5. **4-2 で secret キーが JS に入っていた場合**は、戻したあとに Supabase でその secret キーを削除（revoke）する。公開された JS に含まれたキーは、もう秘密ではないため。

### 6. 切り替え後に行うこと

- [ ] ローカルの `.env.prod-readonly.local` の `SUPABASE_SERVICE_ROLE_KEY` を新しい secret キーにする。本番を読み取り専用で集計するスクリプト（`scripts/prod-readonly/pilot-check.mts`）と、削除のスクリプト（`scripts/delete-user-data.mts`）が使う。`NEXT_PUBLIC_SUPABASE_ANON_KEY` も publishable キーにそろえておく。
- [ ] `docs/production-changes-log.md` に1行記録する。
  - 日時：手順3の Ready の時刻
  - PR：なし（環境変数の変更と再デプロイ）
  - 内容：Supabase の API キーを publishable / secret に切り替え。コードの変更なし
  - 理由：Supabase の新しい API キーへの移行。開発用と同じ方式にそろえる
  - 記録条件への影響：なし。認証の方式だけで、取得するデータ・時刻結合・画面は変わらない
- [ ] 従来のキーは無効にしない（収集期間が終わってから判断する）。
