# 本番の Supabase を東京に作り直す計画（ソウル → 東京）

- 作成日：2026-12-23（計画だけ。まだ何も実行していない）
- 決めたこと（本人）：本番の Supabase をソウル（ap-northeast-2）から東京（ap-northeast-1）に移す。参加者がまだいないので**データは移さず**、新しいプロジェクトで作り直す。ソウルのプロジェクトは一時停止して残す。
- このファイルには秘密情報（キーの値、ref、接続文字列、パスワード）を書かない。
- #46（関数の地域）と #47（e2e のプレビュー対応）は、この移行が終わるまでマージしない。移行後に #46 を hnd1 に変えて確かめ直し、両方をマージする（§6）。

## 0. 前提として確かめたこと（2026-12-23、読み取りだけ）

| 項目 | 内容 |
|---|---|
| コードが使う Supabase の環境変数 | `NEXT_PUBLIC_SUPABASE_URL`、`NEXT_PUBLIC_SUPABASE_ANON_KEY`（publishable キーを入れる）、`SUPABASE_SERVICE_ROLE_KEY`（secret キーを入れる）の 3 つだけ。`src/lib/supabase/browser-client.ts`・`server-client.ts`・`src/proxy.ts`。キーを JWT として読み解く処理はない（`docs/production-api-key-migration.md`） |
| migration | `supabase/migrations/` の 9 件。開発用 DB には `supabase db push` で適用されており、`supabase_migrations.schema_migrations` に 9 件の履歴がある。新しい本番も同じ方法で適用する |
| migration が Supabase の外側に依存するもの | `auth.users` への外部キーと、ユーザー作成時に `profiles` を作るトリガー（`mwm_on_auth_user_created`）。拡張は `btree_gist`（extensions スキーマ）だけ。Storage・cron は使っていない |
| 開発用 DB（比べる基準） | Postgres 17.12。public のポリシー 38 件。public のテーブル権限は anon 0・authenticated 38・service_role 112（新しい本番で同じになることを確かめる。§1 の手順 7） |
| SQL テスト | `supabase/tests/` の 10 件。すべて `BEGIN … ROLLBACK` で、DB に何も残さない |
| 登録の流れ | `/auth` の登録は `signUp`（`emailRedirectTo` は `<サイトの URL>/auth/callback`）。**本番はメール確認がオフ**（ソウル・東京とも。§2）なので、`signUp` がそのままログイン状態を返し、確認メールは送られず、`/auth/callback` も通らない。刷新後の画面（`UI_FLAGS.onboarding`）はログイン状態になると `/` へ移り、ガードが同意 → 音楽連携へ送る。登録のあとの「確認メールを送信しました」の表示は、ログイン状態が返らなかったときだけ出すように直す（別の PR） |
| アプリが送るメール | なし。マジックリンク・OTP・パスワードの再設定・メールアドレスの変更は、アプリに画面が無い（`signInWithOtp`・`resetPasswordForEmail`・`updateUser` を使っていない）。そのため、ソウルの Site URL が `http://localhost:3000`、Redirect URLs が空でも、パスワードでの登録・ログインには影響がなかった |
| パスワード | 画面の入力は 6 文字以上（`minLength={6}`）。Auth の最小文字数を 6 より大きくすると、画面の案内と食い違う |

## 1. 手順と担当

担当：**本人**＝ダッシュボードの操作、秘密情報の扱い。**Claude**＝リポジトリの変更、ローカルからの確認と適用（本人の指示のあとで）。

