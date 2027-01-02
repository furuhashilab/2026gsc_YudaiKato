# Music Walk Map — 場所の分類と曲のジャンルの計画（収集開始の前）

- 作成日：2027年1月2日
- 承認：本人（2027-01-02）
- 改訂：2027年1月2日（v2）。場所の分類を全国にし、Mac のローカルの PostGIS で分類して結果だけを Supabase に書く方式（案D）に変えた。Mac での自動実行（launchd）を加えた。
- 期限：2027年1月6日。間に合わない部分はアプリへの表示を見送り、分析はスクリプトで行う。自動実行が間に合わなければ、最初は手動で実行し、あとから自動にする。
- 優先順位：場所の分類 → 曲のジャンル → 表示
- 位置づけ：計画書（docs/music-walk-map-plan-v0.4.md）の §3.2「後回しにするもの」には入っていない、収集前に足す分析の機能。Implementation Brief の P3（ジャンル）と P4（分析・出力）の一部に当たる。

## 共通の方針

- 次のものは変えない。新しい表・関数・処理を足すだけにする。
  - 記録・保存・取り込み・結合の処理
  - 研究データの既存の表（`location_samples`、`listening_events`、`tracks`、`track_external_ids`、`join_runs`、`join_results` など）
- アプリの表示と論文の分析で、同じ分類の仕組みを使う。論文の方法の章で、1つの方法として説明できるようにするため。
  - 分類には、ローカルの PostGIS の関数と、その結果の表を使う。
  - 曲の区間への集計には、`src/lib` の共通の関数を使う。
- 参加者の座標や、個人を特定できる情報を外部のサービスに送らない。
  - OSM のデータは手元でダウンロードし、Mac のローカルの DB に取り込む。
  - 座標はローカルの DB の中でだけ分類する。
  - MusicBrainz には曲・アーティストの MBID だけを送る。
- 開発用 DB で作って確かめてから、本番に入れる。**本番への migration（専用のロールの作成を含む）とデータの書き込みを始める前に、本人に確認する。**

## 決定事項

| # | 日付 | 事項 | 決定 |
|---|---|---|---|
| 1 | 01-02 | MusicBrainz の User-Agent の連絡先 | このプロジェクトの GitHub リポジトリの URL。個人のメールアドレスは使わない。例：`MusicWalkMap-research/0.1 ( https://github.com/furuhashilab/2026gsc_YudaiKato )` |
| 2 | 01-02 | MBID がない曲 | まず MBID だけで進める。曲名・アーティスト名からの照合（ListenBrainz の metadata lookup など）は使わない。1/4 に測る「不明」の割合を見て、必要なら見直す |
| 3 | 01-02 | 粗い分類 | 分析では、9 つの場所のカテゴリをまとめた粗い分類でも集計できるようにする。まとめ方の対応表は版を付けて管理する。アプリの Detail は 9 つのカテゴリのまま表示する（§1.5） |
| 4 | 01-02 | 分類の範囲と方式（案D） | 全国。Geofabrik の全国の抽出を、関東と同じ 2027-01-01 版で使う。分類は本人の Mac のローカルの PostgreSQL + PostGIS（Homebrew。Docker は使わない）で行う。Supabase には OSM のデータを入れず、位置サンプルごとの分類の結果だけを入れる |
| 5 | 01-02 | 実行の方法 | macOS の launchd で毎晩自動で実行する。1 回の実行で、場所の分類・MBID の拾い直し・ジャンルの取得を行う。secret キーは使わず、専用の DB のロールで接続する。パスワードは macOS のキーチェーンに置く（§4） |

## 0. 計画の前提になる確認の結果（2027-01-02、読み取り専用）

| 項目 | 結果 |
|---|---|
| 開発用 DB の MBID の有無 | 再生 167 件のうち、`raw_payload` に `mbid_mapping.recording_mbid` があるのは 9 件（5%）。曲では 36 曲のうち 9 曲（25%）。MBID のない再生は、再生から取り込みまで中央値で約 8 分。MBID のある再生は約 24 時間 |
| 本番（パイロット）の MBID の有無 | 再生 8 件のうち 7 件（曲 8 曲のうち 7 曲） |
| 開発用 DB の記録 | 完了した記録 96 件。位置サンプルは 1 件あたり平均 841 件（中央値 90、最大 3,600）、平均 20 分、1 秒あたり 0.62 件。`location_samples` は 38 MB（1 行あたり約 480 B、索引を含む） |
| Geofabrik の抽出 | 関東 `kanto-270101.osm.pbf` 510 MB、全国 `japan-270101.osm.pbf` 約 2.4 GB。どちらもデータの日付は 2027-01-01T21:22:00Z（`osmosis_replication_timestamp`）。`.md5` と、抽出の範囲の形（`japan.poly`）が公開されている。ライセンスは ODbL 1.0 |
| 関東を絞り込んだ結果（実測） | §1.1 のタグだけにすると 57 MB。形は約 37 万件（way 36.9 万、relation 0.9 万）、点は 614 万 |
| 全国を絞り込んだ結果（実測、1/2 夜） | 2,605,045,704 バイト → 335,795,417 バイト（約 13%）。md5 は Geofabrik の値と一致。詳細は `docs/place-osm-imports.md` |
| Mac | Apple M2、メモリ 8 GB、ディスクの空き約 45 GB（使用率 90%）。FileVault は有効。PostgreSQL 17 は Homebrew で導入済み、PostGIS と osm2pgsql は未導入（1/2 に PostgreSQL 18・PostGIS 3.7・osm2pgsql 2.3・osmium 1.19 を足した。§1.3） |

