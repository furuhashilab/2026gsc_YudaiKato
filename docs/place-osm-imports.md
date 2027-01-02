# 場所の分類：OSM データの取り込みの記録

ローカルの DB（`mwm_places`、本人の Mac）に取り込んだ OSM データの記録。
同じ内容が、DB の表 `osm_import_runs` にも入っている。
手順は `scripts/places/README.md`、計画は `docs/analysis-place-genre-plan.md` §1.4。

取り込みをやり直したら、ここに 1 行（と詳細）を足す。消さない。

| 日時（JST） | OSM データの版 | 分類の版 | ファイル | 有効 |
|---|---|---|---|---|
| 2027-01-02 20:36 | `geofabrik-japan-270101` | `place-v1` | `japan-270101.osm.pbf`（全国） | ○ |

## 2027-01-02 全国（run id 3）

- 関東のファイルで代わりに進める必要はなかった。全国のファイルのダウンロードが 1/2 19:49 に終わったため。
- ファイル：`japan-270101.osm.pbf`
  - URL：https://download.geofabrik.de/asia/japan/japan-270101.osm.pbf
  - 大きさ：2,605,045,704 バイト
  - データの日時（`osmosis_replication_timestamp`）：2027-01-01T21:22:00Z
  - md5：`7a79bef2efb7b201738a807f61b5d5ec`。Geofabrik の `.md5` と一致
  - sha256：`2e1d528915f233e63a87d4c722d9ea6ea37aba26493f782d01cee25a7f0cc1e2`
  - 保管場所：作者の Google Drive。取り込み直すときは、ダウンロードしたあと記録の sha256 と照らし合わせる。
    - 2027-01-02 に Drive 上の大きさ（2,605,045,704 バイト）が Mac の中のファイルと一致したことを確かめ、Mac の中の元のファイルを消した。
    - Mac には、`.md5`・`japan.poly`・絞り込んだファイルが残っている。
- 日本の範囲：`japan.poly`
  - URL：https://download.geofabrik.de/asia/japan.poly
  - sha256：`15756ecc52aa6aad3d96071f6909700ed155ddd6b04c6fe94ad0ffa3abcf3146`
- 絞り込んだファイル：335,795,417 バイト（元の約 13%）
- 設定ファイルの sha256
  - `place-v1.lua`：`9a0c03b00403723761d77894e09119fb5cf3b7788176fa3b153b9dd6b187eed5`
  - `02_build_areas.sql`：`d9938d40aac59e76ad6dbb42752aa906ec3b3ec4146a46cf46da7a4e3c1ec27f`
- 道具の版：osmium 1.19.1、osm2pgsql 2.3.1、PostgreSQL 18.7、PostGIS 3.7.1（Homebrew、Apple M2・メモリ 8 GB）
- かかった時間：絞り込み 30 秒、osm2pgsql 137 秒、面の加工 176 秒。確認から有効化までの全体で約 6 分半
- DB の大きさ：1.2 GB（分類用の面 1,612,635 件）
- カテゴリごとの面の数（帯と分割のあとの数）

| カテゴリ | 面の数 |
|---|---:|
| station | 20,872 |
| railway | 126,123 |
| park | 748,091 |
| water | 201,382 |
| education | 32,548 |
| commercial | 42,182 |
| industrial | 37,637 |
| residential | 90,024 |
| major_road | 313,776 |

- 既知の地点のテスト（`scripts/places/sql/test_known_points.sql`）：20 件すべて一致
- 速さ：東京周辺のランダムな点で、1 万件 0.7 秒、5 万件 2.1 秒（1 秒に約 2.4 万件）