| # | 担当 | 作業 | 終わりの目安 |
|---|---|---|---|
| 0 | Claude | 準備の PR：安全確認のスクリプトに「新しい本番へ migration を適用する前の確認」を足す（§3 の表の 1）。ドキュメントの更新（§3） | PR のマージ |
| 1 | 本人 | **ソウルの設定を書き留める**（§2 の一覧）。一時停止すると、ダッシュボードで見られなくなる項目があるため、止める前に行う。任意：データを書き出す（§5） | §2 の表の「ソウルの値」が埋まる |
| 2 | 本人 | **ソウルを一時停止**する。この時点から、本番のサイト（Vercel の Production）はログインも記録もできなくなる（参加者がいないので可） | ダッシュボードで Paused |
| 3 | 本人 | **東京のプロジェクトを作る**：リージョンは Northeast Asia (Tokyo)。Data API は有効、公開するスキーマは `public`。DB のパスワードを控える。Settings → API Keys で publishable キーと、secret キー（名前は例 `vercel-production`）を作る | プロジェクトが Active |
| 4 | 本人 | **ローカルのファイルを変える**：`.env.prod-readonly.local` を東京の値にする（§4）。ソウルの値は `.env.prod-seoul-paused.local` に移して残す（任意）。migration 用に `.env.prod-migrate.local`（`SUPABASE_DB_URL` だけ。東京の直接接続またはセッションプーラー）を作る。どれも `.env.*.local` で git の対象外 | ファイルが揃う |
| 5 | Claude | **安全確認**：新しいモードの安全確認のスクリプトを実行し、次をすべて確かめる。(a) migrate の接続先の ref が `.env.prod-readonly.local`（東京）と同じ (b) 開発用（`.env.local`）と違う (c) ソウル（残した場合）と違う (d) public にテーブルが無く、migration の履歴も無い（空のプロジェクト）。どれかに当たれば止める | 「OK：新しい本番（空）」 |
| 6 | Claude | **migration の適用**：`supabase db push --db-url <migrate の接続先> --dry-run` で 9 件の一覧を本人に見せる → 本人の OK のあとで `--dry-run` なしで適用 | 履歴が 9 件 |
| 7 | Claude | **スキーマが開発用と同じか**（読み取りだけ）：両方の `pg_dump --schema-only --schema=public` を比べる（所有者・権限の表記の差だけなら可）。ポリシー 38 件、テーブル権限（anon 0・authenticated 38・service_role 112）、`auth.users` のトリガー、`btree_gist` | 差が無い（または差の理由が説明できる） |
| 8 | Claude | **SQL テスト**：`supabase/tests/*.sql` を 10 件とも `psql -v ON_ERROR_STOP=1` で実行。最後に public の全テーブルが 0 行であることを確かめる | 10 件成功、0 行 |
| 9 | 本人 | **Auth の設定**を、§2 の一覧のとおり東京に写す。任意：Claude が管理 API で両方の設定を読み、違いを出す（§2 の「確認の仕方」） | §2 の表の「東京の値」が埋まる |
| 10 | 本人 | **Vercel の Production の環境変数**を変える（§4）。Production だけの行であることを確かめてから編集する。Preview・Development には触れない | 3 つの値が東京 |
| 11 | 本人 | **main の再デプロイ**（Redeploy、「Use existing Build Cache」は外す。`NEXT_PUBLIC_` の値はビルドのときに埋め込まれるため）。Ready の時刻を控える | Production が Ready |
| 12 | 本人＋Claude | **動作確認**（§1.1） | すべて OK |
| 12.5 | 本人 | 開発用（ムンバイ）の Confirm email も**オフ**にそろえる（統合テストの新規登録の手順を、本番と同じ流れで確かめるため） | 開発用でも登録するとそのままログインする |
| 13 | Claude | `migrate` のファイルの扱い：本人に削除をお願いする（DB のパスワードを含むため）。production-changes-log の行（§7）とドキュメントの更新の PR | PR |
| 14 | Claude | #46 を hnd1 に変えて確かめ直す（§6）→ #46・#47 をマージ | 本人のマージ |

- **順番について**：無料プランで同時に動かせるプロジェクトが 2 つまでなら、開発用とソウルが動いている今は東京を作れない。そのため、ソウルの停止（2）を東京の作成（3）より先にする。止める前に、ソウルの設定を書き留めておく（1）。
- **戻し方**：東京で問題が出たら、ソウルを再開（Restore）し、Vercel の Production の 3 つの値をソウルのものに戻して、キャッシュなしで再デプロイする。Supabase の案内では、一時停止したプロジェクトは一定の期間（無料プランは 90 日）のうちなら再開できる。止める前に、ダッシュボードで期限を確かめる。
- **日程**：12/25 に redesign/integration を main へマージする前に、11 までを終えておく。そうすれば、12/25 の本番の確認（統合テストの計画 §4.2）をそのまま東京で行える。