ListenBrainz の MBID の対応付け（mbid_mapping）は、再生より遅れて付くことがあるとみられる。

- 記録の終了直後の取り込みでは、`raw_payload` に MBID が入らないことがある。
- `listening_events` は追記だけの表で、後から更新しない。
- そのため、ListenBrainz の再生を読み直し、MBID を新しい表に保存する（§2.3）。読み直しは取り込みと同じリクエストで、自動実行の中で行う。
- 本番の割合が高い理由が、曲の違いか、取り込みの時間の違いかは、1/4 に開発用の再生を読み直して確かめる。

---

## 1. 場所の分類（案D：ローカルで分類し、結果だけを Supabase に書く）

### 1.1 カテゴリ（分類の版 `place-v1`）と優先順位

1 つの地点が複数のカテゴリに当たるときは、番号の小さいほうを採る。当たったカテゴリはすべて配列で残し、分析で優先順位を変えて比べられるようにする。

| 優先 | コード | 表示名 | 使う OSM タグ |
|---|---|---|---|
| 1 | `station` | 駅・駅周辺 | `railway=station`・`public_transport=station`（点は半径 150 m、面は面＋30 m）、`railway=platform` |
| 2 | `railway` | 線路上 | `railway=rail/light_rail/monorail` の線の両側 25 m。`subway` は除く（地下では GPS が取れないため） |
| 3 | `park` | 公園・緑地 | `leisure=park/garden/playground`、`landuse=grass/forest/recreation_ground`、`natural=wood/scrub` |
| 4 | `water` | 水辺 | `natural=water`、`waterway=riverbank`、`landuse=reservoir` |
| 5 | `education` | 学校・大学 | `amenity=school/university/college`（面だけ） |
| 6 | `commercial` | 商業地 | `landuse=commercial/retail`、`shop=mall`、`amenity=marketplace` |
| 7 | `industrial` | 工業地 | `landuse=industrial` |
| 8 | `residential` | 住宅地 | `landuse=residential` |
| 9 | `major_road` | 幹線道路沿い | `highway=motorway/trunk/primary` の線の両側 15 m |
| — | `other` | 該当なし（その他） | 日本の範囲の中で、どれにも当たらない |
| — | `outside` | 範囲外 | 日本の範囲（`japan.poly`）の外 |
| — | `no_location` | 位置なし | 曲の区間に位置サンプルがない（集計のときに付く。位置サンプルごとの結果には出ない） |

- 駅周辺を 150 m とする理由：都市部の駅の敷地は広く、ビルの谷間では GPS の誤差が 20〜50 m ある。
- 分析では、100 m と 250 m でも計算し、結果がこの値に左右されないかを確かめる（感度分析）。
- 「日本の範囲」には、Geofabrik が抽出に使った `japan.poly` を使う。
  - OSM データの範囲とちょうど一致するので、「データがない場所（範囲外）」と「データはあるが当たるものがない場所（その他）」を正しく分けられる。
  - この形はローカルの DB の表 `data_extent` に入れる。
- 日本の OSM は `landuse` の付け方にむらがあるため、`other` が多くなる見込み。パイロットの経路で割合を測り、論文に限界として書く。
  - 1/2 の取り込みで確かめたこと：`landuse=residential` は、横浜・札幌の郊外でも、名前の付いた団地などにしか付いていないことが多い。東京周辺のランダムな点では、約 73% が `other` だった（海の上や道路の上も含む）。
  - 1/2 夜に、開発用 DB の実際の経路（本人のアカウントの終了した記録 5 件、位置サンプル 1,464 件、約 2 時間）で測った結果（`scripts/analysis/place-shares.mts`）：
    - `other` は、サンプルの数で 49.3%、時間で 49.4%。記録ごとの `other` は 0〜61%（中央値 58%）。
    - 多いのは `park` 30%、`education` 6%、`station` 5%。`residential` は 0.2% だけだった。
    - 粗い分類では「その他」58%、「公園・水辺」30%、「駅・線路」7.5%、「商業地」4%、「住宅地」0.2%。
    - 位置サンプルがほぼ 5 秒おきのため、数と時間の割合はほぼ同じになる。
    - 住宅地の面がほとんどないため、「その他」の多くは住宅街とみられる。論文では、「その他」を「住宅街などの、OSM に土地利用の面がない場所」と説明し、限界として書く。
- 表にない細かい決まり（トンネルの中の線路・道路を除く、`public_transport=station` は鉄道の駅だけ、海は `other`）は、`scripts/places/README.md` に書いた。

### 1.2 全体の流れ

```
Geofabrik japan-270101.osm.pbf ──(手元でダウンロード)──▶ ローカルの PostGIS（mwm_places）
                                                          │ 分類の関数 mwm_classify_points
本番の Supabase ──(専用ロールで読む：位置サンプルの ID と座標だけ)──▶ 一時表 ──▶ 分類
        ▲                                                                      │
        └────────(専用ロールで書く：ID・カテゴリ・版だけ。座標は書かない)─────────┘
アプリの Detail ／ 分析の抽出スクリプト ──▶ 結果の表 ＋ src/lib/place-category の集計
```

### 1.3 ローカルの DB（本人の Mac）

- 使うもの：PostgreSQL 18、`postgis`・`osm2pgsql`・`osmium-tool`（すべて Homebrew）。DB の名前は `mwm_places`。
  - 1/3 の変更：Homebrew の PostGIS（3.7）は PostgreSQL 18 以降にしか対応していないため、導入済みの 17 ではなく `postgresql@18` を足した。17 には触れず、18 はポート **5433** で動かす。
- 接続：`listen_addresses = 'localhost'`・`port = 5433`（`postgresql.conf` に明記）。外から接続できないことを確かめる。
- DB に置くもの：

