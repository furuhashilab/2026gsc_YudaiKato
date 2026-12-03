import type { WeatherStatus, WeatherTiming } from "./types.ts";

/**
 * 天気取得の規則（純粋関数）。
 * 現在の天気APIを使う「記録時取得」方式のため、記録から時間が経ってからは取得しない
 * （後から取ると、記録時とは別の時刻の天気になってしまう）。
 */

/** 外部へ送る・保存する座標の小数点以下の桁数（約1km）。 */
export const WEATHER_COORDINATE_DECIMALS = 2;
/** 終了時の天気を受け付ける、セッション終了（サーバー時刻）からの猶予。 */
export const END_WEATHER_GRACE_MS = 10 * 60_000;
/** 失敗した取得をやり直す回数の上限（初回を含む）。 */
export const MAX_WEATHER_ATTEMPTS = 3;

/**
 * 小数点以下2桁（約1km）に四捨五入する（0から遠い方へ丸める。正負で対称）。
 * 35.675 × 100 が 3567.4999… になるような浮動小数点の誤差は、12桁に整えてから丸めて吸収する。
 * -0は0にする。
 */
export function roundCoordinate(value: number): number {
  const factor = 10 ** WEATHER_COORDINATE_DECIMALS;
  const scaled = Number((Math.abs(value) * factor).toPrecision(12));
  const rounded = (Math.sign(value) * Math.round(scaled)) / factor;
  return rounded === 0 ? 0 : rounded;
}

type SampleTime = { id: string; recordedAt: string; geolocationRecordedAt: string | null };

/** 測位時刻（無ければブラウザが受け取った時刻）。 */
export function sampleTimeMs(sample: SampleTime): number {
  return Date.parse(sample.geolocationRecordedAt ?? sample.recordedAt);
}

/** 開始時の天気は最初の位置サンプル、終了時は最後の位置サンプルの座標で取得する。 */
export function pickSampleForTiming<T extends SampleTime>(samples: readonly T[], timing: WeatherTiming): T | null {
  let picked: T | null = null;
  for (const sample of samples) {
    if (!picked) {
      picked = sample;
      continue;
    }
    const diff = sampleTimeMs(sample) - sampleTimeMs(picked);
    if (timing === "start" ? diff < 0 : diff > 0) picked = sample;
  }
  return picked;
}

export type WeatherRequestDecision =
  | { action: "return_existing" }
  | { action: "fetch" }
  | { action: "reject"; reason: "start_only_while_recording" | "end_only_after_session" | "end_too_late" };

/** 既存の行・セッションの状態から、取得するかどうかを決める。 */
export function decideWeatherRequest(input: {
  timing: WeatherTiming;
  existing: { status: WeatherStatus; attemptCount: number } | null;
  sessionStatus: "recording" | "completed" | "cancelled";
  sessionEndedAtMs: number | null;
  nowMs: number;
}): WeatherRequestDecision {
  const { existing } = input;
  if (existing && (existing.status !== "failed" || existing.attemptCount >= MAX_WEATHER_ATTEMPTS)) {
    return { action: "return_existing" };
  }
  if (input.timing === "start") {
    return input.sessionStatus === "recording"
      ? { action: "fetch" }
      : { action: "reject", reason: "start_only_while_recording" };
  }
  if (input.sessionStatus === "recording" || input.sessionEndedAtMs === null) {
    return { action: "reject", reason: "end_only_after_session" };
  }
  return input.nowMs - input.sessionEndedAtMs <= END_WEATHER_GRACE_MS
    ? { action: "fetch" }
    : { action: "reject", reason: "end_too_late" };
}
