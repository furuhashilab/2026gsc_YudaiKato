import type { SupabaseClient } from "@supabase/supabase-js";

import type { WeatherObservation, WeatherReading, WeatherStatus, WeatherTiming } from "./types.ts";

type WeatherObservationRow = {
  id: string;
  session_id: string;
  timing: WeatherTiming;
  status: WeatherStatus;
  provider: string;
  location_sample_id: string | null;
  location_sampled_at: string | null;
  lat_rounded: number | string | null;
  lon_rounded: number | string | null;
  dt: string | null;
  weather_id: number | null;
  weather_main: string | null;
  weather_description: string | null;
  temp_c: number | null;
  humidity_pct: number | null;
  wind_speed_mps: number | null;
  clouds_pct: number | null;
  rain_1h_mm: number | null;
  error_code: string | null;
  attempt_count: number;
  fetched_at: string;
};

// numeric列はPostgRESTから文字列で返ることがあるため数値に揃える。
const toNumberOrNull = (value: number | string | null): number | null =>
  value === null ? null : Number(value);

function mapRow(row: WeatherObservationRow): WeatherObservation {
  return {
    id: row.id,
    sessionId: row.session_id,
    timing: row.timing,
    status: row.status,
    provider: row.provider,
    locationSampleId: row.location_sample_id,
    locationSampledAt: row.location_sampled_at,
    latRounded: toNumberOrNull(row.lat_rounded),
    lonRounded: toNumberOrNull(row.lon_rounded),
    dt: row.dt,
    weatherId: row.weather_id,
    weatherMain: row.weather_main,
    weatherDescription: row.weather_description,
    tempC: row.temp_c,
    humidityPct: row.humidity_pct,
    windSpeedMps: row.wind_speed_mps,
    cloudsPct: row.clouds_pct,
    rain1hMm: row.rain_1h_mm,
    errorCode: row.error_code,
    attemptCount: row.attempt_count,
    fetchedAt: row.fetched_at,
  };
}

export async function listWeatherObservations(
  client: SupabaseClient,
  sessionId: string,
): Promise<WeatherObservation[]> {
  const { data, error } = await client.from("weather_observations").select().eq("session_id", sessionId);
  if (error) throw error;
  return (data ?? []).map(mapRow);
}

export async function getWeatherObservation(
  client: SupabaseClient,
  sessionId: string,
  timing: WeatherTiming,
): Promise<WeatherObservation | null> {
  const { data, error } = await client
    .from("weather_observations")
    .select()
    .eq("session_id", sessionId)
    .eq("timing", timing)
    .maybeSingle();
  if (error) throw error;
  return data ? mapRow(data) : null;
}

export type WeatherOutcome =
  | { status: "ok"; reading: WeatherReading }
  | { status: "failed"; errorCode: string }
  | { status: "no_location" };

export type SaveWeatherInput = {
  sessionId: string;
  timing: WeatherTiming;
  sample: { id: string; sampledAt: string; latRounded: number; lonRounded: number } | null;
  outcome: WeatherOutcome;
};

function toRow(input: SaveWeatherInput) {
  const reading = input.outcome.status === "ok" ? input.outcome.reading : null;
  return {
    status: input.outcome.status,
    location_sample_id: input.sample?.id ?? null,
    location_sampled_at: input.sample?.sampledAt ?? null,
    lat_rounded: input.sample?.latRounded ?? null,
    lon_rounded: input.sample?.lonRounded ?? null,
    dt: reading?.dt ?? null,
    weather_id: reading?.weatherId ?? null,
    weather_main: reading?.weatherMain ?? null,
    weather_description: reading?.weatherDescription ?? null,
    temp_c: reading?.tempC ?? null,
    humidity_pct: reading?.humidityPct ?? null,
    wind_speed_mps: reading?.windSpeedMps ?? null,
    clouds_pct: reading?.cloudsPct ?? null,
    rain_1h_mm: reading?.rain1hMm ?? null,
    error_code: input.outcome.status === "failed" ? input.outcome.errorCode : null,
    fetched_at: new Date().toISOString(),
  };
}

const UNIQUE_VIOLATION = "23505";

/**
 * 結果を保存する。既存の行（failedの再試行）があればattempt_countを増やして上書きし、
 * 無ければ新規作成する。同時に作成された場合（一意制約違反）は既存の行を返す。
 */
export async function saveWeatherObservation(
  client: SupabaseClient,
  existing: WeatherObservation | null,
  input: SaveWeatherInput,
): Promise<WeatherObservation> {
  if (existing) {
    const { data, error } = await client
      .from("weather_observations")
      .update({ ...toRow(input), attempt_count: existing.attemptCount + 1 })
      .eq("id", existing.id)
      .select()
      .single();
    if (error) throw error;
    return mapRow(data);
  }

  const { data, error } = await client
    .from("weather_observations")
    .insert({ session_id: input.sessionId, timing: input.timing, ...toRow(input) })
    .select()
    .single();
  if (error?.code === UNIQUE_VIOLATION) {
    const current = await getWeatherObservation(client, input.sessionId, input.timing);
    if (current) return current;
  }
  if (error) throw error;
  return mapRow(data);
}