| 表 | 内容 |
|---|---|
| `osm_import_runs` | 取り込みの記録：ファイル名、URL、データの日付、md5、sha256、取り出したタグ、分類の版、カテゴリごとの件数、取り込んだ日時 |
| `osm_place_areas` | `category`、`osm_type`、`osm_id`、`geom geometry(Polygon, 4326)`、`import_run_id`。GiST 索引。帯（線路・道路・駅の点）は取り込むときに面にしておく |
| `data_extent` | `japan.poly` の形 |
| `place_categories` | コード、表示名、優先順位 |

- 関数：`mwm_classify_points(ids uuid[], lats float8[], lons float8[])` は、地点ごとに（主なカテゴリ、当たったカテゴリの配列）を返す。
- 分類の SQL（表の定義・取り込みのあとの加工・関数）は、リポジトリの `scripts/places/sql/` に版を付けて置く。Supabase の migration ではない。
- 研究データの座標は、ローカルの DB の表には残さない。1 回の実行の中の一時表（`ON COMMIT DROP`）でだけ扱う（§5）。

### 1.4 取り込みの手順とデータの日付の記録

1. `japan-270101.osm.pbf` と `.md5`、`japan.poly` をダウンロードする。
   - 置き場所はリポジトリの外の `~/Sotsuron/osm-data/japan-270101/`。
   - md5 で確かめ、sha256 も記録する。
2. `osmium tags-filter` で §1.1 のタグだけを取り出す。
3. `osm2pgsql`（flex 出力。Lua の設定を `scripts/places/` に置く）で `mwm_places` に入れる。
4. SQL で、カテゴリを付け、帯の面を作り、簡略化（`ST_SimplifyPreserveTopology` 2〜3 m）・分割（`ST_Subdivide` 頂点 256）して `osm_place_areas` に入れる。
5. 作業用の表を消し、`VACUUM ANALYZE` する。
6. `osm_import_runs` に記録する。OSM データの版は `geofabrik-japan-270101` とし、結果の表の各行にも書く。論文の方法の章にも、データの日付を書く。
7. 既知の地点（駅・公園・住宅地・海上・国外など十数か所）で、期待したカテゴリになるかを確かめるテストを実行する。座標は公開の地図で選んだ場所を使い、参加者の座標は使わない。

### 1.5 粗い分類（分析用。まとめ方の版 `place-coarse-v1`）

5 人×2 週間では、9 つのカテゴリごとの曲の数が少なくなる。そのため、分析では粗い分類でも集計する。アプリの Detail は 9 つのカテゴリのまま表示する。

| 粗い分類 | まとめるカテゴリ |
|---|---|
| 駅・線路 | `station`、`railway` |
| 公園・水辺 | `park`、`water` |
| 住宅地 | `residential` |
| 商業地 | `commercial` |
| その他 | `education`、`industrial`、`major_road`、`other` |
| 欠測（集計から外し、件数を示す） | `outside`、`no_location` |

- まとめ方の対応表は、`src/lib/place-category/coarse-map.ts` に版を付けて置く。
  - 版を変えるときは、新しい版を足し、前の版を消さない。
  - 単体テストで、9 つのカテゴリをすべて、ちょうど 1 回ずつ含むことを確かめる。
- 粗い分類は、細かいカテゴリを決めてからまとめる（多数決 → まとめる）。
  - まとめてから多数決をすると、`station` と `railway` が合わさって順位が変わることがある。
  - 既定は「多数決 → まとめる」。どちらの順で集計したかは、抽出スクリプトの出力に書き出す。
  - 割合の列は、粗い分類ごとにも出す。
- `education` を「その他」にまとめるのは、曲の数の問題に加えて、学校の場所を特定しにくくするため（§3.2）。

### 1.6 Supabase の migration（新しく足すだけ）

`2027010400_place_results_and_automation.sql`（場所の分類の結果と、自動実行のためのもの）

| 表・関数 | 内容 |
|---|---|
| `location_sample_places` | 位置サンプルごとの分類の結果。`location_sample_id`、`session_id`、`category`、`categories text[]`、`classifier_version`、`osm_version`、`classified_at`。主キーは（`location_sample_id`、`classifier_version`、`osm_version`）。`(location_sample_id, session_id)` から `location_samples(id, session_id)` へ `ON DELETE CASCADE`（本人のデータの削除で一緒に消える）。`session_id` に索引 |
| `session_place_classifications` | 記録ごとの分類の済み印。`session_id`、`classifier_version`、`osm_version`、分類した位置サンプルの数、`classified_at`。その記録の位置サンプルの結果と同じトランザクションで書く |
| `automation_runs` | 実行ごとの記録（§4.5）。件数と時刻だけ |
| `mwm_auto_pending_sessions(classifier_version, osm_version)` | 終了した記録のうち、済み印がないもの、または位置サンプルが済み印より増えたものを返す（ID と件数だけ） |
| `mwm_auto_session_samples(session_id)` | その記録の位置サンプルの `id`・`latitude`・`longitude` だけを返す。時刻・精度などは返さない |
| ジャンル用の関数 | §2.3 |
| ロール `mwm_automation` | §4.2 |

- 権限：新しい表は RLS を有効にする。`service_role` と `mwm_automation` に、必要な分だけを許す（§4.2）。
- 読み取りの関数は `SECURITY DEFINER`・`SET search_path = ''` とし、実行の権限を `mwm_automation` だけに与える。
  - 既存の表に、ポリシーや権限を足さずに済ませるため。
  - `PUBLIC`・`anon`・`authenticated` からは `REVOKE` する。
