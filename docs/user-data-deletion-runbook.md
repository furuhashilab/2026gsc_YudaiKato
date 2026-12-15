# ユーザーデータ削除 手順書

対象: 研究参加者から同意撤回・データ削除の申し出を受けた場合に、そのユーザーに関連する
データを整合的に削除する手順。実行者は研究実施者（加藤祐大）のみを想定する。

> **現状の検証状況**: 本手順・`scripts/delete-user-data.mts` は、現時点では**テスト環境の
> ダミーデータでのみ**動作確認済みである。本番の参加者データに対して実行する前に、必ず
> 同じ手順をテスト環境で再確認すること。
>
> **2026-12-15 の変更（接続先の明示）**: P3 で `.env.local` が開発用 Supabase を指すようになったため、
> スクリプトは `.env.local` もシェルの環境変数も読まない作りに変えた。接続先は `--target-env=<ファイル>` で
> **必ず**指定し（指定がなければ止まる）、削除の直前に、表示された接続先の ref の先頭4文字を入力しないと
> 実行されない。開発用 DB で、シードのユーザーを使って「ドライラン → 入力の不一致で中止 → 実削除 → 全テーブル
> 0件」を通しで確認した（同日）。本番では、まだ実行していない。

## 0. 前提（削除の範囲と設計）

- 本スクリプトは **Option A: アカウント全体の削除** を行う。対象ユーザーの
  `auth.users` 行を削除すると、既存のFK設計（`profiles.id REFERENCES auth.users(id)
  ON DELETE CASCADE` を起点に、`music_accounts` / `recording_sessions` /
  `journeys` / `consent_events` まで連鎖削除され、さらに `recording_sessions` の削除が
  `location_samples` / `listening_events` / `transport_segments` / `mood_responses` /
  `weather_observations` へ、
  `journeys` の削除が `join_runs` / `join_results` へと連鎖する）により、関連データが一括で削除される。
- 同意・撤回の履歴（`consent_events`）も、アカウント削除と同時に削除される
  （監査証跡として残す設計にはしていない。残したい場合は本手順の対象外であり、
  実装変更が必要）。
- 削除されないもの: `tracks` / `track_external_ids` は共有カタログであり、他ユーザーの
  `listening_events` からも参照されうるため、ユーザー削除の対象にしない。
- **今後 P1/P2 で追加するテーブル（気分・天気・移動手段など、Journey/Recording
  Sessionに紐づくデータ）は、必ず `recording_sessions`（または `journeys`）への外部キーに
  `ON DELETE CASCADE` を設定すること。** 本スクリプトは個別テーブルを手動で
  DELETE する実装ではなく、`auth.admin.deleteUser()` 一発のカスケード削除に
  依存しているため、新しいテーブルがこのカスケード経路に乗っていないと、
  そのテーブルだけデータが消えずに残ってしまう。新しいテーブルを追加する
  Migration では、このカスケード設計を前提として必ず確認すること。

## 1. 削除依頼の記録（個人情報を含めない）

削除依頼を受けたら、まず研究者の手元（リポジトリにコミットしない、ローカルの
管理台帳）に以下を記録する。**メールアドレス・氏名・Last.fmユーザー名などの
個人情報や、Supabaseのuser-id自体も台帳には書かない**。user-idとの対応は、
依頼を受けたメール等、別途保管している連絡記録側でのみ追跡できればよい。

台帳に記録する項目（例: `case_id, requested_at, processed_at, processed_by, note`）:

| case_id | requested_at | processed_at | processed_by | note |
|---|---|---|---|---|
| D-001 | 2026-11-29 | | 加藤祐大 | テスト環境で検証後に本番実行予定 |

- `case_id`: 連番など、連絡記録側とだけ突き合わせられる識別子
- `requested_at`: 削除依頼を受けた日
- `processed_at`: 本手順のステップ4（実削除）を実行した日。未処理ならブランク
- `processed_by`: 実行した研究者名

## 2. 対象ユーザーIDの確認

Supabaseダッシュボード → Authentication → Users で、依頼者のメールアドレスから
`user id`（UUID）を確認する。本スクリプトはメールアドレスでの検索はサポートしない
（Admin APIでの検索機能への依存を避け、ダッシュボードでの確認を正とするため）。

## 3. ドライラン（件数確認・書き込みなし）

### 3-0. 接続先のファイル

| 対象 | `--target-env` に渡すファイル |
|---|---|
| 本番（参加者のデータ） | `.env.prod-readonly.local`（本番の集計用のファイル。削除のときだけ、このファイルの secret キーで書き込む） |
| 開発用（練習・確認） | `.env.local` |

- `.env.local` を本番の値に書き換えて実行しないこと（開発用の確認と取り違えるため）。
- 本番で実行する前に、**同じ手順を開発用（`--target-env=.env.local`）で一度通す**こと（§7）。

