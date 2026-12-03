import type { TimelineLocationSample } from "./types.ts";

export type LocationSampleForTimeline = {
  id: string;
  recordedAt: string;
  geolocationRecordedAt: string | null;
  latitude: number;
  longitude: number;
  accuracyM: number | null;
};

/**
 * 結合に使う時刻は端末の測位時刻(geolocation_recorded_at)を優先し、
 * 測位時刻が記録されていない場合のみ、ブラウザが位置を受け取った時刻(recorded_at、端末時計)に
 * フォールバックする。recorded_atはサーバーの受信時刻ではなく、watchPositionのコールバックが
 * 呼ばれた時点でクライアントが記録する端末時刻である。
 * 2026-11-28時点の実データでは99.9%のサンプルに測位時刻があり、両者の差（測位から
 * ブラウザへの受け渡しまでの遅れ）は中央値0.04秒・p99約1.1秒・最大50秒ほど観測されている。
 */
export function toTimelineLocationSample(
  sample: LocationSampleForTimeline,
): TimelineLocationSample {
  const effectiveRecordedAt = sample.geolocationRecordedAt ?? sample.recordedAt;
  return {
    id: sample.id,
    recordedAt: effectiveRecordedAt,
    recordedAtUnixMs: Date.parse(effectiveRecordedAt),
    latitude: sample.latitude,
    longitude: sample.longitude,
    accuracyM: sample.accuracyM,
    source: "geolocation",
  };
}