- SQL テスト（`supabase/tests/`）で、次を確かめる。
  - `mwm_automation` が既存の研究データの表を読めず、書けないこと（`has_table_privilege` と、実際の INSERT・UPDATE・DELETE の失敗）。
  - `mwm_automation` が結果の表に書けること。
  - 同じ結果を 2 回書いても、行が増えないこと。
  - 位置サンプルを消すと、結果も消えること。
  - `authenticated`・`anon` から、関数と結果の表を使えないこと。

### 1.7 曲の区間ごとの集計（アプリと分析で共通）

- `src/lib/place-category/aggregate.ts` に、副作用のない関数と単体テストを置く。
- 曲の区間の切り出しは、地図の API と同じ `filterValidMapSamples`・`selectSamplesInSegment` を使う。時刻の基準も同じ（測位時刻、なければ受信時刻）。
- 区間のカテゴリは、時間で重み付けした多数決で決める。
  - 重みは、次の位置サンプルまでの時間。上限は `GPS_TRACK_GAP_MS`（60 秒）。
  - 同じ重みのときは、優先順位が高いほうを採る。
- 返すもの：主なカテゴリ、その割合、カテゴリごとの割合。
- 分析の抽出スクリプトは、`scripts/lib/src-alias-hooks.mjs` を通して同じ関数を使う。
- 論文の分析も、Supabase の結果の表（アプリと同じ行）を読む。感度分析（駅の半径 100 m・250 m）だけは、ローカルで別の分類の版として計算し、結果をローカルに置く。

### 1.8 Detail での表示と ODbL の帰属表示

- 新しい読み取り専用の API `GET /api/journeys/[id]/segment-context` を足す。
  - 持ち主の照合は、ほかの API と同じ。
  - 既存の `map-data` のレスポンスは変えない。
  - 最新の join_run の曲の区間ごとに、場所のカテゴリ・その割合・ジャンルを返す。
  - 読むのは、アプリの今の版（`src/lib/place-category/version.ts` の分類の版と OSM の版）の結果だけ。
- 済み印がない記録では、「場所の分類は準備中」と出す。
  - 分類は毎晩の実行で行うので、記録を終えた直後は準備中になる。
  - 済み印のあとに位置サンプルが増えた記録も、次の実行までは準備中とする。
- Detail（`src/components/journey/JourneyDetailView.tsx`）の曲の一覧に、場所のラベルを付ける（例：「駅・駅周辺 72%」）。
- 曲の一覧の下に、帰属表示を置く。
  - 文言：「場所の分類：© OpenStreetMap contributors（ODbL 1.0、データの日付 2027-01-01）」
  - リンク先：https://www.openstreetmap.org/copyright
  - 地図の右下の表示はタイル（OpenFreeMap）のものなので、それとは別に置く。
- 論文にも同じ URL を書く。
- 分類した表そのものを公開すると、ODbL の継承（同じライセンスでの公開）がかかる。そのため、公開するのは集計の結果だけにする。

---

## 2. 曲のジャンル・タグ

### 2.1 MusicBrainz の利用規約と守り方

- 制限：IP ごとに、平均で 1 秒に 1 回。超えると HTTP 503 で断られる。
- User-Agent：「アプリ名/版 ( 連絡先 )」の形で、連絡先が必要。連絡先はリポジトリの URL（決定事項 1）。
- 認証：読むだけなら、API キーもログインもいらない。非商用の利用は無料。
- ライセンス：
  - ジャンル名そのもの（ジャンルという項目）は CC0。
  - 曲・アーティストに付いたタグとジャンルは補足のデータで、CC BY-NC-SA 3.0。
  - 表示するときは「ジャンル：MusicBrainz（CC BY-NC-SA 3.0）」と書く。
- 送るのは MBID だけ：
  - アーティスト：`/ws/2/artist/{mbid}?inc=genres+tags&fmt=json`
  - 曲：`/ws/2/recording/{mbid}?inc=genres+tags&fmt=json`
- リクエストの間を 1.1 秒以上あける。503 のときは待ってからやり直す。

### 2.2 取得のタイミング

毎晩の自動実行（§4）の中で、場所の分類のあとに行う。曲を取り込んだときには取得しない。

- 取り込みのときに取得しない理由：
  - Vercel は IP をほかの利用者と共有するため、1 秒に 1 回の制限を守れるとは限らない。
  - 取り込みの処理は変えない方針。
  - 取り込みの直後には、MBID が付いていないことがある（§0）。
- 順番：
  1. MBID の拾い直し：ListenBrainz の再生を、取り込みと同じ時間の範囲で読み直し、MBID を `listen_mbid_mappings` に保存する。
  2. ジャンルの取得：MusicBrainz から、まだ取得していない曲とアーティストを取る。
- アーティストの結果は使い回すので、同じアーティストを何度も問い合わせない。
- 1 回の実行の上限時間（例：30 分）を決め、残りは次の晩に回す。
- 量の見込み：
  - 収集の全体で、曲 500〜800、アーティスト 300 程度、約 1,000 回のリクエスト。
  - 毎晩の増える分は、100 回以下。

### 2.3 新しい表と関数（`2027010500_track_genres.sql`）

