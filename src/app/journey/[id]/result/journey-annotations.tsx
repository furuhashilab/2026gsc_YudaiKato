"use client";

import { useCallback, useEffect, useState } from "react";

import type { MoodTiming } from "@/lib/mood-responses";
import { TRANSPORT_MODE_LABELS } from "@/lib/transport-segments";

import {
  fetchJourneyAnnotations,
  formatClock,
  formatTrackTime,
  requestJson,
  saveMood,
} from "../../annotations-client.ts";
import type { JourneyAnnotations } from "../../annotations-client.ts";
import { MoodPicker } from "../../mood-picker.tsx";
import type { MoodValue } from "../../mood-picker.tsx";

type Props = { journeyId: string };

type WeatherRow = JourneyAnnotations["weather"][number];

function describeWeather(row: WeatherRow | undefined): string {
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

/** 気分の回答キー（終了時=“end”、曲ごと=“retrospective:<listeningEventId>”）。 */
function moodKey(timing: MoodTiming, listeningEventId: string | null) {
  return timing === "retrospective" ? `retrospective:${listeningEventId}` : timing;
}

/**
 * 結果画面の本人申告データ（終了時の気分・曲ごとの気分・移動手段の確認）。
 * v2同意で記録されたJourneyでのみ表示する。
 */
export function JourneyAnnotationsPanel({ journeyId }: Props) {
  const [data, setData] = useState<JourneyAnnotations | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [moods, setMoods] = useState<Record<string, MoodValue | null>>({});
  const [moodStatus, setMoodStatus] = useState<Record<string, string | null>>({});

  useEffect(() => {
    let cancelled = false;
    fetchJourneyAnnotations(journeyId)
      .then(async (annotations) => {
        if (cancelled) return;
        setData(annotations);
        // 終了時の天気が記録画面から届いていなければ、ここでもう一度要求する
        // （サーバー側は記録終了から10分以内だけ取得し、それ以降は何もしない）。
        const hasEndWeather = annotations.weather.some((row) => row.timing === "end");
        if (annotations.extendedCollection && annotations.session.status !== "recording" && !hasEndWeather) {
          try {
            await requestJson(`/api/recording-sessions/${annotations.session.id}/weather`, {
              method: "POST",
              body: { timing: "end" },
            });
            const refreshed = await fetchJourneyAnnotations(journeyId);
            if (!cancelled) setData((current) => (current ? { ...current, weather: refreshed.weather } : current));
          } catch {
            // 天気の取得は任意。失敗しても画面の他の部分には影響させない。
          }
        }
        setMoods(Object.fromEntries(annotations.moods.map((mood) => [
          moodKey(mood.timing, mood.listeningEventId),
          { mood: mood.mood, note: mood.note },
        ])));
      })
      .catch((cause: unknown) => {
        if (!cancelled) setLoadError(cause instanceof Error ? cause.message : "読み込みに失敗しました。");
      });
    return () => {
      cancelled = true;
    };
  }, [journeyId]);

  const changeMood = useCallback(async (
    timing: MoodTiming,
    listeningEventId: string | null,
    value: MoodValue | null,
  ) => {
    if (!data) return;
    const key = moodKey(timing, listeningEventId);
    const previous = moods[key] ?? null;
    setMoods((current) => ({ ...current, [key]: value }));
    setMoodStatus((current) => ({ ...current, [key]: "保存中…" }));
    try {
      await saveMood(data.session.id, {
        timing,
        ...(listeningEventId ? { listeningEventId } : {}),
        mood: value?.mood ?? null,
        note: value?.note ?? null,
      });
      setMoodStatus((current) => ({ ...current, [key]: value ? "保存しました" : "回答を取り消しました" }));
    } catch (cause) {
      setMoods((current) => ({ ...current, [key]: previous }));
      setMoodStatus((current) => ({
        ...current,
        [key]: `保存に失敗しました: ${cause instanceof Error ? cause.message : "不明なエラー"}`,
      }));
    }
  }, [data, moods]);

  if (loadError) {
    return <p className="error" role="alert"><strong>エラー:</strong> {loadError}</p>;
  }
  if (!data || !data.extendedCollection) return null;

  const startMood = moods.start ?? null;

  return (
    <>
      <section className="annotation-panel" aria-label="気分">
        <h2>気分</h2>
        <p className="summary">
          記録開始時の気分：{startMood ? "回答済み" : "未回答"}
        </p>
        <MoodPicker
          legend="記録終了時の気分"
          value={moods.end ?? null}
          onChange={(value) => void changeMood("end", null, value)}
          status={moodStatus.end ?? null}
        />
      </section>

      <section className="annotation-panel" aria-label="天気">
        <h2>天気</h2>
        <ul className="transport-summary">
          <li>記録開始時：{describeWeather(data.weather.find((row) => row.timing === "start"))}</li>
          <li>記録終了時：{describeWeather(data.weather.find((row) => row.timing === "end"))}</li>
        </ul>
        <p className="summary">
          天気はOpenWeatherの「現在の天気」を、約1km単位に丸めた位置で記録時に取得しています。
        </p>
        {/*
          OpenWeatherの出典表示（出典の一文＋サイトへのリンク＋ロゴ）。
          2026-12-03にOpenWeatherからメールで、この3つで十分との回答を得た。
          ロゴはOpenWeather提供の公式ファイルをpublic/に置いて自サーバーから配信する
          （外部URLから読み込むと参加者のIPが外部に送られるため）。
          ファイルは加工せず（色・形・縦横比・透明な余白を保つ）、表示サイズだけCSSで調整する。
          アプリはライトモードのみ（globals.cssでcolor-scheme: light）なので、明るい背景用のロゴを使う。
          暗い背景用（openweather-logo-negative.png）はダークモードを入れるときに使う。
        */}
        <p className="weather-attribution">
          <span>
            Weather data provided by{" "}
            <a href="https://openweathermap.org/" target="_blank" rel="noopener noreferrer">
              OpenWeather
            </a>
            {" "}(https://openweathermap.org/)
          </span>
          {/* next/imageの最適化（再エンコード）を通さず、公式ファイルをそのまま配信する。 */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            className="weather-attribution-logo"
            src="/openweather-logo.png"
            alt="OpenWeather"
            width={600}
            height={340}
          />
        </p>
      </section>

      <section className="annotation-panel" aria-label="移動手段">
        <h2>移動手段</h2>
        {data.transportSegments.length === 0 ? (
          <p className="summary">移動手段は記録されていません（未回答）。</p>
        ) : (
          <ul className="transport-summary">
            {data.transportSegments.map((segment) => (
              <li key={segment.id}>
                {formatClock(segment.startedAt)}〜{segment.endedAt ? formatClock(segment.endedAt) : "（終了時刻不明）"}
                {" "}<strong>{TRANSPORT_MODE_LABELS[segment.mode]}</strong>
                {segment.source === "post" && <span className="source-tag">修正</span>}
              </li>
            ))}
          </ul>
        )}
        <div className="actions">
          <a href={`/journey/${journeyId}/transport`}>移動手段を確認・修正する</a>
        </div>
      </section>

      <section className="annotation-panel" aria-label="曲ごとの気分">
        <h2>曲ごとの気分（振り返り）</h2>
        {data.tracks.length === 0 ? (
          <p className="summary">この記録には曲がありません。</p>
        ) : (
          <ol className="song-mood-list">
            {data.tracks.map((track) => {
              const key = moodKey("retrospective", track.listeningEventId);
              return (
                <li key={track.listeningEventId}>
                  <div className="song-mood-heading">
                    <span className="song-time">{formatTrackTime(track)}</span>
                    <strong>{track.trackName}</strong>
                    <span className="summary">{track.artistName}</span>
                  </div>
                  <MoodPicker
                    legend="この曲を聴いていたときの気分"
                    value={moods[key] ?? null}
                    onChange={(value) => void changeMood("retrospective", track.listeningEventId, value)}
                    status={moodStatus[key] ?? null}
                  />
                </li>
              );
            })}
          </ol>
        )}
      </section>
    </>
  );
}
