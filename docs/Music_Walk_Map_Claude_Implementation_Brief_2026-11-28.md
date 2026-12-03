# Music Walk Map — 卒論中間発表後の改善・実装仕様書（Claude Code向け）

更新日：2026年11月28日  
対象リポジトリ：<https://github.com/furuhashilab/2026gsc_YudaiKato>  
想定環境：Next.js 16 / React 19 / TypeScript / Supabase PostgreSQL・Auth / MapLibre GL JS / Last.fm API / pnpm

> **Claude Codeへの依頼**：このドキュメントとリポジトリを読み、既存のJourney記録・時刻結合・可視化を壊さず、各フェーズを順に実装してください。最初にコード・DB・既存テスト・環境変数を調査して、実装計画と変更ファイルを示すこと。その後、フェーズ単位で実装・マイグレーション・テスト・動作確認を行い、各段階の変更点と未決事項を報告すること。実サービスへのデプロイや本番DBのスキーマ変更・既存データ削除は、事前承認なしに行わないこと。

## 0. 研究の前提と変更しない方針

**Main RQ**：**「日常的な移動において、場所や移動状況の変化と音楽聴取パターンはどのように関係するのか？」**

- **Journey中心の観察研究**。音楽を自動選曲・推薦するアプリへ転換しない。
- Last.fmの**確定Scrobble**と、ブラウザGeolocationの**連続GPS**を独立保存し、時刻で結合してJourneyと楽曲ごとの推定区間を生成する。
- 位置ログ、再生履歴、Journeyを原則非公開とする。SNS・Spot・一般公開は本改修の必須範囲外。
- 取得済みのデータや既存ユーザーのJourneyを破壊しない。既存の `/auth` → `/consent` → `/settings/music` → `/journey/record` → `/journey/[id]/result` → `/journey/[id]/map` と `/journey` 一覧を維持する。
- GPSと楽曲との時刻結合が実装済みでも、測位・再生開始／終了時刻の精度が保証されたわけではない。データ品質と欠測を明示する。
- 「曲の切り替わり」≠「ユーザーがスキップしたこと」。現行Scrobbleからスキップを断定しない。
- 気分・天気・移動手段・BPM・ジャンルは**現時点では追加対象**。既存機能として扱わない。

### 2026-11-28時点でGitHubのmainから確認できたコード

- `src/app/journey/record/journey-recorder.tsx`：連続GPS取得、バッファ送信、開始・終了。
- `src/app/journey/page.tsx`：既存Journey一覧。
- `src/app/journey/[id]/result/`、`src/app/journey/[id]/map/`：結合結果・地図。
- `src/app/api/journeys/[id]/map-data/route.ts`：認証後、所有者JourneyのGPS経路と楽曲別区間をGeoJSONで返す。**公開用と研究用の区別は要検証**。
- `src/app/consent/page.tsx`：研究参加への同意説明。
- `src/app/api/research-consents/route.ts`、`src/lib/research-consents/`：現在状態の同意記録。既存実装には**同意撤回・削除のワークフローがない**。
- `src/lib/lastfm/lastfm-client.ts`：`user.getRecentTracks`から確定Scrobbleを取得。BPM/ジャンルは取得していない。
- `src/lib/tracks/`、`tracks` / `track_external_ids`：楽曲・外部IDの基礎構造あり。
- `supabase/migrations/20260926000000_initial_schema.sql`ほか：RLS、research_consents、location_samples、journeys、join_runs、join_results等の初期実装。
- `package.json`：`pnpm lint`、`pnpm typecheck`、`pnpm test`、`pnpm build`。

**重要**：READMEにはSpotなどの将来構想が含まれるが、実装済みとは限らない。実装状況はコードとDBの現物を優先して判定する。ドキュメントに記載したスキーマ名は提案であり、実際の既存テーブルや制約を確認してから変更する。

---

## 1. 実装全体の優先順位