### 1.1 動作確認（手順 12）

| # | 担当 | 確認 | 期待 |
|---|---|---|---|
| V1 | 本人 | 公開されている JS の確認（`docs/production-api-key-migration.md` の 4-2 のコマンド） | secret キー 0、publishable キー 1 以上、従来の JWT キー 0 |
| V2 | Claude | 公開されている JS に埋め込まれた Supabase の接続先が、東京の ref だけで、ソウルの ref が無い（件数だけ出す） | 東京だけ |
| V3 | 本人 | **本人のアカウントを作り直す**（ソウルのユーザーは移さないため）：Welcome → 登録（メールアドレスとパスワード）→ そのままログインして同意へ → 同意 v3 → ListenBrainz のユーザー名 → Home | すべて通る。「確認メールを送信しました」が出ない（直したあと）。メールは届かない（送られない） |
| V4 | 本人 | 短い記録（iPhone、10 分以上、Spotify で 2 曲以上）→ Saved → Detail → Library・Home | 取り込み・結合・地図・経路の図が出る |
| V5 | Claude | V4 の記録を `scripts/prod-readonly/pilot-check.mts <session_id>` で確かめる（本人が実行を指示したとき） | 位置・曲・join_results・気分・移動手段・天気が揃う |
| V6 | 本人 | Vercel の Logs（Production） | V3・V4 の間に `Invalid API key`・401・500 がない |
| V7 | 本人 | ログアウト → 同じメールアドレスとパスワードでログイン。もう一度「登録」を選ぶと、登録済みのエラーになる | ログインできる。二重に登録されない |

## 2. ソウルから東京に写す設定

### 2.1 一覧（ソウルの値は本人が 2026-12-23 に控えた。スクリーンショットは本人の手元）

| 区分 | 項目（ダッシュボードの場所） | ソウルの値 | 東京に設定する値 |
|---|---|---|---|
| URL | Site URL（Authentication → URL Configuration） | `http://localhost:3000` | `https://2026gsc-yudai-kato.vercel.app` |
| URL | Redirect URLs（同上） | 空 | `https://2026gsc-yudai-kato.vercel.app/**` の 1 件だけ（localhost・プレビューの URL は入れない） |
| 登録 | Allow new users to sign up（Authentication → Sign In / Providers → User Signups） | オン | オン |
| 登録 | Confirm email（同上） | **オフ** | **オフ**（登録するとそのままログインする） |
| Email | Email provider | オン | オン |
| Email | Secure email change | オン | オン |
| Email | Secure password change | オフ | オフ |
| Email | Require current password（パスワード変更時） | オフ | オフ |
| Email | Prevent use of leaked passwords | オフ | オフ |
| Email | Minimum password length | 6 | 6（画面の案内も 6 文字以上） |
| Email | Password requirements | なし | なし |
| Email | Magic links / email OTP | オン | オン（アプリは使っていない） |
| Email | Email OTP expiration | 3600 秒 | 3600 秒 |
| Email | Email OTP length | 8 | 8 |
| メール送信 | 独自の SMTP（Authentication → Emails → SMTP Settings） | オフ（Supabase の既定。送信の上限 2 通/時） | オフ。メール確認がオフで、アプリはメールを送る操作を持たないため、参加者の登録には要らない |
| Rate Limits | sign-in・sign-up・token verification ほか（Authentication → Rate Limits） | 既定値（sign-in 150/5分、token verification 30/5分、sign-up など 30/5分） | 既定値のまま |
| テンプレート | Email Templates | （メールを送らないので比べない） | 既定のまま |
| Data API | Settings → Data API：有効、公開するスキーマ `public`、Max rows | 本人が確認 | ソウルと同じ（Max rows は既定 1000。コードはページで全件を読むので小さくても動く） |
| Database | Postgres のバージョン | 本人が確認 | 記録する（開発用は 17.12。migration と SQL テストで確かめる） |

- **メール確認がオフであることの影響**：入力したメールアドレスが本人のものかを確かめない。パスワードの再設定の画面も無いため、参加者がメールアドレスやパスワードを打ち間違えたまま登録すると、本人では直せない（研究実施者がダッシュボードで対応する）。参加者への案内で「登録したメールアドレスとパスワードを控える」と伝える。

