import { effectiveSampleTimeMs, filterValidMapSamples, GPS_TRACK_GAP_MS } from "../journey-map/journey-map-data.ts";
import type { MapLocationSample } from "../journey-map/journey-map-data.ts";

/**
 * Library・Home の経路サムネイル（表示専用。仕様書 §5.3）。座標から SVG のパスを作り、地図タイルは使わない
 * （外部の静的地図サービスには経路の座標が丸ごと送られるため使わない）。
 *
 * - 点の選び方・並び順・欠測の分割は地図（map-data）と同じ：filterValidMapSamples で検証し、
 *   「測位時刻、なければ受信時刻」の順（同時刻なら id）に並べ、間隔が GPS_TRACK_GAP_MS 以上なら系列を分ける。
 *   欠測の区間は直線でつながない（系列ごとに別の M から始める）。
 * - 2 点以上の系列が無く、点だけがある場合（1 点・孤立点だけ・全点が同じ場所）は「点」で表す。
 * - 点が無ければ「空」。画面側で代替の表示を出す。
 * - 投影は正距円筒（経度に緯度の cos を掛ける）。サムネイルの大きさでは歪みは見えない。
 */

export const THUMBNAIL_SIZE = 64;
export const THUMBNAIL_PADDING = 6;
/** 1 つのサムネイルに使う点の上限（間引く）。SVG を軽く保つため。 */
export const THUMBNAIL_MAX_POINTS = 120;

export type ThumbnailPoint = { x: number; y: number };

export type RouteThumbnail =
  | { kind: "empty" }
  | { kind: "point"; point: ThumbnailPoint }
  | { kind: "path"; d: string; start: ThumbnailPoint; end: ThumbnailPoint };

type Projected = { x: number; y: number };

const round1 = (value: number) => Math.round(value * 10) / 10;

/** 系列ごとに、両端を残して等間隔に間引く。合計がおよそ maxPoints 以下になる。 */
function downsample(runs: Projected[][], maxPoints: number): Projected[][] {
  const total = runs.reduce((sum, run) => sum + run.length, 0);
  if (total <= maxPoints) return runs;
  const step = total / maxPoints;
  return runs.map((run) => {
    if (run.length <= 2) return run;
    const kept: Projected[] = [];
    for (let position = 0; position < run.length - 1; position += step) kept.push(run[Math.floor(position)]);
    kept.push(run[run.length - 1]);
    return kept;
  });
}

export function buildRouteThumbnail(samples: MapLocationSample[]): RouteThumbnail {
  const ordered = filterValidMapSamples(samples)
    .map((sample) => ({ sample, timeMs: effectiveSampleTimeMs(sample) }))
    .sort((left, right) => left.timeMs - right.timeMs || left.sample.id.localeCompare(right.sample.id));
  if (ordered.length === 0) return { kind: "empty" };

  const meanLatitude = ordered.reduce((sum, { sample }) => sum + sample.latitude, 0) / ordered.length;
  const xScale = Math.cos((meanLatitude * Math.PI) / 180);
  const project = (sample: MapLocationSample): Projected => ({ x: sample.longitude * xScale, y: -sample.latitude });

  const runs: Projected[][] = [];
  let current: Projected[] = [];
  for (let index = 0; index < ordered.length; index++) {
    if (index > 0 && ordered[index].timeMs - ordered[index - 1].timeMs >= GPS_TRACK_GAP_MS) {
      runs.push(current);
      current = [];
    }
    current.push(project(ordered[index].sample));
  }
  runs.push(current);
  // 地図と同じく、2 点未満の孤立した系列は線として描かない。
  const lineRuns = runs.filter((run) => run.length >= 2);

  const inner = THUMBNAIL_SIZE - THUMBNAIL_PADDING * 2;
  const center = THUMBNAIL_SIZE / 2;
  const pointsForExtent = lineRuns.length > 0 ? lineRuns.flat() : [project(ordered[0].sample)];
  const xs = pointsForExtent.map((point) => point.x);
  const ys = pointsForExtent.map((point) => point.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const extent = Math.max(maxX - minX, maxY - minY);

  if (lineRuns.length === 0 || extent === 0) {
    return { kind: "point", point: { x: center, y: center } };
  }

  const scale = inner / extent;
  // 縦横の比を保ったまま、枠の中央に置く。
  const offsetX = center - ((minX + maxX) / 2) * scale;
  const offsetY = center - ((minY + maxY) / 2) * scale;
  const toView = (point: Projected): ThumbnailPoint => ({
    x: round1(point.x * scale + offsetX),
    y: round1(point.y * scale + offsetY),
  });

  const viewRuns = downsample(lineRuns, THUMBNAIL_MAX_POINTS).map((run) => run.map(toView));
  const d = viewRuns
    .map((run) => run.map((point, index) => `${index === 0 ? "M" : "L"}${point.x} ${point.y}`).join(" "))
    .join(" ");
  const lastRun = viewRuns[viewRuns.length - 1];
  return { kind: "path", d, start: viewRuns[0][0], end: lastRun[lastRun.length - 1] };
}