```sh
DRY_RUN=1 node --experimental-strip-types scripts/delete-user-data.mts \
  --target-env=.env.prod-readonly.local --user-id=<確認したuser-id>
```

最初に表示される `target` で、接続先を確かめる。

- `project` が **「本番（.env.prod-readonly.local と同じプロジェクト）」** であること
- `ref` の先頭4文字が、Supabase ダッシュボードで開いている本番プロジェクトの ref と同じであること
- 「開発用」や「不明」と表示されたら、ここで止める

`--confirm` を付けない限り、このスクリプトは削除を実行しない（`DRY_RUN`環境変数自体は
読み取り専用であることを示す目印として付けているだけで、スクリプトの分岐は
`--confirm`の有無で行っている）。出力される `counts` が想定と一致するか確認する
（例: 対象ユーザーが記録したJourney数・位置情報サンプル数など）。

## 4. 実削除

件数が想定どおりであることを確認できたら、`--confirm` に **同じuser-idを明示的に**
指定して実行する（コピー&ペーストミスによる誤爆を防ぐため、フラグの有無だけでなく
値の一致も要求する設計になっている）。

```sh
node --experimental-strip-types scripts/delete-user-data.mts \
  --target-env=.env.prod-readonly.local --user-id=<確認したuser-id> --confirm=<同じuser-id>
```

実行すると、件数（`before`）を表示したあとで、次のように聞かれる。

```
削除を実行します。接続先の ref の先頭4文字（xxxx）を入力してください（中止するには Enter）：
```

もう一度 `target` の表示が本番であることを確かめてから、**表示されている4文字を自分で入力して** Enter を押す。
一致しなければ（空のまま Enter を含む）、削除せずに `aborted` と表示して終わる。

実行後、`after` の `counts` がすべて0件であることを確認する。`after` の子テーブル
（`location_samples` / `transport_segments` / `mood_responses` / `weather_observations` など）は、削除**前**に取得した
セッションID・JourneyIDで数え直しているため、カスケード漏れで行が残っていれば0件にならない。0件でない場合は
スクリプトがエラーで終了するので、カスケード設定に漏れがないか確認する
（特に、P1/P2で追加した新しいテーブルがFKカスケードに乗っていないケースを疑う）。

出力されたJSON（`before`/`after`のcounts）は、削除の証跡として手元に保存してよいが、
user-id自体は個人情報に準ずるものとして扱い、リポジトリにはコミットしない。

## 5. 台帳の更新

1.で作成した台帳の `processed_at` を記入する。

## 6. バックアップへの残存についての注意

`auth.admin.deleteUser()` によるアプリ側のテーブルからの削除は即時反映されるが、
Supabaseのバックアップ（自動バックアップ・Point-in-Time Recovery）には、削除前の
スナップショットがバックアップ保持期間の間、残り続ける可能性がある。

> **要確認**: 本プロジェクトが契約しているSupabaseのプラン・バックアップ保持期間を
> Supabaseダッシュボード（Project Settings → Backups）で確認し、ここに具体的な
> 日数を記入すること。一般に、Freeプランはバックアップ機能自体が提供されず、Pro以上の
> プランでは既定で数日〜7日程度のデイリーバックアップが保持され、Point-in-Time
> Recovery（有料アドオン）を有効にしている場合はさらに長期間（契約した保持日数分）
> 削除前の状態に復元可能な状態が残る。参加者への説明（同意文の「削除する」という
> 記載）との整合のため、少なくとも「バックアップ保持期間が経過するまでは、障害復旧用
> のバックアップにデータが残り得る」旨を、必要であれば参加者向け説明に補記することを
> 検討する。

## 7. 本番適用前チェックリスト

- [x] 開発用 DB（`--target-env=.env.local`）のシードのユーザーで、ドライラン→入力の不一致で中止→実削除→件数0件確認、の一連の流れを確認した（2026-12-15。確認後にシードを入れ直した）
- [ ] 本番で実行する直前に、同じ流れを開発用 DB でもう一度通した
- [ ] `supabase/tests/consent_events_append_only.sql` / `supabase/tests/analysis_eligible_journeys_rls.sql` がテスト環境で通ることを確認した
- [ ] P1追加テーブル（`transport_segments` / `mood_responses`）のカスケードを `supabase/tests/p1_cascade_delete.sql` で確認した
- [ ] P2追加テーブル（`weather_observations`）のカスケードを `supabase/tests/weather_observations_constraints.sql` で確認した
- [ ] 本プロジェクトのSupabaseバックアップ保持期間を確認し、本手順の6.に記入した
- [ ] 台帳（1.）の運用場所（ローカルファイル or 別管理ツール）を決めた