### 2.2 東京での設定の手順（本人）

1. Supabase のダッシュボードで**東京のプロジェクト**を開く（プロジェクト名とリージョン Tokyo を確かめる）。
2. Authentication → **URL Configuration**
   - Site URL に `https://2026gsc-yudai-kato.vercel.app` を入れて Save。
   - Redirect URLs の「Add URL」で `https://2026gsc-yudai-kato.vercel.app/**` を 1 件追加して Save。ほかの URL は入れない。
3. Authentication → **Sign In / Providers**
   - User Signups：Allow new users to sign up を**オン**、Confirm email を**オフ**にして Save。
   - Email（プロバイダーの行を開く）：Enable Email provider オン、Secure email change オン、Secure password change オフ、Require current password オフ、Prevent use of leaked passwords オフ、Minimum password length 6、Password requirements なし、Email OTP expiration 3600、Email OTP length 8。Save。
4. Authentication → **Emails** → SMTP Settings：独自の SMTP はオフのまま（触れない）。
5. Authentication → **Rate Limits**：既定値のままであることを見るだけ（触れない）。
6. 各画面をもう一度開き、上の表の「東京に設定する値」と同じであることを、ソウルのスクリーンショットと見比べる。

### 2.3 確認の仕方

- **ダッシュボード**（必須）：ソウルを止める前に、上の各画面を開き、値を表に書くか、画面を保存する。東京に写したあと、同じ画面で見比べる。
- **管理 API で違いを出す**（行わない。本人がソウルの設定をスクリーンショットで控えたため。参考として残す）：本人が Supabase の Personal Access Token を作り、`.env.supabase-pat.local`（git の対象外）に保存する。Claude が読み取りだけのスクリプトで、両方のプロジェクトの Auth の設定（`GET /v1/projects/{ref}/config/auth`）を読み、**値が違う項目の名前だけ**を出す。秘密の項目（SMTP のパスワード、キー類）は比べない・出さない。ソウルを止める前に、ソウルの分を読んでおく必要がある（止めたあとは読めない可能性がある）。終わったら Token を削除する。

## 3. 本番の接続先・ref に依存している箇所

| # | 場所 | 依存の仕方 | 移行での扱い |
|---|---|---|---|
| 1 | `scripts/check-supabase-target.mts` | `.env.prod-readonly.local` の ref を「本番」とし、`.env.local`（開発用）がそれと違うことを確かめる | ファイルを東京に変えれば、そのまま使える。**加えて**、新しい本番へ migration を適用する前の確認のモードを足す（§1 の手順 5：接続先が本番の ref と同じ、開発用・ソウルと違う、空のプロジェクト）。今のスクリプトは「本番なら止める」ので、本番への適用には使えない |
| 2 | `scripts/prod-readonly/pilot-check.mts` | `.env.prod-readonly.local` だけを読み、そのホスト以外・GET 以外を止める | ファイルを東京に変えれば、そのまま使える。ソウルのパイロットの記録の ID は、東京には無い |
| 3 | `scripts/delete-user-data.mts` | `--target-env=.env.prod-readonly.local` で本番を表示し、ref の先頭 4 文字の入力で確かめる | ファイルを東京に変えれば、そのまま使える。手順書の「ref の先頭 4 文字」は東京のものになる |
| 4 | `scripts/rejoin-all-journeys.mts`・`scripts/seed-dev.mts`・`e2e/*` | 開発用（`.env.local`）だけ | 変更なし |
| 5 | #47 の `e2e/lib.mts` | プレビューの JS の Supabase の接続先が開発用と同じことを確かめる | 変更なし（開発用はムンバイのまま） |
| 6 | Vercel の Production の環境変数 | 3 つの値（§4） | 東京の値にする |
| 7 | `.env.prod-readonly.local`（ローカル） | 本番の URL・publishable キー・secret キー | 東京の値にする。ソウルの値は別のファイルに残す（任意） |
| 8 | `docs/production-api-key-migration.md` | ソウルで従来のキーから新しいキーへ切り替える手順。戻し先は従来のキー | 「ソウル（2026-12 まで）の手順」と注記する。東京は最初から新しいキーだけなので、戻し方の「従来のキーへ戻す」は使えない（戻すときはソウルの再開） |
| 9 | `docs/user-data-deletion-runbook.md` | 本番＝`.env.prod-readonly.local` | 変更なし（必要なら「2026-12-XX から東京」と一言） |
| 10 | `docs/production-changes-log.md` | #40 の行の「本番の既存の記録（最大712件）」はソウルの記録 | 移行の行を足す（§7）。過去の行は書き換えない |
| 11 | `docs/music-walk-map-frontend-redesign-spec-v0.4.md` §9.1・§9.2 | 本番 DB・開発用 DB の表 | 本番は東京（ap-northeast-1）、開発用はムンバイ（ap-south-1）と追記 |
| 12 | `docs/music-walk-map-plan-v0.4.md` §2（P1 のパイロット記録） | パイロットは本番（ソウル）に記録 | 「パイロットの記録はソウルに残し、東京には無い」と追記 |
| 13 | `docs/integration-test-plan-2026-12.md` §4.2 | P4（既存の記録の表示）・P7（pilot-check） | P4 は「東京では記録が 0 件から始まる」に変える。P3 は本人のアカウントの作り直し（§1.1 の V3）になる |
| 14 | コード（`src/`） | URL・キーを環境変数から読むだけで、ref・地域は書いていない | 変更なし |

