import { effectiveSampleTimeMs, filterValidMapSamples, GPS_TRACK_GAP_MS } from "../journey-map/journey-map-data.ts";
import type { MapLocationSample } from "../journey-map/journey-map-data.ts";

/**
 * Journey の距離（表示専用。仕様書 §3.4）。
 *
 * **研究の指標としては使わない。** 画面に「約 x.x km」と出すためだけの値で、DB には保存しない。
 *
 * 定義：時系列で隣接する位置サンプルの間の大圏距離（haversine）の合計。
 * - 時刻は時刻結合・地図と同じ「測位時刻、なければ受信時刻」（effectiveSampleTimeMs）。並び順も地図と同じ（時刻、同時刻なら id）。
 * - 隣接する2点の時刻の差が GPS_TRACK_GAP_MS（60 秒）以上の区間は欠測として加算しない（地図で経路を分割する基準と同じ）。
 * - 時刻結合が受け付けない点（不正な時刻・座標・精度、重複 ID）は、地図と同じ filterValidMapSamples で除く。
 * - 精度（accuracy）による除外は初期版では行わない。
 */

/** 地球の平均半径（m）。IUGG の平均半径 R1。 */
export const EARTH_MEAN_RADIUS_M = 6_371_008.8;

const toRadians = (degrees: number) => (degrees * Math.PI) / 180;

/** 2点間の大圏距離（m）。 */
export function haversineDistanceM(
  a: { latitude: number; longitude: number },
  b: { latitude: number; longitude: number },
): number {
  const dLat = toRadians(b.latitude - a.latitude);
  const dLng = toRadians(b.longitude - a.longitude);
  const h = Math.sin(dLat / 2) ** 2
    + Math.cos(toRadians(a.latitude)) * Math.cos(toRadians(b.latitude)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_MEAN_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Journey の距離（m）。点が 2 つ未満なら 0。 */
export function journeyDistanceM(samples: MapLocationSample[]): number {
  const ordered = filterValidMapSamples(samples)
    .map((sample) => ({ sample, timeMs: effectiveSampleTimeMs(sample) }))
    .sort((left, right) => left.timeMs - right.timeMs || left.sample.id.localeCompare(right.sample.id));

  let totalM = 0;
  for (let index = 1; index < ordered.length; index++) {
    const previous = ordered[index - 1];
    const current = ordered[index];
    if (current.timeMs - previous.timeMs >= GPS_TRACK_GAP_MS) continue;
    totalM += haversineDistanceM(previous.sample, current.sample);
  }
  return totalM;
}

/** 「約 x.x km」。小数第1位で四捨五入する。 */
export function formatDistanceKm(distanceM: number): string {
  const km = Math.round(Math.max(0, distanceM) / 100) / 10;
  return `約 ${km.toFixed(1)} km`;
}