| フェーズ | 優先度 | テーマ | 今回の着地点 |
|---|---|---|---|
| **P0** | 最優先 | **プライバシー・研究同意・権限** | GPSなどの機微情報を安全に保存し、本人以外に漏らさず、公開用加工の仕組みを用意 |
| **P1** | 高 | **移動手段・気分** | 参加者による少ない操作でJourneyに属性を記録 |
| **P2** | 高 | **天気** | GPS・日時に対応した気象データの付与（欠測管理あり） |
| **P3** | 高 | **楽曲・アーティスト・ジャンル・BPM** | 取得元・照合精度・欠測を記録し、分析に使えるデータを整備 |
| **P4** | 最後 | **分析画面・CSV出力** | 研究用の集計・比較と、識別情報を含まない安全な出力 |

P0が完了する前に、生GPS経路を外部公開しない。P1〜P3は順序を変えてもよいが、既存記録・結合処理の回帰テストを毎回実行する。

---

## 2. P0 — Mapbox Telemetryを参考にしたプライバシー設計

### 2.1 参考にする原則

Mapbox Location Telemetryの**経路のクリッピング・集約、データ最小化、識別情報の扱い**を参考にする。ただし本アプリの地図描画は**MapLibre**であり、**Mapbox SDKやTelemetryをインストール／有効化しない**。Mapbox固有の実装・匿名化保証をそのまま移植できるとも主張しない。

参考：<https://www.mapbox.com/telemetry>、<https://www.mapbox.com/legal/legal-faq>、<https://www.mapbox.com/legal/privacy>

### 2.2 必須要件

1. **研究用の生データ**：本人と許可された研究処理だけがアクセスできる。DBのRLSと、service_roleを使う各サーバーAPIで所有者照合を行う。`GET /api/journeys/[id]/map-data`など全ての関連エンドポイントを監査する。
2. **共有・公開データは別経路**：現在の認証必須・所有者専用の地図を維持。将来公開する場合は、研究用GeoJSONを流用せず専用のサーバー側加工関数・エンドポイントを使用する。
3. **公開用経路加工の試作**：始点・終点の除去（例：距離または時間を基準に configurable）、間引き・丸め・区間削除の候補を**純粋関数**で実装。しきい値は仮設定と明記、プレビューのみでデフォルト公開しない。
4. **自宅・学校等の特定リスク**：開始・終了点だけでなく、特徴的な経路や時刻、Last.fmアカウントとの組合せによる再識別の危険をUIと文書に記載。**経路をクリッピングしただけで『匿名化完了』とは表示しない**。
5. **同意の更新**：追加の気分・天気・移動手段・外部API送信に関する記載を追加。本人が同意内容・バージョンを確認できるようにする。変更内容が重要なら再同意フローを設ける。
6. **同意撤回・削除**：本人が記録停止・撤回・本人データ削除を要求できる設計。関連する位置ログ、再生イベント、Journey、join_runs/results等の整合性を確認。削除APIは所有者認証、明示的確認、冪等性、必要最小限の監査ログを備える。データ削除が研究上・運用上の保留を要する場合は、勝手に一括削除せず仕様案と未決事項を提出。
7. **外部通信・ログ監査**：GPS座標、Last.fmユーザー名、セッショントークン、再生履歴をサーバーログ、エラー監視、解析SDK、第三者APIへ不要に送らない。地図タイル取得や天気API利用で何が第三者へ送信されるかも明示。
8. **保管期間**：研究者の決定が必要。期間を勝手に固定せず、設定項目・運用案として提示。認証情報と分析データの分離を検討。

### 2.3 検証基準

- 他人のJourney IDを指定してもAPIから位置情報・曲データが取得できない（404/403など情報漏えいしない応答）。
- 所有者は従来どおり記録・地図表示ができる。
- 加工関数は、短い経路、GPS欠損、MultiLineString、逆順・異常座標、クリップ結果が空になる場合を安全に処理。
- 研究用生データと共有用加工データは別の型・別の関数で管理し、誤使用を防ぐ。
- 削除テストは**テスト環境のダミーデータのみ**。本番データを消さない。

---

## 3. P1 — 気分と移動手段の記録

### 3.1 移動手段（最優先の追加属性）

1回のJourneyに複数の手段が登場するため、`recording_sessions.transport_mode`の単一列だけで済ませない。