## 4. Vercel の Production の環境変数

| 変数 | 値 | 変えるか |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | 東京のプロジェクトの URL（`https://<東京の ref>.supabase.co`） | 変える |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | 東京の **publishable キー**（`sb_publishable_…`） | 変える（変数の名前は変えない） |
| `SUPABASE_SERVICE_ROLE_KEY` | 東京の **secret キー**（`sb_secret_…`） | 変える（変数の名前は変えない） |
| `RESEARCH_CONSENT_VERSION` | `v3` | 変えない（確かめるだけ） |
| `OPENWEATHER_API_KEY` | 本番用のキー | 変えない |
| `LASTFM_API_KEY` | 本番用のキー | 変えない |
| `SUPABASE_DB_URL` | — | Vercel には入れない（アプリは使わない） |

- 3 つとも、**Production だけの行**であることを確かめてから編集する。Preview（開発用、ムンバイ）の行は変えない。
- ローカルの `.env.prod-readonly.local` も同じ 3 つを東京の値にする（URL、publishable キー、secret キー）。

## 5. ソウルを止める前に書き出すもの（任意）

**決定（本人、2026-12-23）：B（件数だけ記録する）。** 結果は §5.1。

- **A. 何もしない**：ソウルは一時停止して残すので、必要になれば再開して読める（再開できる期間のうち）。
- **B. 件数だけ記録する**（おすすめ、Claude、本人の指示のあとで）：本番の読み取り専用のスクリプトで、各テーブルの行数とパイロットの記録の日時の範囲だけを出し、production-changes-log の移行の行に「ソウルに残したもの」として書く。座標・曲名・ユーザー情報は出さない。
- **C. データを書き出す**（行わない）：本人の試験運用の記録を、読み取りだけで JSON か CSV に書き出し、リポジトリの外（本人の端末の暗号化された場所）に保存する。位置情報を含むので、リポジトリ・共有のフォルダには置かない。保存期間は同意文と同じく 2027-03-31 まで。再開できる期間を過ぎても、パイロットの記録を見返したいときに使う。

### 5.1 ソウルに残したもの（2026-12-23、読み取りだけで数えた）

| テーブル | 行数 |
|---|---|
| auth.users | 1 |
| profiles | 1 |
| music_accounts | 2 |
| research_consents | 1 |
| consent_events | 3（granted：v1・v2・v3 が 1 件ずつ） |
| recording_sessions | 15（completed 13、recording 2） |
| location_samples | 1,566 |
| transport_segments | 0 |
| mood_responses | 0 |
| weather_observations | 0 |
| tracks | 13 |
| track_external_ids | 10 |
| listening_events | 9 |
| journeys | 11 |
| join_runs | 24 |
| join_results | 21 |
| analysis_eligible_journeys（ビュー） | 0 |