| 表・関数 | 内容 |
|---|---|
| `listen_mbid_mappings` | 再生ごとに後から拾った MBID。`listening_event_id`（`ON DELETE CASCADE`）、曲の MBID、アーティストの MBID の配列、取得元（`listenbrainz_refetch`）、取得日時 |
| `mb_artist_lookups` | アーティストごと。ジャンル・タグ（`name`・`count`）の元の JSON、状態、取得日時 |
| `track_mb_lookups` | 曲ごと。`track_id`、使った曲の MBID、アーティストの MBID、状態（`ok` / `no_mbid` / `not_found` / `error`）、曲のジャンル・タグの元の JSON、取得日時 |
| `genre_group_map` | 対応表の版、MusicBrainz のジャンル名、大きなジャンル |
| `track_genre_groups`（ビュー） | 曲ごとの大きなジャンル、どの段階から取ったか（`recording` / `artist` / `none`）、当たった大きなジャンルの配列 |
| `mwm_auto_listens_needing_mbid()` | MBID がまだない再生の ID、その記録の取り込みの時間の範囲、ListenBrainz のユーザー名 |
| `mwm_auto_tracks_needing_genre()` | ジャンルをまだ取得していない曲の ID、曲の MBID、アーティストの MBID |

- MBID は、次の順に探す。
  1. `raw_payload` の `mbid_mapping`
  2. `track_external_ids`
  3. `listen_mbid_mappings`
- ListenBrainz のユーザー名は、今の取り込みと同じく ListenBrainz にだけ送る。ログには書かない。
- 権限は場所の表と同じにする（`service_role` と、必要な分だけの `mwm_automation`）。

### 2.4 大きなジャンルへの対応（版 `genre-v1`）

大きなジャンル：J-Pop、アニメ・ゲーム・ボカロ、ロック、ヒップホップ・R&B、エレクトロニック・ダンス、K-Pop、ポップ（洋楽）、ジャズ・クラシック・サウンドトラック、その他、不明。

- 決め方：
  1. 曲のジャンルがあれば、それを使う。
  2. なければ、アーティストのジャンルを使う。
  3. どちらを使ったかを、列に残す。
- 複数あるときは、票（`count`）が最も多いジャンルを主なジャンルにする。
- 次の曲は「不明」とする。
  - MBID がない曲
  - 取得できなかった曲
  - ジャンルが付いていない曲
- 割合を出すときは、分母と「不明」の割合を必ず示す。
- タグ（ジャンルの一覧にないもの）は保存するが、v1 の対応には使わない。

### 2.5 取れない曲の割合の見込み

| 項目 | 見込み | 根拠 |
|---|---|---|
| MBID がない曲 | 読み直したあとで 10〜30% | 開発用 75%（取り込みが早いものが多い）、パイロット 1/8 |
| MBID はあるがジャンルがない曲 | 曲のジャンルだけでは 50〜70%。アーティストのジャンルも使えば 20〜40% | 推測。邦楽は曲のジャンルが少ない見込み |
| 「不明」（全体） | 30〜50% | 上の 2 つの合計の見込み |

1/4 に、開発用とパイロットの曲で実際に測る。測った結果をこの表に書き足し、論文の欠測の説明に使う。割合が高ければ、決定事項 2（曲名からの照合を使わない）を見直す。

### 2.6 表示の案

- **Detail：** 曲の行に大きなジャンルのラベルを付ける（例：「J-Pop」）。アーティストのジャンルで決めたときは「アーティストから」と添える。出典も表示する。
- **Library：** 記録ごとに、最も多いジャンルのラベルを付ける。まとめて数える API が要るため、優先順位は最後。

---

## 3. 曲の区間ごとの分析の表

### 3.1 抽出スクリプト（`scripts/analysis/export-segments.mts`）

- 1 行は、最新の join_run の `join_results` の 1 件。
- 対象は `analysis_eligible_journeys` のうち、収集開始の時刻（production-changes-log）以降に始まった記録。

| 分類 | 列 |
|---|---|
| 識別 | 参加者の仮名（P01…）、記録の仮名（J001…）、記録の中の曲の順番 |
| 曲 | 曲のキー、アーティスト、大きなジャンル、どの段階から取ったか、元のジャンル、ジャンルの対応の版 |
| 時間 | 曲の区間の長さ、時間帯（早朝・朝・昼・夕・夜・深夜）、曜日、平日か休日か（研究用の出力だけ日付も） |
| 移動手段 | `transport_segments` と最も長く重なる手段と、その割合 |
| 速度 | 区間の `speed_mps` の中央値と 85 パーセンタイル、欠測の割合 |
| 場所 | 主なカテゴリとその割合、カテゴリごとの割合、粗い分類とその割合（§1.5）、分類の版、粗い分類の版 |
| 気分 | 開始時、終了時、その曲をふり返った気分 |
| 天気 | 開始時・終了時の `weather_main`、気温、雨の量 |
| 質 | `match_status`、位置サンプルの数、GPS の精度の中央値 |

### 3.2 研究用の加工（Clipping・仮名化）との関係

- **座標は出力しない。** 場所はカテゴリだけを出す。緯度・経度の列は作らない。
- **Clipping：** 記録の始点・終点から半径 200 m（仮の値）の中の位置サンプルは、場所と速度の計算から外すオプションを付ける。区間のすべてがその中に入る曲は、場所を `clipped` とする。自宅が「住宅地」、学校が「学校・大学」として残るのを避けるため。ただし、Clipping だけで匿名になったとは扱わない（Implementation Brief §2.2 の 4）。
- **Clipping の計算の場所：** 結果の表には座標がないため、始点・終点からの距離はローカルで計算する。
  - 抽出スクリプトは、本番を読み取り専用で読む（`scripts/prod-readonly/` と同じ方式で、GET だけ）。
  - 座標はメモリの上でだけ使い、ファイルには書かない。
  - 速度（`speed_mps`）や移動手段などの、既存の表の列も同じ方式で読む。
  - 抽出スクリプトは研究者が手で実行するもので、自動実行の専用のロールは使わない。
