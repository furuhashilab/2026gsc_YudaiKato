import type { SupabaseClient } from "@supabase/supabase-js";

import { listLocationSamplesBySession } from "@/lib/location-samples";
import type { LocationSample } from "@/lib/location-samples";
import type { RecordingSession } from "@/lib/recording-sessions";

import { fetchCurrentWeather, WeatherFetchError } from "./openweather-client.ts";
import type { WeatherObservation, WeatherTiming } from "./types.ts";
import {
  getWeatherObservation,
  saveWeatherObservation,
} from "./weather-observations.ts";
import type { SaveWeatherInput, WeatherOutcome } from "./weather-observations.ts";
import { decideWeatherRequest, pickSampleForTiming, roundCoordinate } from "./weather-rules.ts";

export type ObserveWeatherResult =
  | { kind: "observation"; observation: WeatherObservation }
  /** 開始時：位置サンプルがまだ無い。行は作らず、クライアントが後で再試行する。 */
  | { kind: "pending_location" }
  | { kind: "rejected"; reason: "start_only_while_recording" | "end_only_after_session" | "end_too_late" };

function toSampleRef(sample: LocationSample): NonNullable<SaveWeatherInput["sample"]> {
  return {
    id: sample.id,
    sampledAt: sample.geolocationRecordedAt ?? sample.recordedAt,
    latRounded: roundCoordinate(sample.latitude),
    lonRounded: roundCoordinate(sample.longitude),
  };
}

async function fetchOutcome(sample: NonNullable<SaveWeatherInput["sample"]>): Promise<WeatherOutcome> {
  try {
    const reading = await fetchCurrentWeather({
      latRounded: sample.latRounded,
      lonRounded: sample.lonRounded,
      apiKey: process.env.OPENWEATHER_API_KEY,
    });
    return { status: "ok", reading };
  } catch (cause) {
    const errorCode = cause instanceof WeatherFetchError ? cause.code : "unexpected_error";
    // 座標・APIキー・URLはログに出さない（理由のコードだけ）。
    console.error("Weather fetch failed", { errorCode });
    return { status: "failed", errorCode };
  }
}

/**
 * 記録開始時・終了時の天気を取得して保存する。天気APIの失敗は例外にせず
 * status=failed として保存する（Journeyの開始・終了処理を止めないため）。
 * 例外になるのはDBの読み書きに失敗した場合だけ。
 *
 * 終了時の取得では、開始時の行が無ければ（記録中に取得できなかった）開始時の行も作る。
 * 現在の天気APIで後から取ると別の時刻の天気になるため、開始時の天気は取り直さず、
 * 位置サンプルが無かった場合は no_location、あった場合は failed（not_fetched_during_recording）とする。
 */
export async function observeWeather(
  client: SupabaseClient,
  session: RecordingSession,
  timing: WeatherTiming,
  nowMs: number = Date.now(),
): Promise<ObserveWeatherResult> {
  const existing = await getWeatherObservation(client, session.id, timing);
  const decision = decideWeatherRequest({
    timing,
    existing,
    sessionStatus: session.status,
    sessionEndedAtMs: session.endedAt ? Date.parse(session.endedAt) : null,
    nowMs,
  });
  if (decision.action === "return_existing" && existing) return { kind: "observation", observation: existing };
  if (decision.action === "reject") return { kind: "rejected", reason: decision.reason };

  const samples = await listLocationSamplesBySession(client, session.id);
  const picked = pickSampleForTiming(samples, timing);

  if (timing === "end") {
    const start = await getWeatherObservation(client, session.id, "start");
    if (!start) {
      const firstSample = pickSampleForTiming(samples, "start");
      await saveWeatherObservation(client, null, {
        sessionId: session.id,
        timing: "start",
        sample: firstSample ? toSampleRef(firstSample) : null,
        outcome: firstSample
          ? { status: "failed", errorCode: "not_fetched_during_recording" }
          : { status: "no_location" },
      });
    }
  }

  if (!picked) {
    if (timing === "start") return { kind: "pending_location" };
    const observation = await saveWeatherObservation(client, existing, {
      sessionId: session.id,
      timing,
      sample: null,
      outcome: { status: "no_location" },
    });
    return { kind: "observation", observation };
  }

  const sample = toSampleRef(picked);
  const outcome = await fetchOutcome(sample);
  const observation = await saveWeatherObservation(client, existing, {
    sessionId: session.id,
    timing,
    sample,
    outcome,
  });
  return { kind: "observation", observation };
}