- 記録の日時（recording_sessions・journeys の started_at、JST）：2026-09-26 16:56 〜 2026-11-29 14:36。すべて本人のパイロット・試験運用の記録で、収集データには含めない。
- 数えたスクリプトは GET・HEAD 以外の要求と、ソウル以外のホストへの要求を送る前に止める。座標・曲名・ユーザー情報は出していない。

## 6. PR #46 の地域を hnd1 にする変更（移行のあとで行う）

- `vercel.json` の `"regions": ["icn1"]` を `["hnd1"]`（東京）にする。PR のタイトルと説明の「ソウル」を「東京」にする。
- 確かめ直すこと：
  - プレビューの API の応答が `x-vercel-id: hnd1::hnd1::…` になること
  - E1（#47 の `record-flow` をプレビューで実行し、ローカルと比べる）
  - Library・Home の計測（プレビューの DB は開発用のムンバイなので、測れるのは「東京の関数 → ムンバイの DB」。本番の見込みは、東京の関数と東京の DB の往復（同じ地域で 1 回数 ms）から計算する）
- production-changes-log の #46 の行（§7）を、PR の説明に入れる。
- 本番での実際の秒数は、12/25 のマージ後に記録する（統合テストの計画 P5）。

## 7. production-changes-log に書く行の案

| 本番反映の日時（JST） | PR | 内容 | 理由 | 記録条件への影響 | 承認 |
|---|---|---|---|---|---|
| 2026-12-XX HH:MM | なし（Supabase のプロジェクトの作成、Vercel の環境変数の変更と再デプロイ） | 本番の Supabase を、ソウル（ap-northeast-2）のプロジェクトから、東京（ap-northeast-1）の新しいプロジェクトに切り替えた。スキーマは `supabase/migrations/` の 9 件（開発用と同じ）から作り、データは移していない。API キーは publishable / secret。ソウルのプロジェクトは一時停止して残す。 | 参加者と Vercel の関数（#46 で東京にする）に近い東京に DB を置き、往復の時間を減らすため。参加者がまだいない収集開始前のため、データを移さずに作り直した。 | なし。コード・記録画面・取得するデータ・時刻結合は変えていない。同じ migration から作り、スキーマが開発用と同じこと、SQL テスト 10 件が通ることを確かめた。12/26 より前の記録（本人のパイロット）はソウルに残り、収集データに含めない（もともとパイロットとして除外）。本人のアカウントは東京で作り直した。 | 本人 |
| 2026-12-25 HH:MM | #46（12/25 の redesign/integration → main のマージに含む） | Vercel の関数の実行地域を、ワシントン D.C.（iad1）から東京（hnd1）に変えた（`vercel.json` の `regions`）。コード・DB は変えていない。 | 本番の Supabase（東京）と関数の往復が太平洋を越えていたため。収集開始前のマージ。 | なし。開発用 DB で、ローカルと hnd1 のプレビューで同じ記録の操作を行い、送った内容と保存された行が一致した（E1）。サーバーの時刻は UTC で、地域に依存しない。位置情報などを処理する関数の所在地が米国から日本（DB と同じ）に変わる（同意文には処理の所在地の記載はない）。 | 本人 |

## 8. 実行の記録