- **仮名化：** 参加者と記録の仮名は、登録の順・開始の順に振る。本当の ID との対応表は別のファイルに置き、リポジトリに入れない。
- **出力は 2 つに分ける。**
  - 研究用（非公開）：日付・アーティストを含む。
  - 公開用：日付を消す。場所は粗い分類だけにする（`education` は「その他」にまとまる）。数の少ないアーティストは「その他」にまとめる。

---

## 4. Mac での自動実行（launchd）

### 4.1 1 回の実行で行うこと

`scripts/automation/nightly.mts`（1 つのコマンド）が、次の順に行う。

1. 前の確認をする。
   - ローカルの PostgreSQL が動いているか（`pg_isready`）。
   - 接続先が正しいか（§4.3）。
   - 同時に 2 つ動いていないか（ロックのファイル）。
2. 場所の分類をする。
   1. `mwm_auto_pending_sessions` で、まだ分類していない記録を得る。
   2. 記録ごとに、次を行う。
      - 位置サンプルの ID と座標を読み、ローカルの一時表に入れる。
      - `mwm_classify_points` で分類する。
      - 結果と済み印を、Supabase に 1 つのトランザクションで書く。
3. MBID を拾い直す（§2.2）。
4. ジャンルを取る（§2.2。1 秒に 1 回の制限を守り、上限時間で打ち切る）。
5. 実行の記録を残す（§4.5）。

- 場所の分類が失敗しても、3 と 4 は行う。3 と 4 が失敗しても、分類の結果は残る。
- 手動での実行にも同じコマンドを使い、オプションで切り替える。

| オプション | 意味 |
|---|---|
| `--target=dev` / `--target=prod` | 接続先。どちらかを必ず指定する |
| （なし） | 確認モード。対象の記録の数・位置サンプルの数・取得する曲の数だけを出し、何も書かない |
| `--execute` | 書き込む |
| `--only=places,mbid,genres` | 行う処理を選ぶ |
| `--verify-all` | 収集の終わりの確認（§4.7） |

### 4.2 専用の DB のロール（secret キーは使わない）

- ロール `mwm_automation` を migration で作る（§1.6）。
  - migration では `NOLOGIN` で作り、パスワードは書かない。
  - 本番に入れる前に、本人に確認する。
- ログインできるようにする作業（`ALTER ROLE mwm_automation LOGIN PASSWORD '...'`）は、本人が Supabase の SQL Editor で行う。
  - パスワードはその場で作り、すぐにキーチェーンに入れる（§4.4）。
  - パスワードはリポジトリ・ファイル・ログに残さない。
- 許すこと：

| 対象 | 権限 |
|---|---|
| `mwm_auto_*` の関数 | 実行（読み取りは、すべてこの関数を通す。既存の表に直接の権限は与えない） |
| `location_sample_places` | INSERT（`ON CONFLICT DO NOTHING` だけを使う。UPDATE・DELETE は許さない） |
| `session_place_classifications` | SELECT、INSERT、UPDATE（件数と日時の列だけ） |
| `listen_mbid_mappings`・`mb_artist_lookups`・`track_mb_lookups` | SELECT、INSERT（取得に失敗した行のやり直しのため、状態と結果の列だけ UPDATE） |
| `automation_runs` | INSERT |
| 研究データの既存の表 | なし（読み取りも書き込みもできない） |

- `BYPASSRLS` は与えない。新しい表の RLS のポリシーで、このロールに必要な操作だけを許す。
- 接続：
  - Supabase の接続プール（Supavisor、session モード）に、ユーザー名 `mwm_automation.<プロジェクトの ref>` で接続する。無料プランの直接の接続は IPv6 だけのため。
  - TLS は `sslmode=verify-full`（Supabase の CA 証明書）。
  - 接続に使う Node の `pg` を devDependencies に足す。
- 開発用 DB にも同じロールを作り、先に開発用で確かめる。

### 4.3 接続先の確認

- 接続先ごとの、秘密でない設定（プロジェクトの ref、接続プールのホスト）は、`~/.config/mwm-automation/targets.json` に置く。リポジトリには入れない。
- 実行の前に、次を確かめる。どれか 1 つでも合わなければ、何も書かずに止める。
  - `--target` の ref が、`targets.json` の ref と同じか。
  - 開発用と本番の ref が違うか（`scripts/check-supabase-target.mts` と同じ考え方）。
  - 接続したあとの `current_user` が `mwm_automation` か。
  - 本番の場合、`--execute` が付いているか（付いていなければ、確認モードで終える）。
- launchd からは、`--target=prod --execute` を付けて実行する。

### 4.4 パスワードの置き場所（macOS のキーチェーン）

- 保存：`security add-generic-password -s mwm-automation-prod -a mwm_automation -w`（パスワードは対話で入力し、コマンドの履歴に残さない）。開発用は `mwm-automation-dev` とする。
- 読み出し：スクリプトは、実行のたびに `security find-generic-password -s mwm-automation-prod -w` で読み、環境変数やファイルには書かない。
- launchd のジョブは、ログインしている本人のセッション（LaunchAgent）で動くため、ログインのキーチェーンを読める。
  - 初回の読み出しで出る許可のダイアログで、「常に許可」を選ぶ。
  - キーチェーンがロックされていて読めないときは、失敗として記録し、通知する（§4.5）。

### 4.5 冪等性と実行の記録

- 何度実行しても、結果は増えず、変わらない。
  - 結果の主キーは（位置サンプル、分類の版、OSM の版）。書き込みは `ON CONFLICT DO NOTHING`。
  - 済み印があり、位置サンプルの数も同じ記録は飛ばす。
  - 済み印のあとで位置サンプルが増えた記録は、まだ結果がない位置サンプルだけを分類し、済み印の件数を更新する。
  - 分類の版か OSM の版を変えたときは、新しい版として別の行を書く。前の版の行は消さない。
  - ジャンルは、状態が `ok`・`no_mbid`・`not_found` の曲を飛ばし、`error` だけをやり直す。
