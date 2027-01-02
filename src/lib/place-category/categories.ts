/**
 * 場所のカテゴリ（分類の版 place-v1。docs/analysis-place-genre-plan.md §1.1）。
 * ローカルの DB の place_categories と同じ内容・同じ優先順位にする。
 */

/** OSM の面に当たるカテゴリ。配列の順が優先順位（先頭がいちばん高い）。 */
export const OSM_PLACE_CATEGORIES = [
  "station",
  "railway",
  "park",
  "water",
  "education",
  "commercial",
  "industrial",
  "residential",
  "major_road",
] as const;

export type OsmPlaceCategory = (typeof OSM_PLACE_CATEGORIES)[number];

/** 位置サンプルごとの結果に出るカテゴリ。 */
export type SamplePlaceCategory = OsmPlaceCategory | "other" | "outside";

/** 曲の区間の集計に出るカテゴリ（位置サンプルがない区間は no_location）。 */
export type SegmentPlaceCategory = SamplePlaceCategory | "no_location";

/** 同じ重みのときに採る順（OSM のカテゴリ → その他 → 範囲外）。 */
export const SAMPLE_PLACE_CATEGORY_ORDER: readonly SamplePlaceCategory[] = [
  ...OSM_PLACE_CATEGORIES,
  "other",
  "outside",
];

export const PLACE_CATEGORY_LABELS_JA: Record<SegmentPlaceCategory, string> = {
  station: "駅・駅周辺",
  railway: "線路上",
  park: "公園・緑地",
  water: "水辺",
  education: "学校・大学",
  commercial: "商業地",
  industrial: "工業地",
  residential: "住宅地",
  major_road: "幹線道路沿い",
  other: "該当なし（その他）",
  outside: "範囲外",
  no_location: "位置なし",
};

const SAMPLE_CATEGORY_SET = new Set<string>(SAMPLE_PLACE_CATEGORY_ORDER);

export function isSamplePlaceCategory(value: unknown): value is SamplePlaceCategory {
  return typeof value === "string" && SAMPLE_CATEGORY_SET.has(value);
}
