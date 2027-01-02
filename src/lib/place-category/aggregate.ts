import { GPS_TRACK_GAP_MS, effectiveSampleTimeMs, selectSamplesInSegment } from "../journey-map/journey-map-data.ts";
import type { MapLocationSample } from "../journey-map/journey-map-data.ts";
import { SAMPLE_PLACE_CATEGORY_ORDER } from "./categories.ts";
import type { SamplePlaceCategory, SegmentPlaceCategory } from "./categories.ts";

/**
 * 曲の区間ごとの場所のカテゴリの集計（docs/analysis-place-genre-plan.md §1.7）。
 * アプリ（Detail）と分析の抽出スクリプトで同じ関数を使う。副作用はない。
 *
 * - 区間の切り出しは、地図の API と同じ selectSamplesInSegment（同じ検証・時刻の基準・並び順、半開区間）。
 * - 重みは、次の位置サンプルまでの時間（区間の最後のサンプルは区間の終わりまで）。上限は GPS_TRACK_GAP_MS。
 * - 主なカテゴリは重みの合計がいちばん大きいもの。同じ重みなら優先順位が高いほう。
 * - 分類の結果がまだないサンプルは集計から外し、その数を返す。
 */

export type SegmentPlaceSummary = {
  /** 主なカテゴリ。位置サンプルがなければ no_location。サンプルはあるが結果が 1 つもなければ null（準備中）。 */
  category: SegmentPlaceCategory | null;
  /** 主なカテゴリの割合（0〜1）。category が no_location・null なら null。 */
  share: number | null;
  /** カテゴリごとの割合（結果のあるサンプルの重みの合計に対して）。 */
  shares: Partial<Record<SamplePlaceCategory, number>>;
  /**
   * カテゴリごとの重みの合計（ミリ秒）。記録や区間をまたいで時間を足し合わせるときに使う。
   * 重みがすべて 0 でサンプルの数で数えたときは空（weightedByCount が true）。
   */
  weightsMs: Partial<Record<SamplePlaceCategory, number>>;
  /** 重みがすべて 0 のため、サンプルの数で多数決をしたか。 */
  weightedByCount: boolean;
  /** 区間に入った、検証を通った位置サンプルの数。 */
  sampleCount: number;
  /** そのうち分類の結果がなかったサンプルの数。 */
  unclassifiedSampleCount: number;
};

export type AggregateSegmentPlaceInput<T extends MapLocationSample> = {
  /** 記録のすべての位置サンプル（区間の切り出しはこの関数の中で行う）。 */
  samples: T[];
  startedAtMs: number;
  endedAtMs: number;
  /** 位置サンプルの ID → 分類の結果の主なカテゴリ。 */
  placeBySampleId: ReadonlyMap<string, SamplePlaceCategory>;
};

export function aggregateSegmentPlace<T extends MapLocationSample>(
  input: AggregateSegmentPlaceInput<T>,
): SegmentPlaceSummary {
  const inSegment = selectSamplesInSegment(input.samples, input.startedAtMs, input.endedAtMs);
  if (inSegment.length === 0) {
    return {
      category: "no_location",
      share: null,
      shares: {},
      weightsMs: {},
      weightedByCount: false,
      sampleCount: 0,
      unclassifiedSampleCount: 0,
    };
  }

  const times = inSegment.map((sample) => effectiveSampleTimeMs(sample));
  const weights = new Map<SamplePlaceCategory, number>();
  let unclassified = 0;
  let total = 0;
  const classified: { category: SamplePlaceCategory; weight: number }[] = [];

  for (let i = 0; i < inSegment.length; i++) {
    const category = input.placeBySampleId.get(inSegment[i].id);
    if (category === undefined) {
      unclassified++;
      continue;
    }
    const next = i + 1 < inSegment.length ? times[i + 1] : input.endedAtMs;
    const weight = Math.min(Math.max(next - times[i], 0), GPS_TRACK_GAP_MS);
    classified.push({ category, weight });
    total += weight;
  }

  if (classified.length === 0) {
    return {
      category: null,
      share: null,
      shares: {},
      weightsMs: {},
      weightedByCount: false,
      sampleCount: inSegment.length,
      unclassifiedSampleCount: unclassified,
    };
  }

  // 重みがすべて 0（同じ時刻のサンプルだけ）なら、サンプルの数で数える。
  const useCount = total === 0;
  if (useCount) total = classified.length;
  for (const { category, weight } of classified) {
    weights.set(category, (weights.get(category) ?? 0) + (useCount ? 1 : weight));
  }

  const shares: Partial<Record<SamplePlaceCategory, number>> = {};
  const weightsMs: Partial<Record<SamplePlaceCategory, number>> = {};
  let best: SamplePlaceCategory | null = null;
  for (const category of SAMPLE_PLACE_CATEGORY_ORDER) {
    const weight = weights.get(category);
    if (weight === undefined) continue;
    shares[category] = weight / total;
    if (!useCount) weightsMs[category] = weight;
    if (best === null || weight > (weights.get(best) ?? 0)) best = category;
  }

  return {
    category: best,
    share: best === null ? null : (shares[best] ?? null),
    shares,
    weightsMs,
    weightedByCount: useCount,
    sampleCount: inSegment.length,
    unclassifiedSampleCount: unclassified,
  };
}