- 実行ごとに、1 行の記録を 2 か所に残す。

| 置き場所 | 内容 |
|---|---|
| ローカルの `~/Library/Logs/mwm-automation/runs.jsonl` | 開始・終了の時刻、接続先（dev / prod）、処理した記録の数、書き込んだ件数（場所・MBID・ジャンル）、飛ばした数、失敗の件数、エラーの種類 |
| Supabase の `automation_runs` | 同じ内容 |

- ログに書かないもの：座標、曲名、アーティスト名、ListenBrainz のユーザー名、ユーザーの ID、パスワード。記録の ID も書かない（件数だけ）。
- 失敗が 2 回続いたら、macOS の通知で知らせる（`osascript -e 'display notification ...'`）。
  - 続けて失敗した回数は、ローカルの状態のファイルに置く。
  - 接続できない・キーチェーンを読めないといった設定の問題は、1 回目から通知する。

### 4.6 launchd の設定

- `~/Library/LaunchAgents/local.mwm-automation.nightly.plist`
  - `StartCalendarInterval`：毎日 02:30。
  - Mac がスリープしていて時刻を過ぎたときは、launchd が次に起きたときに 1 回だけ実行する。
  - 電源が切れていたときは実行されず、次の晩に回る。毎晩の実行は、まだ分類していないものを全部拾うので、1 晩ぬけても漏れは残らない。
  - 出力の先：`~/Library/Logs/mwm-automation/`。
- 実行するのは、包み込みのスクリプト `scripts/automation/nightly.sh` で、`node` と `pnpm` のパスを明示する。
- ローカルの PostgreSQL は、`brew services start postgresql@18` で常に起動しておく。
- 登録：`launchctl bootstrap gui/$(id -u) <plist>`。止めるとき：`launchctl bootout gui/$(id -u) <plist>`。
- 自動実行を本番で動かし始めた日時と、止めた日時は、`docs/production-changes-log.md` に記録する。
  - 毎晩の実行は `automation_runs` に残るので、changes-log には書かない。
  - 手動でまとめて実行したときと、版を変えたときは、changes-log に 1 行書く。

### 4.7 収集の終わりの確認

自動実行とは別に、収集の終わりに手動で 1 回実行する（`--target=prod --execute --verify-all`）。

- 終了したすべての記録に、済み印があるか。
- 済み印の件数が、位置サンプルの数と同じか。
- 再生ごとに MBID を探したか。
- 曲ごとにジャンルを取得したか（状態ごとの件数）。
- 結果を changes-log に書く。

## 5. ローカルの DB での研究データの扱い

研究データの座標（本番の位置サンプル）を、本人の Mac で扱うことになる。次を守る。

- ローカルの DB の表には、座標を残さない。
  - 座標は、実行の中の一時表（`ON COMMIT DROP`）に入れ、分類が終わったら消える。
  - ただし、PostgreSQL の WAL や一時ファイルには、一時的に残ることがある。そのため、ディスクの暗号化は必須とする。
- FileVault が有効かを確かめる。
  - `fdesetup status` が `FileVault is On.` を返すこと（2027-01-02 に確認済み）。
  - 自動実行のスクリプトも、実行のたびに確かめる。無効なら、何も読まずに止めて通知する。
- Time Machine：
  - PostgreSQL のデータのフォルダ（`/opt/homebrew/var/postgresql@18`。1/2 に除外済み）を、`tmutil addexclusion` でバックアップから外す。
  - バックアップの先が暗号化されていない場合に、WAL が残らないようにするため。
- PostgreSQL のログ：
  - `log_statement = 'none'` にする。
  - `log_min_duration_statement` は無効にする。
  - エラーのときに、座標を含む値がログに出ないようにする。
- スクリプトは、座標・曲名・ユーザー名を、標準出力・ログ・エラーのメッセージに出さない。エラーは種類だけを書く。
- 卒論のあと（または指導教員と決めた保管期間のあと）に消す手順：
  1. 自動実行を止める：`launchctl bootout gui/$(id -u) ~/Library/LaunchAgents/local.mwm-automation.nightly.plist` のあと、plist を消す。
  2. Supabase のロールを無効にする：`ALTER ROLE mwm_automation NOLOGIN`。
     - あとで、ロールを消す migration を足す。
     - 本番の変更なので、本人が確認してから行う。
  3. キーチェーンから消す：`security delete-generic-password -s mwm-automation-prod`（dev も同じ）。
  4. ローカルの DB を消す：`dropdb mwm_places`。PostgreSQL を使わないなら、`brew services stop postgresql@18` のあと、データのフォルダも消す。
  5. OSM のファイル（`~/Sotsuron/osm-data/`）、ログ（`~/Library/Logs/mwm-automation/`）、`~/.config/mwm-automation/` を消す。
  6. ローカルのスナップショットを確かめる：`tmutil listlocalsnapshots /` で残っていれば、`tmutil deletelocalsnapshots` で消す。
  7. 消した日を記録する。
- Supabase の結果の表は、研究データと同じ保管期間の扱いにする。

## 6. 見積もり

