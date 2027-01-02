/**
 * 場所の分類の版（docs/analysis-place-genre-plan.md §1.1・§1.4・§1.5）。
 * アプリ（Detail）と分析の抽出スクリプトは、この版の結果だけを読む。
 * 版を上げるときは、結果の表に新しい版の行がそろってから、この値を変える。
 */
export const PLACE_CLASSIFIER_VERSION = "place-v1";
/** 分類に使った OSM データの版（ローカルの DB の osm_import_runs.osm_version と同じ文字列）。 */
export const PLACE_OSM_VERSION = "geofabrik-japan-270101";
/** 帰属表示に書く OSM データの日付。 */
export const PLACE_OSM_DATA_DATE = "2027-01-01";
/** 粗い分類（分析用）のまとめ方の既定の版。 */
export const PLACE_COARSE_VERSION = "place-coarse-v1";
