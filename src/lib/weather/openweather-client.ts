import type { WeatherReading } from "./types.ts";
import { roundCoordinate } from "./weather-rules.ts";

const ENDPOINT = "https://api.openweathermap.org/data/2.5/weather";
const REQUEST_TIMEOUT_MS = 5_000;

/**
 * 取得失敗の理由。DBのerror_codeにそのまま保存する。
 * URL（APIキー・座標を含む）や座標はメッセージにもコードにも含めない。
 */
export type WeatherErrorCode =
  | "missing_api_key"
  | "timeout"
  | "network_error"
  | "invalid_response"
  | `http_${number}`;

export class WeatherFetchError extends Error {
  readonly code: WeatherErrorCode;

  constructor(code: WeatherErrorCode) {
    super(`Weather request failed: ${code}`);
    this.name = "WeatherFetchError";
    this.code = code;
  }
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

type OpenWeatherCurrentResponse = {
  dt?: number;
  weather?: { id?: number; main?: string; description?: string }[];
  main?: { temp?: number; humidity?: number };
  wind?: { speed?: number };
  clouds?: { all?: number };
  rain?: { "1h"?: number };
};

const finiteOrNull = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;
const stringOrNull = (value: unknown): string | null =>
  typeof value === "string" && value.trim() !== "" ? value : null;

/** 現在の天気API（2.5）のレスポンスから保存する値を取り出す。dtが無ければ不正なレスポンスとする。 */
export function parseCurrentWeather(body: unknown): WeatherReading {
  const data = (body ?? {}) as OpenWeatherCurrentResponse;
  const dt = finiteOrNull(data.dt);
  if (dt === null) throw new WeatherFetchError("invalid_response");
  const weather = Array.isArray(data.weather) ? data.weather[0] : undefined;
  const humidity = finiteOrNull(data.main?.humidity);
  const clouds = finiteOrNull(data.clouds?.all);
  return {
    dt: new Date(dt * 1_000).toISOString(),
    weatherId: finiteOrNull(weather?.id),
    weatherMain: stringOrNull(weather?.main),
    weatherDescription: stringOrNull(weather?.description),
    tempC: finiteOrNull(data.main?.temp),
    humidityPct: humidity === null ? null : Math.round(humidity),
    windSpeedMps: finiteOrNull(data.wind?.speed),
    cloudsPct: clouds === null ? null : Math.round(clouds),
    // 雨が降っていなければrainは返らない。0と区別せずnullのまま保存する。
    rain1hMm: finiteOrNull(data.rain?.["1h"]),
  };
}

/**
 * OpenWeatherの現在の天気を取得する。送るのは小数点以下2桁（約1km）に丸めた座標だけ。
 * 呼び出し側で丸め済みの座標を渡すが、念のためここでも丸めてから送る。
 */
export async function fetchCurrentWeather(
  input: { latRounded: number; lonRounded: number; apiKey: string | undefined },
  options: { fetchImpl?: FetchLike } = {},
): Promise<WeatherReading> {
  const apiKey = input.apiKey?.trim();
  if (!apiKey) throw new WeatherFetchError("missing_api_key");

  const params = new URLSearchParams({
    lat: roundCoordinate(input.latRounded).toFixed(2),
    lon: roundCoordinate(input.lonRounded).toFixed(2),
    units: "metric",
    appid: apiKey,
  });

  let response: Response;
  try {
    response = await (options.fetchImpl ?? fetch)(`${ENDPOINT}?${params.toString()}`, {
      cache: "no-store",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (cause) {
    const isTimeout = cause instanceof Error && (cause.name === "TimeoutError" || cause.name === "AbortError");
    throw new WeatherFetchError(isTimeout ? "timeout" : "network_error");
  }
  if (!response.ok) throw new WeatherFetchError(`http_${response.status}`);

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new WeatherFetchError("invalid_response");
  }
  return parseCurrentWeather(body);
}
