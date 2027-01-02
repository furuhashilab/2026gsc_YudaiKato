import type { SegmentPlaceCategory } from "./categories.ts";

/**
 * 粗い分類（分析用。docs/analysis-place-genre-plan.md §1.5）。
 * 版を変えるときは新しい版を足し、前の版は消さない。アプリの Detail は 9 つのカテゴリのまま表示する。
 */

export type CoarseGroup = {
  code: string;
  labelJa: string;
  categories: readonly SegmentPlaceCategory[];
  /** true なら集計から外し、件数だけを示す（欠測）。 */
  missing: boolean;
};

export type CoarseMap = {
  version: string;
  groups: readonly CoarseGroup[];
};

export const COARSE_MAPS: Record<string, CoarseMap> = {
  "place-coarse-v1": {
    version: "place-coarse-v1",
    groups: [
      { code: "station_railway", labelJa: "駅・線路", categories: ["station", "railway"], missing: false },
      { code: "park_water", labelJa: "公園・水辺", categories: ["park", "water"], missing: false },
      { code: "residential", labelJa: "住宅地", categories: ["residential"], missing: false },
      { code: "commercial", labelJa: "商業地", categories: ["commercial"], missing: false },
      {
        code: "other",
        labelJa: "その他",
        categories: ["education", "industrial", "major_road", "other"],
        missing: false,
      },
      { code: "missing", labelJa: "欠測", categories: ["outside", "no_location"], missing: true },
    ],
  },
};

export function getCoarseMap(version: string): CoarseMap {
  const map = COARSE_MAPS[version];
  if (!map) throw new Error(`unknown coarse map version: ${version}`);
  return map;
}

/** 細かいカテゴリ → 粗い分類のグループ。 */
export function toCoarseGroup(category: SegmentPlaceCategory, version: string): CoarseGroup {
  const group = getCoarseMap(version).groups.find((g) => g.categories.includes(category));
  if (!group) throw new Error(`category not in coarse map ${version}: ${category}`);
  return group;
}

/** 細かいカテゴリごとの割合を、粗い分類ごとの割合にまとめる。 */
export function toCoarseShares(
  shares: Partial<Record<SegmentPlaceCategory, number>>,
  version: string,
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const group of getCoarseMap(version).groups) out[group.code] = 0;
  for (const [category, share] of Object.entries(shares) as [SegmentPlaceCategory, number][]) {
    out[toCoarseGroup(category, version).code] += share;
  }
  return out;
}

/**
 * まとめてから多数決（感度分析用。既定は「多数決 → まとめる」で、toCoarseGroup(主なカテゴリ) を使う）。
 * 同じ割合のときは、対応表で先に書いたグループを採る。割合がすべて 0 なら null。
 */
export function coarseMajorityAfterGrouping(
  shares: Partial<Record<SegmentPlaceCategory, number>>,
  version: string,
): CoarseGroup | null {
  const coarse = toCoarseShares(shares, version);
  let best: CoarseGroup | null = null;
  for (const group of getCoarseMap(version).groups) {
    if (coarse[group.code] > 0 && (best === null || coarse[group.code] > coarse[best.code])) best = group;
  }
  return best;
}