| 項目 | 見積もり | 根拠 |
|---|---|---|
| 全国のデータ | 元のファイル 2.6 GB（2,605,045,704 バイト）、絞り込んだあと **336 MB（実測、13%）** | 見込みは 300〜450 MB（関東の 11% から推定）だった |
| ローカルへの取り込みの時間 | **実測 約 6 分半**（確認 13 秒、絞り込み 30 秒、osm2pgsql 137 秒、面の加工 176 秒、有効化と `VACUUM ANALYZE` 約 40 秒）。ダウンロードは別で、全国は約 3 時間 40 分かかった | 見込みは 1〜1.5 時間だった。M2・メモリ 8 GB、osm2pgsql は slim モード・キャッシュ 1.5 GB・4 プロセス。`import.sh` で毎回同じ手順をやり直せる |
| Mac の空き容量 | 取り込んだあとの DB は **1.2 GB**（分類用の面 161 万件と索引）。作業中の最大は、生の表（0.9 GB）と面の表が同時にある間で約 2.5 GB。OSM のファイルは 2.7 GB（元 2.4 GiB＋絞り込み 0.3 GB）。1/2 夜の空きは 28 GB | 計画を書いたときの空きは 45 GB。ダウンロードと道具の導入で減った。ディスクの使用率が 94% と高いので、元のファイルは消してもよい（md5 と sha256 は記録に残り、同じ URL から取り直せる） |
| Supabase の結果の表（5 人×2 週間） | 10〜40 MB（多めに見て 60 MB）。無料プランの 500 MB に対して余裕がある | 位置サンプル：開発用の平均は 1 記録 841 件（0.62 件/秒、20 分）。1 人 1 日 1〜2 記録・20〜40 分なら、合計 5 万〜20 万件。1 行は、索引を含めて約 200 B（UUID 2 つ、カテゴリ、配列、版の文字列 2 つ）。`location_samples`（1 行約 480 B）の半分以下。**開発用の実測**：80,724 行で 18 MB（1 行あたり約 225 B、索引を含む） |
| 1 回の自動実行の時間 | 毎晩 2〜5 分。初回（パイロットを含む全件）は 10〜20 分 | 毎晩の増える分：位置サンプル 0.5 万〜1.5 万件。読み取り 数秒、分類は **実測で 1 秒に約 2.4 万件**（5 万件 2.1 秒）なので 1 秒以下、書き込み 1,000 件ずつで 10〜20 秒。ジャンルは 100 回以下のリクエストで、1 回 1.1 秒なので 2 分以下。**開発用の実測**：初回（97 記録・80,724 件）2 分 43 秒、2 回目（対象なし）1.5 秒。開発用の DB はムンバイにあり、時間の多くは記録ごとの往復。本番（東京）ではもっと短い見込み |

## 7. 作業の分担と日程

| 日 | 作業 | 完了の目安 |
|---|---|---|
| 1/2 | 計画の承認と改訂（v2）。関東のファイルのダウンロードと、絞り込んだ大きさの測定（済み）。全国のファイルのダウンロード（回線が遅く、1/3 まで続く） | 関東の実測の値が §0 に入る（済み） |
| 1/3（1/2 夜に前倒しで済み） | **ローカルの分類**：全国のファイルの md5 の確認と、絞り込んだ大きさの測定。PostGIS・osm2pgsql の導入、全国の取り込み、`data_extent`、分類の関数、既知の地点のテスト、速さの測定。`aggregate.ts` と `coarse-map.ts` と単体テスト | ローカルで、決めた地点を期待どおりに分類できる。§6 の取り込みの時間に実測の値が入る |
| 1/4（1/2 夜に場所の分類の分だけ前倒しで済み。ロール・ジャンルは残り） | **Supabase 側と手動の実行**：migration（結果の表・済み印・`automation_runs`・専用のロール・読み取りの関数・ジャンルの表）を開発用に入れ、SQL テスト。`nightly.mts` の場所の分類（確認モード・`--execute`・接続先の確認・キーチェーン）。MBID の拾い直しとジャンルの取得。開発用で「不明」の割合を測る | 開発用で、手動の実行で結果が書け、2 回目の実行で何も増えない。§2.5 に実測の値が入る |
| 1/5 | **表示**：`segment-context` の API、Detail の場所のラベル・「準備中」・帰属表示。e2e で、記録の流れと DB が変わらないことを確かめる | 開発用の Preview の Detail に場所が出る |
| 1/6 | **本人の確認のあとで**、本番に migration を入れる。本人がロールのパスワードを設定してキーチェーンに入れ、本番で手動の実行（確認モード → `--execute`）をする。main へのマージ、changes-log への記録、本番の Detail の確認 | 収集開始の前に、本番の結果の表が埋まる |
| 1/7〜1/9 | **自動実行**：launchd の plist、包み込みのスクリプト、ロック、通知、FileVault の確認。開発用で数晩動かしたあと、本人の確認のうえで本番に切り替え、開始の日時を changes-log に書く | 毎晩の実行が `automation_runs` に残り、失敗の通知が届くことを確かめる |

見込み（1/6 まで）：

| 作業 | 見込み |
|---|---|
| ローカルの分類、Supabase の結果の表、手動の実行で本番の結果を埋めること | 間に合う見込みが高い |
| ジャンルの取得と保存（手動の実行で） | 間に合う見込みが高い |
| Detail の場所の表示と「準備中」 | ぎりぎり |
| Detail のジャンルの表示と Library | 見送る可能性が高い |
| launchd の自動実行 | 1/6 には間に合わない。1/6 からは毎晩（または 2〜3 日ごとに）手動で実行し、1/7〜1/9 に自動にする |
| 分析の抽出スクリプト | 画面に関わらないので、収集中に作っても間に合う |

- 表示が 1/6 に間に合わないときは、分析をスクリプトで行う。
- 収集開始の後でも、閲覧だけの画面は、changes-log に記録したうえで出してよい（plan-v0.4 §6）。自動実行も、研究データの既存の表を変えず、記録の流れにも関わらないので、同じ扱いとする。