- UI：記録開始時に選択（徒歩／電車／バス／自転車／車／その他／不明）。記録中に**手動で切り替え可能**。
- DB案：`journey_transport_segments` または `session_transport_events`：`id`, `session_id`, `started_at`, `ended_at`（nullable）, `mode`, `source` (`self_report`), `created_at`。所有者はセッション経由で検証。
- 記録中に画面を閉じた場合、終了時刻が不明な区間も壊さず保存。後から訂正可能な最小設計を検討。
- GPSの`speed_mps`は**補助指標**。GPS速度だけで電車／バス／車を断定せず、自動推定は別フェーズ。
- 分析時はセグメントの時刻境界と曲の推定聴取区間を重ね合わせる。

### 3.2 気分

- UI：記録開始・終了時に少ない操作で申告。**任意回答、未回答を許容**。
- 推奨する簡易方式：気分の快・不快（valence）を5段階＋活動感／覚醒度（arousal）を5段階。まず試験運用し、説明文と言葉遣いを研究設計として固定。
- DB案：`session_mood_reports`：`id`, `session_id`, `recorded_at`, `timing` (`start`/`end`), `valence` nullable, `arousal` nullable, `instrument_version`。開始・終了の取り違えを防止。
- 気分は本人申告であり、曲から勝手に推測した値と混同しない。
- 記録開始・終了の2点で分かるのは**セッション前後の自己申告**であって、曲ごとのリアルタイムな気分ではない。因果関係は主張しない。

### 3.3 画面・API・UX

- `/journey/record`に開始時のフォーム、記録中の移動手段変更、終了時の簡易気分入力を追加。
- フォーム未入力でも既存の記録機能は動く。ネットワーク失敗時の再試行と重複防止（idempotency）を実装。
- `/journey/[id]/result`および本人専用地図に新属性を表示。生GPSを含む画面を公開しない。

---

## 4. P2 — 天気の自動付与

### 4.1 原則

- 天気は参加者が記録するのではなく、原則として**位置と日時に基づき取得**する。
- ゼミ論ではOpenWeather系の利用経験あり。ただし卒論では**過去の日時に対応する観測・再解析・履歴データの利用可能性／利用条件を先に確認**。通常の現在天気APIで過去のJourneyを後から取得できると仮定しない。
- 気象APIへの送信が機微な位置情報の外部送信となるため、サーバーから必要最小限の位置・時間情報だけ送る方針。利用規約・データ公開条件を確認。

### 4.2 最小仕様

- GPS全サンプルごとに外部APIを叩かない。**地点・時刻を代表点／時間バケットに集約し、キャッシュ**。
- 候補フィールド：`weather_at`, `latitude_bucket`, `longitude_bucket`, `provider`, `observation_type`, `temperature_c`, `precipitation_mm`, `condition_code`, `retrieved_at`, `source_version`, `status`（成功／欠測／失敗）。精緻な位置は外部送信しない。
- 観測時刻とGPS時刻の差、位置・時間の粒度、API由来の不確実性を保存。
- 履歴を遡れないプランなら**未来のJourneyから記録時取得するモード**に切り替えるなど代替設計を示す。
- 気温・雨などの比較は「観測・推定・予報」を混在させず出典を明記。

---

## 5. P3 — 音楽の分類・BPMの付与

### 5.1 指標の区分

| 指標 | 種類 | まず実装するもの |
|---|---|---|
| 楽曲（track） | 識別・カテゴリ | 既存の曲ID・タイトル、反復・異なる曲数 |
| アーティスト | 識別・カテゴリ | アーティスト数、連続・切替回数 |
| ジャンル | 複数ラベル・カテゴリ | Last.fmタグを取得し、ルールベースでジャンルへ対応付け |
| BPM | 数値 | 外部DBで照合できた曲に限りテンポを付与。欠測は欠測として保存 |

### 5.2 ジャンル

- `track.getTopTags`または`track.getInfo`などLast.fmの**公式仕様**を確認。`artist.getTopTags`をフォールバックにする場合、**楽曲固有のタグではない**ことを`source_level = track / artist`で保持。
- タグはジャンルだけではない（気分、年代、地域、個人の印象が混在）。元のタグ、スコア、取得元、取得日時を保存。
- `j-pop` / `japanese pop`などの同義語を、**バージョン管理された対応表**でジャンルにマッピング。最初から過度に細分化しない。マルチラベルを許可、`unknown`を許可。
- **ジャンルが取得できない曲を除外して割合を算出した場合は分母・欠測率を示す**。
- 曲名＋アーティストだけで別バージョンの録音を安易に同一視しない。既存の`track_external_ids`のMusicBrainz Recording ID（MBID）を優先して使う。

