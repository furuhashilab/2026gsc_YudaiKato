"use client";

import { useCallback, useEffect, useState } from "react";

import type { MoodTiming } from "@/lib/mood-responses";
import { TRANSPORT_MODE_LABELS } from "@/lib/transport-segments";

import { fetchJourneyAnnotations, formatClock, saveMood } from "../../annotations-client.ts";
import type { JourneyAnnotations } from "../../annotations-client.ts";
import { MoodPicker } from "../../mood-picker.tsx";
import type { MoodValue } from "../../mood-picker.tsx";

type Props = { journeyId: string };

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
      .then((annotations) => {
        if (cancelled) return;
        setData(annotations);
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
                    <span className="song-time">{formatClock(track.startedAt)}</span>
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
