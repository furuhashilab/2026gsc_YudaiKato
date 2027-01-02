# 場所の分類（ローカルの PostGIS）

計画：`docs/analysis-place-genre-plan.md` §1・§5。取り込みの記録：`docs/place-osm-imports.md`。

ここにあるものは、本人の Mac のローカルの DB（`mwm_places`）だけで使う。Supabase の migration ではない。
OSM のデータは Supabase に入れない。外部のサービスに座標を送らない（Overpass API なども使わない）。

## ファイル

| ファイル | 内容 |
|---|---|
| `osm-filter.txt` | `osmium tags-filter` で取り出すタグ（分類の版 `place-v1`） |
| `place-v1.lua` | osm2pgsql（flex）の設定。生の表 `osm_raw` に、カテゴリと形を書く |
| `poly-to-wkt.mjs` | `japan.poly` を WKT に変える |
| `import.sh` | 取り込みの全体（確認 → 絞り込み → osm2pgsql → 記録 → 面の加工 → 有効化 → テスト） |
| `sql/01_schema.sql` | 表の定義（`place_categories`・`osm_import_runs`・`data_extent`・`osm_place_areas`） |
| `sql/02_build_areas.sql` | 帯を作り、簡略化・分割して `osm_place_areas` に入れる |
| `sql/03_classify.sql` | 分類の関数 `mwm_classify_points`・`mwm_active_versions` |
| `sql/test_known_points.sql` | 既知の地点のテスト（公開の地図で選んだ地点。参加者の座標は使わない） |
| `sql/bench.sql` | 速さの測定（ランダムな点） |

## 準備（1 回だけ。2027-01-02 に済み）

```sh
brew install postgresql@18 postgis osm2pgsql osmium-tool
# /opt/homebrew/var/postgresql@18/postgresql.conf に以下を足す（17 とぶつからないよう 5433）
#   port = 5433
#   listen_addresses = 'localhost'
#   log_statement = 'none'
#   log_min_duration_statement = -1
#   log_min_error_statement = panic
brew services start postgresql@18
createdb -p 5433 mwm_places
tmutil addexclusion /opt/homebrew/var/postgresql@18   # Time Machine から外す
fdesetup status                                       # FileVault is On. であること
```

## 取り込み

データは、リポジトリの外の `~/Sotsuron/osm-data/<名前>/` に置く。置くものは、`.osm.pbf`、Geofabrik の `.md5`、`japan.poly` の 3 つ。

```sh
D=~/Sotsuron/osm-data/japan-270101
B=https://download.geofabrik.de/asia/japan
curl -fO --output-dir $D $B/japan-270101.osm.pbf
curl -fO --output-dir $D $B/japan-270101.osm.pbf.md5
curl -fL -o $D/japan.poly https://download.geofabrik.de/asia/japan.poly

scripts/places/import.sh $D japan-270101.osm.pbf geofabrik-japan-270101 \
  $B/japan-270101.osm.pbf https://download.geofabrik.de/asia/japan.poly "メモ"
```

- md5 が Geofabrik の値と合わなければ、何もせずに止まる。
- 新しい取り込みは、テストの前に有効になる。前の取り込みの面は消え、記録（`osm_import_runs` の行）は残る。
- テストが失敗したら、その取り込みは使わない。原因を直して、もう一度取り込む。
- 終わったら、`docs/place-osm-imports.md` に記録を足す。

## テストと速さ

```sh
psql -p 5433 -d mwm_places -v ON_ERROR_STOP=1 -f scripts/places/sql/test_known_points.sql
psql -p 5433 -d mwm_places -v n=10000 -f scripts/places/sql/bench.sql
```

## 分類の決まり（place-v1）の補足

計画の §1.1 の表のほかに、次のように決めた。

- 駅
  - `public_transport=station` は、鉄道の駅だけを数える。条件は、`railway=*` があるか、`train/subway/light_rail/monorail/tram=yes` のどれかがあること。
  - バスターミナルは数えない。
- トンネルの中の線路・幹線道路（`tunnel=yes/building_passage/covered`）は除く。
  - 地上を歩く人は、その線路や道路の「上」にはいないため。
  - 地下鉄は、計画どおり、もともと対象にしていない。
- 海
  - OSM では、海は面ではなく海岸線で表される。そのため、海の上は `other` になる。
  - 歩行の記録では、ほとんど出ない見込み。