### 5.3 BPM

- 候補：AcousticBrainzの**既存公開データ**。2022年に新規収集が終了しているため、**過去データへの照合率の検証を先に実装**。APIの生存状況、利用条件、MusicBrainz Recording ID、BPM値が実際に取得できるかを実測する。
- Last.fmの曲名だけでは録音バージョンを確定できない。MBID一致を第一優先にし、曲名＋アーティストによる推測照合は`match_confidence`を落とすか人手確認へ回す。
- 保存項目：`track_id`, `bpm` nullable, `provider`, `recording_mbid` nullable, `match_method`, `confidence`, `retrieved_at`, `status` (`matched`/`missing`/`ambiguous`/`error`)。
- 検証レポート：`確認対象曲数 / BPM取得数 / MBID一致数 / 手動確認必要数 / 欠測率`。検証サンプルはユーザー自身が記録済みの曲を利用、API制限・個人情報に注意。
- BPMが取れない場合に0や仮の固定値を入れない。楽曲のテンポは気分や「激しさ」の代替変数とはみなさない。
- 将来、自分で音響分析する場合、音源ファイルの著作権・取得方法・処理権限を確認。**SpotifyのAudio Features APIが必ず使えるという前提を置かない**。

参考：<https://www.last.fm/api/show/track.getTopTags>、<https://www.last.fm/api/show/track.getInfo>、<https://acousticbrainz.org/>、<https://musicbrainz.org/doc/MusicBrainz_API>

---

## 6. P4 — 研究用分析・出力（機能を増やしすぎない）

分析UIは本人／研究者が許可された範囲だけ閲覧できること。基本集計：

- Journey数、参加者数、GPSサンプル数、Scrobble／曲数と欠測率
- 場所カテゴリ／移動・滞在／移動手段別の曲・アーティスト・ジャンル分布
- 時間を単位とする楽曲の切り替わり、同一曲の反復、BPM分布と平均／中央値
- 気分・天気との関連は記録数・時間精度を考慮した探索的分析に留める
- 分母：Journey単位、楽曲単位、推定聴取時間単位の**どれを用いたか必ず明示**。
- GPS精度、欠測、時間結合の`matched / partial / unmatched`等を確認できる。
- 研究用CSVと公開用CSVを分離。公開用には**生の緯度・経度、正確な日時、Last.fmユーザー名、内部ユーザーIDを出さない**。公開前の再識別リスクの確認を必須にする。

---

## 7. DB・API設計上の共通要件

- 新しいSupabase migrationを**追加**し、過去migrationを書き換えない。`ON DELETE CASCADE`やFKの参照方向、既存RLS、インデックス、制約を確認する。
- 既存の`recording_sessions`、`location_samples`、`listening_events`、`tracks`、`track_external_ids`、`journeys`、`join_runs`、`join_results`、`research_consents`を再利用できる範囲で利用。
- 生GPSとの時刻結合は、位置サンプルの`geolocation_recorded_at`と`recorded_at`の意味、既存joinアルゴリズムを確認してから適切な時刻を使用。
- 補助データは取得日時と取得元（自己申告／API／自動推定）、算出・分類アルゴリズムのバージョンを保存。
- 認証済み本人、他人、未認証でAPIの振る舞いをテスト。すべてのservice_role処理でユーザー所有権を検証。
- 新規APIはスキーマ検証・レート制限／キャッシュ・リトライ・冪等性・レスポンスの機微情報の除外を検討。
- Secrets / API keyはサーバーの環境変数のみ。フロントエンドへ公開しない。
- 有料APIや新しい外部契約が必要な場合は、**コード着手前に代替案・費用・取得条件を提示**し、承認なしに課金・契約しない。

---

## 8. 完了条件とテスト

Claude Codeは各フェーズで次を実施する。