| 日付（JST） | 手順 | 結果 |
|---|---|---|
| 2026-12-23 | 1〜4（本人） | ソウルの設定を控え（スクリーンショット）、ソウルを一時停止。東京（Northeast Asia (Tokyo)）にプロジェクトを作成し、Auth を §2.2 のとおり設定。開発用の Confirm email をオフ。ソウルの値を残すファイル（`.env.prod-seoul-paused.local`）は作らなかった |
| 2026-12-23 | 5（1 回目） | `--new-prod`（#51）が「適用先が開発用のプロジェクトです」で止めた。`.env.prod-readonly.local` と `.env.prod-migrate.local` が開発用の値になっていた。何も適用していない。本人が東京のタブから書き直した |
| 2026-12-23 | 5（2 回目） | `--new-prod`：OK。適用先は本番のファイルと同じプロジェクトで、開発用と別。pooler は ap-northeast-1。DB は空（public のテーブル・ビュー 0、関数 0、migration の履歴 0。Postgres 17.12）。ソウルの ref とも違うことを、§5.1 の件数を数えたときの表示（先頭 4 文字）と見比べて確かめた |
| 2026-12-23 | 6 | `supabase db push --dry-run` で 9 件（開発用の履歴と同じ並び）を確かめ、適用の直前にもう一度 `--new-prod` が OK のあとで適用。9 件とも成功 |
| 2026-12-23 | 7 | public のスキーマ（`pg_dump --schema-only --schema=public --no-owner`）が開発用と一致（列の内部の番号 `pg_attver` の 136 行だけが違い、それを除くと差 0 行）。ポリシー 38、テーブル権限 anon 0・authenticated 38・service_role 112、RLS 15/15、`auth.users` のトリガー `mwm_on_auth_user_created`、`btree_gist`（extensions）、migration の履歴 9 件（最後 20261205000000）も一致 |
| 2026-12-23 | 8 | SQL テスト 10 件すべて成功。実行後も public は 0 行、auth.users は 0 人 |
| 2026-12-23 | 10〜11（本人） | Vercel の Production の 3 つの環境変数を東京の値に変更（Preview の行は触れていない。`RESEARCH_CONSENT_VERSION` は v3 のまま）。1 回目の Redeploy はプレビューのデプロイを選んでいたため、本番は古いビルドのままだった。main を Build Cache なしで Redeploy し直し、18:35 に Ready（Current） |
| 2026-12-23 | 13 | `.env.prod-migrate.local` を本人が削除（作業用の一時フォルダにも接続文字列の写しがないことを確認） |
| 2026-12-23 | V1・V2 | 1 回目（古いビルド）：JS の接続先がソウル（jtic…）、従来の JWT キー 1 件で NG。Redeploy し直したあと：本番のドメインとデプロイの URL が同じ HTML を返し、JS の接続先は東京だけ（`.env.prod-readonly.local` と一致）、ソウル 0、publishable 1、secret 0、従来の JWT 0 で OK |
| 2026-12-23〜25 | V3・V4（本人） | 新しいアカウントを作り、家の中で約 21 分記録（記録の開始は 12/23（UTC）、最新の取り込みと結合は 12/25）（外は歩いていない。移動手段を 1 回切り替え、画面を 1 回ロック） |
| 2026-12-25 | V5 | `pilot-check`（本人の指示で実行。GET/HEAD のみ）：セッション completed、同意 granted v3、再生履歴 4 件（すべて ListenBrainz・Spotify 経由、end_minus_duration、整合 4/4）、join_runs v0.3（5 回。最新を使用）、join_results 4 件（matched 4、source_end 4）、気分 開始・終了あり、移動手段 live 2 区間（乗換 1、終了時刻なし 0）、天気 開始・終了とも ok。位置サンプル 109 件（測位時刻なし 0）で、曲区間に入る 86 件と join_results のサンプル数の合計 86 が一致（区間ごとも 4/4）。1000 件を超える読み込みはこの記録では確かめられない（開発用で確認済み）。DB 全体は profiles 1・セッション 1・Journey 1 |
| 2026-12-25 | V3・V6・V7（本人の報告） | V3：新規登録のあと、そのまま同意の画面に進めた。今の main（#49 より前）は登録のあと必ず「確認メールを送信しました」を出すため、その案内が残った（#49 のマージで出なくなる）。V6：気になる表示なし。V7：ログアウトしてログインし直しても、オンボーディングに戻されずに使えた |
| 2026-12-25 | 完了 | 東京への移行を完了とした。docs/production-changes-log.md に行を追加。残り：#46 を hnd1 に変えてプレビューで確かめ直す（§6） |
| 2026-12-25 | §6 | #46 を hnd1 に変更。プレビューで `x-vercel-id: hnd1::hnd1`、E1（ローカルと比較）は送信内容・保存行とも違いなし。Library・Home の計測と本番の見込みは #46 の説明 |

- 手順 6 の `--dry-run` のとき、Supabase CLI の警告（`--db-url` は廃止予定）に東京の ref の全体が表示された（Claude の画面の出力だけ。ファイル・リポジトリには書いていない）。
