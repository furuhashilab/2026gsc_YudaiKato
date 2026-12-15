"use client";

import type { JourneyAnnotations } from "@/app/journey/annotations-client.ts";
import { formatClock } from "@/app/journey/annotations-client.ts";
import type { MoodTiming } from "@/lib/mood-responses";

import styles from "./journey.module.css";

/**
 * Saved と Detail で共通の表示（刷新前の journey-annotations.tsx と同じ文言・判定）。
 * 送信や取得の処理は持たない。
 */

export type WeatherRow = JourneyAnnotations["weather"][number];

/** 刷新前の describeWeather と同じ文言。 */
export function describeWeather(row: WeatherRow | undefined): string {
  if (!row) return "取得していません";
  if (row.status === "no_location") return "位置情報がなかったため取得していません";
  if (row.status === "failed") return "取得できませんでした";
  const parts = [
    row.weatherDescription ?? row.weatherMain ?? "（天気の種類なし）",
    row.tempC === null ? null : `${row.tempC.toFixed(1)}℃`,
    row.rain1hMm === null ? null : `降水 ${row.rain1hMm}mm/h`,
  ].filter((part): part is string => part !== null);
  return `${parts.join("・")}（${formatClock(row.dt)}時点）`;
}

/** 気分の回答キー（終了時=“end”、曲ごと=“retrospective:<listeningEventId>”）。刷新前と同じ。 */
export function moodKey(timing: MoodTiming, listeningEventId: string | null) {
  return timing === "retrospective" ? `retrospective:${listeningEventId}` : timing;
}

/** 天気（開始・終了時点の値。移動全体の天気としては扱わない。§5.7）と OpenWeather の出典表示。 */
export function WeatherSection({ weather }: { weather: WeatherRow[] }) {
  return (
    <section className={styles.section} aria-labelledby="weather-title">
      <h2 id="weather-title" className={styles.sectionTitle}>天気</h2>
      <ul className={styles.list}>
        <li>記録開始時：{describeWeather(weather.find((row) => row.timing === "start"))}</li>
        <li>記録終了時：{describeWeather(weather.find((row) => row.timing === "end"))}</li>
      </ul>
      <p className={styles.muted}>天気はOpenWeatherの「現在の天気」を、約1km単位に丸めた位置で記録時に取得しています。</p>
      {/* OpenWeather の出典表示（出典の一文＋サイトへのリンク＋ロゴ）。ロゴは公式ファイルを加工せず自サーバーから配信し、
          テーマに合わせて明るい背景用・暗い背景用を切り替える（仕様書 §3.3）。 */}
      <div className={styles.muted}>
        Weather data provided by{" "}
        <a className={styles.textLink} href="https://openweathermap.org/" target="_blank" rel="noopener noreferrer">OpenWeather</a>
        {" "}(https://openweathermap.org/)
        <picture>
          <source srcSet="/openweather-logo-negative.png" media="(prefers-color-scheme: dark)" />
          <img className={styles.weatherLogo} src="/openweather-logo.png" alt="OpenWeather" width={600} height={340} />
        </picture>
      </div>
    </section>
  );
}