1. `pnpm lint`
2. `pnpm typecheck`
3. `pnpm test`
4. `pnpm build`
5. 必要な新規ユニット・API・DB検証テストの追加
6. 既存動作（記録→終了→Scrobble取得→結合→Journey地図表示）が維持されていることの確認
7. iPhone Safariのフォーム入力負担・記録中GPS取得が阻害されていないことの確認方法を記述（実機テストができなければ未実施と明記）
8. 研究用データの権限・公開用加工・削除処理のセキュリティ検証
9. DBマイグレーション前後のデータ保全・ロールバック案
10. README・研究同意文言・環境変数例の更新

**Definition of Done（受入条件）**：
- 本人のJourneyは以前どおり見られ、他人のJourneyを見られない。
- 移動手段は1Journey中に変更でき、時間軸に保存される。
- 気分は任意の開始／終了回答として保存され、欠測と区別できる。
- 天気は観測地点・時刻・提供元・欠測理由を説明できる。
- ジャンルは原タグと変換ルールの出典を追える。
- BPMは出典と照合の信頼度を追え、欠測を0にしない。
- 研究者が再現可能な形で集計条件・分母・欠測率を示せる。
- 研究用生データの公開をデフォルトで行わない。

---

## 9. Claude Codeに最初に実施してほしいこと

**いきなり全フェーズを一括実装しないこと。** まずリポジトリを読んで次を返してください。

1. **現状監査**：既存テーブル・RLS・サービスロール経由のAPI・同意フロー・Journey map-data・Scrobble処理の確認結果。READMEにしかない未実装構想も区別。
2. **設計提案**：P0→P4の変更ファイル、DB migration、APIの入出力、UI遷移、テストを表にまとめる。プライバシー／気象API／BPMの懸念事項を先に報告。
3. **P0の実装**：保護・同意・アクセス制御から着手。公開用加工は初期状態では非公開のプレビューのみ。
4. **P1以降は段階ごとに**：追加仕様の説明→実装→テスト→結果報告。未決の研究上の判断はコードのデフォルトに勝手に埋め込まず、選択肢と推奨案を提示。

### Claude Codeに貼る短い実行プロンプト

```
添付した Music_Walk_Map_Claude_Implementation_Brief_2026-11-28.md を仕様書として、
GitHubリポジトリ furuhashilab/2026gsc_YudaiKato の最新コードを監査してください。

研究のMain RQと既存Journey記録・GPS×Last.fmの時刻結合を維持したまま、
プライバシー（Mapbox Telemetryの考え方を参考）、移動手段、気分、天気、
ジャンル、BPM、研究用分析の機能を段階的に追加したいです。

まず現状分析・P0〜P4の計画・DBスキーマ案・API/画面変更案・テスト計画を出し、
P0（安全性・同意・権限制御）から実装してください。
本番DBへの適用、デプロイ、課金を伴う外部サービスの利用、既存データ削除は
私の明示的な承認を得るまで行わないでください。
各フェーズで lint / typecheck / test / build を確認し、変更点と未解決事項を報告してください。
```

## 10. 根拠となる公開資料（実装前に再確認）

- Mapbox Location Telemetry: <https://www.mapbox.com/telemetry>
- Mapbox Legal FAQ: <https://www.mapbox.com/legal/legal-faq>
- Last.fm Track Tags API: <https://www.last.fm/api/show/track.getTopTags>
- Last.fm Track Info API: <https://www.last.fm/api/show/track.getInfo>
- Last.fm API Terms: <https://www.last.fm/api/tos>
- AcousticBrainz（2022年に新規収集終了、既存API・データの可用性要検証）: <https://acousticbrainz.org/>
- MusicBrainz API: <https://musicbrainz.org/doc/MusicBrainz_API>
- Geolocation API: <https://developer.mozilla.org/en-US/docs/Web/API/Geolocation_API>

**備考**：先生の指摘は会話で共有された要約に基づく。Mapboxのプライバシー手法は参考事例であり、Music Walk Mapのデータがそのまま匿名化されることを保証するものではない。研究倫理・参加者への説明文・データ保存期間などの最終判断は研究者と指導教員が行う。
