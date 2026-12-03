export type WeatherTiming = "start" | "end";
export type WeatherStatus = "ok" | "failed" | "no_location";

/** 取得元と製品。DBの既定値と同じ。別のAPIに切り替えたら新しい値にする。 */
export const WEATHER_PROVIDER = "openweather-current-2.5";

/** weather_observationsの1行。 */
export type WeatherObservation = {
  id: string;
  sessionId: string;
  timing: WeatherTiming;
  status: WeatherStatus;
  provider: string;
  locationSampleId: string | null;
  /** 使った位置サンプルの測位時刻（端末時計）。dtとの差を分析できるように保存する。 */
  locationSampledAt: string | null;
  latRounded: number | null;
  lonRounded: number | null;
  /** 提供元が返した観測時刻。 */
  dt: string | null;
  weatherId: number | null;
  weatherMain: string | null;
  weatherDescription: string | null;
  tempC: number | null;
  humidityPct: number | null;
  windSpeedMps: number | null;
  cloudsPct: number | null;
  rain1hMm: number | null;
  errorCode: string | null;
  attemptCount: number;
  fetchedAt: string;
};

/** APIから得た観測値（保存前）。 */
export type WeatherReading = {
  dt: string;
  weatherId: number | null;
  weatherMain: string | null;
  weatherDescription: string | null;
  tempC: number | null;
  humidityPct: number | null;
  windSpeedMps: number | null;
  cloudsPct: number | null;
  rain1hMm: number | null;
};
