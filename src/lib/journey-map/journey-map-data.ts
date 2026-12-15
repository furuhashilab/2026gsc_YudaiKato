import { toTimelineLocationSample } from "../timeline-join/to-timeline-location-sample.ts";
import type { LocationSampleForTimeline } from "../timeline-join/to-timeline-location-sample.ts";
import { validateTimelineInputs } from "../timeline-join/validation.ts";

/**
 * GET /api/journeys/[id]/map-data の地図表示用の組み立て（表示専用。研究データは変更しない）。
 *
 * 位置サンプルの時刻は、時刻結合（v0.2以降）と同じく toTimelineLocationSample が返す
 * 「測位時刻（geolocation_recorded_at）優先、無ければ recorded_at」を使う。
 * 結合と地図で同じ関数を使うことで、時刻基準が再びずれないようにしている。
 * 入力の検証（不正な時刻・座標・精度、重複IDの除外）も、時刻結合と同じ validateTimelineInputs を使う。
 */

/** GPSトラックを分割する間隔。連続する位置サンプルの時刻差がこれ以上なら別系列として扱う。 */
export const GPS_TRACK_GAP_MS = 60_000;

export type GeoJsonPosition = [number, number];

export type SegmentGeometry =
  | { type: "Point"; coordinates: GeoJsonPosition }
  | { type: "LineString"; coordinates: GeoJsonPosition[] }
  | null;

export type GpsTrackGeometry =
  | { type: "LineString"; coordinates: GeoJsonPosition[] }
  | { type: "MultiLineString"; coordinates: GeoJsonPosition[][] };

export type GpsTrackFeatureCollection = {
  type: "FeatureCollection";
  features: { type: "Feature"; geometry: GpsTrackGeometry; properties: Record<string, never> }[];
};

/** 地図表示に必要な位置サンプルの項目（LocationSampleのサブセット）。 */
export type MapLocationSample = LocationSampleForTimeline;

type TimedSample = { sample: MapLocationSample; timeMs: number };

/** 時刻結合と同じ基準の時刻（Unixミリ秒）。 */
export function effectiveSampleTimeMs(sample: MapLocationSample): number {
  return toTimelineLocationSample(sample).recordedAtUnixMs;
}

/**
 * 時刻結合が入力として受け付ける位置サンプルだけを返す（validateTimelineInputs と同じ規則・同じ関数）。
 * 重複IDは配列上の位置で除外されるため、IDではなく変換後のオブジェクトで元のサンプルへ対応づける。
 */
export function filterValidMapSamples<T extends MapLocationSample>(samples: T[]): T[] {
  const converted = samples.map((sample) => toTimelineLocationSample(sample));
  const valid = new Set(validateTimelineInputs([], converted).validLocationSamples);
  return samples.filter((_, index) => valid.has(converted[index]));
}

/**
 * 検証を通ったサンプルを、時刻結合と同じ基準・同じ並び順（時刻、同時刻ならid）に並べる。
 * DBからはrecorded_at順で返るため、測位時刻で並べ直す必要がある。
 */
function sortByEffectiveTime(samples: MapLocationSample[]): TimedSample[] {
  return filterValidMapSamples(samples)
    .map((sample) => ({ sample, timeMs: effectiveSampleTimeMs(sample) }))
    .sort((left, right) => left.timeMs - right.timeMs || left.sample.id.localeCompare(right.sample.id));
}

function toPosition(sample: MapLocationSample): GeoJsonPosition {
  return [sample.longitude, sample.latitude];
}

/** 検証を通ったサンプルを、時刻差がGPS_TRACK_GAP_MS以上の箇所で系列を分割し、2点未満しかない孤立系列は捨てる。 */
export function buildGpsTrack(samples: MapLocationSample[]): GpsTrackFeatureCollection {
  const runs: TimedSample[][] = [];
  for (const timed of sortByEffectiveTime(samples)) {
    const currentRun = runs[runs.length - 1];
    const previous = currentRun?.[currentRun.length - 1];
    const gapMs = previous ? timed.timeMs - previous.timeMs : null;
    if (!currentRun || (gapMs !== null && gapMs >= GPS_TRACK_GAP_MS)) {
      runs.push([timed]);
    } else {
      currentRun.push(timed);
    }
  }

  const lines = runs
    .filter((run) => run.length >= 2)
    .map((run) => run.map((timed) => toPosition(timed.sample)));
  if (lines.length === 0) {
    return { type: "FeatureCollection", features: [] };
  }

  const geometry: GpsTrackGeometry = lines.length === 1
    ? { type: "LineString", coordinates: lines[0] }
    : { type: "MultiLineString", coordinates: lines };

  return {
    type: "FeatureCollection",
    features: [{ type: "Feature", geometry, properties: {} }],
  };
}

/**
 * 曲区間 [startedAtMs, endedAtMs)（半開区間。時刻結合と同じ）に含まれる位置サンプルを、
 * 時刻結合と同じ検証・基準・並び順で返す。
 */
export function selectSamplesInSegment<T extends MapLocationSample>(
  samples: T[],
  startedAtMs: number,
  endedAtMs: number,
): T[] {
  return sortByEffectiveTime(samples)
    .filter((timed) => timed.timeMs >= startedAtMs && timed.timeMs < endedAtMs)
    .map((timed) => timed.sample as T);
}

/** 区間内のサンプル数に応じて、なし（null）・点・線のいずれかのジオメトリを返す。 */
export function buildSegmentGeometry(samplesInRange: MapLocationSample[]): SegmentGeometry {
  if (samplesInRange.length === 0) return null;
  if (samplesInRange.length === 1) {
    return { type: "Point", coordinates: toPosition(samplesInRange[0]) };
  }
  return { type: "LineString", coordinates: samplesInRange.map(toPosition) };
}
