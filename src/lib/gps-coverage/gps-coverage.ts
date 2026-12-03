/**
 * GPS欠測の判定（純粋関数）。記録中の画面警告と、記録終了後の件数・記録時間の通知に使う。
 *
 * しきい値は仮設定（2026-12-03）。実データで欠測の分布を見てから見直す。
 */

/** 記録中、この時間以上位置サンプルが届かなければ画面に警告を出す。 */
export const GPS_STALE_WARNING_MS = 30_000;
/** 記録終了後、1分あたりのサンプル数がこれ未満なら「極端に少ない」と通知する。 */
export const GPS_MIN_SAMPLES_PER_MINUTE = 2;
/** 記録終了後、この時間以上の欠測（開始直後・終了直前を含む）があれば通知する。 */
export const GPS_LONG_GAP_MS = 5 * 60_000;
/** これより短い記録では1分あたりの件数による判定をしない（数件の差で比率が大きく振れるため）。 */
export const GPS_RATE_CHECK_MIN_DURATION_MS = 60_000;

/**
 * 記録中の警告判定。最後のサンプル受信（まだ1件もなければ記録開始）から
 * GPS_STALE_WARNING_MS以上経っていればtrue。
 */
export function isGpsStale(
  nowMs: number,
  lastSampleReceivedAtMs: number | null,
  recordingStartedAtMs: number,
  thresholdMs: number = GPS_STALE_WARNING_MS,
): boolean {
  const referenceMs = lastSampleReceivedAtMs ?? recordingStartedAtMs;
  return nowMs - referenceMs >= thresholdMs;
}

export type GpsCoverageIssue = "no_samples" | "low_rate" | "long_gap";

export type GpsCoverage = {
  sampleCount: number;
  durationMs: number;
  /** 記録時間が0ならnull。 */
  samplesPerMinute: number | null;
  /** 記録開始→最初のサンプル、サンプル間、最後のサンプル→記録終了のうち最大の間隔。 */
  maxGapMs: number;
  issues: GpsCoverageIssue[];
};

/**
 * 記録全体のGPS取得状況を評価する。sampleTimesMsは各サンプルの測位時刻
 * （geolocation_recorded_at、無ければrecorded_at）。順不同でよい。
 * startMs/endMsは記録の開始・終了（端末時刻を優先）。
 */
export function assessGpsCoverage(input: {
  sampleTimesMs: readonly number[];
  startMs: number;
  endMs: number;
}): GpsCoverage {
  const durationMs = Math.max(0, input.endMs - input.startMs);
  const times = input.sampleTimesMs
    .filter((time) => Number.isFinite(time))
    .map((time) => Math.min(Math.max(time, input.startMs), input.endMs))
    .sort((a, b) => a - b);

  let maxGapMs = durationMs;
  if (times.length > 0) {
    maxGapMs = Math.max(times[0] - input.startMs, input.endMs - times[times.length - 1]);
    for (let index = 1; index < times.length; index += 1) {
      maxGapMs = Math.max(maxGapMs, times[index] - times[index - 1]);
    }
  }

  const samplesPerMinute = durationMs > 0 ? times.length / (durationMs / 60_000) : null;

  const issues: GpsCoverageIssue[] = [];
  if (times.length === 0) {
    issues.push("no_samples");
  } else {
    if (durationMs >= GPS_RATE_CHECK_MIN_DURATION_MS && samplesPerMinute !== null &&
        samplesPerMinute < GPS_MIN_SAMPLES_PER_MINUTE) {
      issues.push("low_rate");
    }
    if (maxGapMs >= GPS_LONG_GAP_MS) issues.push("long_gap");
  }

  return { sampleCount: times.length, durationMs, samplesPerMinute, maxGapMs, issues };
}
