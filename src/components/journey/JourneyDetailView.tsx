"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ChevronRight, RefreshCw } from "lucide-react";

import {
  fetchJourneyAnnotations,
  formatClock,
  formatTrackTime,
  requestJson,
  saveMood,
} from "@/app/journey/annotations-client.ts";
import type { JourneyAnnotations } from "@/app/journey/annotations-client.ts";
import { JourneyMapView } from "@/app/journey/[id]/map/journey-map-view.tsx";
import { MoodPicker } from "@/app/journey/mood-picker.tsx";
import type { MoodValue } from "@/app/journey/mood-picker.tsx";
import { ErrorState } from "@/components/ui/ErrorState.tsx";
import { LoadingState } from "@/components/ui/LoadingState.tsx";
import { PrimaryButton } from "@/components/ui/PrimaryButton.tsx";
import { firstTransportMode, journeyDisplayName, journeyDistanceM } from "@/lib/journey-display";
import { MOOD_LABELS } from "@/lib/mood-responses";
import type { MoodTiming } from "@/lib/mood-responses";
import { TRANSPORT_MODE_LABELS } from "@/lib/transport-segments";

import { moodKey, WeatherSection } from "./annotations-shared.tsx";
import type { SavedJourneyStatus } from "./SavedScreenView.tsx";
import { distanceKmMetric, elapsedMetric } from "@/components/journey-list/metrics.ts";
import { MetricBand } from "@/components/ui/Metric.tsx";
import styles from "./journey.module.css";

type JourneyResponse = { journey: { id: string; title: string | null; startedAt: string; endedAt: string | null } };
type RefetchResult = { fetchedAt: string; savedCount: number; inSessionCount: number };
type RefetchState = { kind: "idle" } | { kind: "running" } | { kind: "done"; result: RefetchResult } | { kind: "error"; message: string };

type Loaded = { journey: JourneyResponse["journey"]; status: SavedJourneyStatus; annotations: JourneyAnnotations };

function formatDate(iso: string) {
  return new Date(iso).toLocaleString("ja-JP", { month: "long", day: "numeric", weekday: "short", hour: "2-digit", minute: "2-digit" });
}

/** 読み込みは GET だけ（保存後の処理・天気の再要求は行わない。§5.7、A3 の決定）。 */
async function loadDetail(journeyId: string): Promise<Loaded> {
  const [journeyResponse, status, annotations] = await Promise.all([
    requestJson<JourneyResponse>(`/api/journeys/${journeyId}`),
    requestJson<SavedJourneyStatus>(`/api/journeys/${journeyId}/status`),
    fetchJourneyAnnotations(journeyId, { includeGps: true }),
  ]);
  return { journey: journeyResponse.journey, status, annotations };
}

/**
 * Journey Detail（仕様書 §5.7 の最小版）。
 * - 開いただけでは保存後の処理（runPendingSteps）を走らせない。未結合なら「未結合」と Saved への導線だけを出す。
 * - 地図は刷新前の JourneyMapView をそのまま使う（ライト固定の囲みに入れる）。
 * - 曲ごとの気分は、刷新前の結果画面と同じ saveMood（同じ API・同じ本文）で保存する。
 * - 「曲を再取得」は、刷新前の結果画面と同じ API（POST /api/journeys/[id]/refetch-listens、本文なし）を呼ぶ。
 */
export function JourneyDetailView({ journeyId }: { journeyId: string }) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [moods, setMoods] = useState<Record<string, MoodValue | null>>({});
  const [moodStatus, setMoodStatus] = useState<Record<string, string | null>>({});
  const [refetchState, setRefetchState] = useState<RefetchState>({ kind: "idle" });
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    loadDetail(journeyId)
      .then((result) => {
        if (cancelled) return;
        setLoaded(result);
        setMoods(Object.fromEntries(result.annotations.moods.map((mood) => [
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
  }, [journeyId, reloadKey]);

  const changeMood = useCallback(async (timing: MoodTiming, listeningEventId: string | null, value: MoodValue | null) => {
    if (!loaded) return;
    const key = moodKey(timing, listeningEventId);
    const previous = moods[key] ?? null;
    setMoods((current) => ({ ...current, [key]: value }));
    setMoodStatus((current) => ({ ...current, [key]: "保存中…" }));
    try {
      await saveMood(loaded.annotations.session.id, {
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
  }, [loaded, moods]);

  const refetchListens = useCallback(async () => {
    setRefetchState({ kind: "running" });
    try {
      const result = await requestJson<RefetchResult>(`/api/journeys/${journeyId}/refetch-listens`, { method: "POST" });
      setRefetchState({ kind: "done", result });
      setReloadKey((key) => key + 1);
    } catch (cause) {
      setRefetchState({ kind: "error", message: cause instanceof Error ? cause.message : "再取得に失敗しました。" });
    }
  }, [journeyId]);

  const distance = useMemo(() => {
    const points = loaded?.annotations.gpsPoints ?? [];
    return journeyDistanceM(points.map((point, index) => ({
      id: String(index), recordedAt: point.t, geolocationRecordedAt: point.t,
      latitude: point.lat, longitude: point.lon, accuracyM: null,
    })));
  }, [loaded]);

  if (loadError) return <main className={styles.page}><ErrorState title="Journey を読み込めませんでした" description={loadError} /></main>;
  if (!loaded) return <main className={styles.page}><LoadingState /></main>;

  const { journey, status, annotations } = loaded;
  const name = journeyDisplayName({
    title: journey.title,
    startedAt: journey.startedAt,
    firstTransportMode: firstTransportMode(annotations.transportSegments),
  });
  const moodLabel = (key: string) => {
    const value = moods[key];
    return value ? `${MOOD_LABELS[value.mood]}${value.note ? `（${value.note}）` : ""}` : "未回答";
  };

  return (
    <main className={styles.page}>
      <div>
        <h1 className={styles.title}>{name}</h1>
        <p className={styles.subtitle}>{formatDate(journey.startedAt)}</p>
      </div>

      {!status.hasJoinRun && (
        <section className={styles.section} role="status">
          <p className={styles.text}><span className={styles.badge}>未結合</span></p>
          <p className={styles.muted}>この記録は、曲の取り込みと結合がまだ終わっていません。保存画面で処理を完了してください。</p>
          <div><PrimaryButton href={`/journey/${journeyId}/result`}>保存画面で完了する</PrimaryButton></div>
        </section>
      )}

      {/* 案B：上に数字の帯（時間・距離・曲数）。移動手段は帯の下に小さく */}
      <section className={styles.summary} aria-label="概要">
        <MetricBand
          items={[
            elapsedMetric(status.gpsCoverage.durationMs ?? 0),
            distanceKmMetric(distance),
            status.hasJoinRun
              ? { value: String(status.listeningEventCount), unit: "tracks", name: "取得した曲" }
              : { value: "—", unit: "tracks", name: "取得した曲", note: "未結合" },
          ]}
        />
        <p className={styles.summaryLine}>
          <span className={styles.summaryLabel} aria-hidden="true">Mode</span>
          <span className={styles.srOnly}>移動手段</span>
          {annotations.transportSegments.length > 0
            ? [...new Set(annotations.transportSegments.map((s) => TRANSPORT_MODE_LABELS[s.mode]))].join("・")
            : "未回答"}
        </p>
        <p className={styles.muted}>距離は表示のための目安です（60秒以上位置が届かなかった区間は含みません）。</p>
      </section>

      <div className={styles.mapFrame}>
        <div className={styles.legacyMap}><JourneyMapView journeyId={journeyId} /></div>
      </div>

      {annotations.extendedCollection && (
        <section className={styles.section} aria-labelledby="detail-mood-title">
          <h2 id="detail-mood-title" className={styles.sectionTitle}>気分</h2>
          <ul className={styles.list}>
            <li>記録開始時：{moodLabel("start")}</li>
            <li>記録終了時：{moodLabel("end")}</li>
          </ul>
        </section>
      )}

      {annotations.extendedCollection && <WeatherSection weather={annotations.weather} />}

      {annotations.extendedCollection && (
        <section className={styles.section} aria-labelledby="detail-transport-title">
          <h2 id="detail-transport-title" className={styles.sectionTitle}>移動手段</h2>
          {annotations.transportSegments.length === 0 ? (
            <p className={styles.muted}>移動手段は記録されていません（未回答）。</p>
          ) : (
            <ul className={styles.list}>
              {annotations.transportSegments.map((segment) => (
                <li key={segment.id}>
                  {formatClock(segment.startedAt)}〜{segment.endedAt ? formatClock(segment.endedAt) : "（終了時刻不明）"}
                  {" "}<strong>{TRANSPORT_MODE_LABELS[segment.mode]}</strong>
                  {segment.source === "post" && <span className={styles.badge}>修正</span>}
                </li>
              ))}
            </ul>
          )}
          <Link href={`/journey/${journeyId}/transport`} className={styles.secondary}>
            移動手段を確認・修正する <ChevronRight size={18} aria-hidden="true" />
          </Link>
        </section>
      )}

      <section className={styles.section} aria-labelledby="detail-tracks-title">
        <h2 id="detail-tracks-title" className={styles.sectionTitle}>
          {annotations.extendedCollection ? "曲ごとの気分（振り返り）" : "曲"}
        </h2>
        {annotations.tracks.length === 0 ? (
          <p className={styles.muted}>
            {status.hasJoinRun ? "この記録には曲がありません。" : "曲はまだ取り込まれていません。"}
          </p>
        ) : (
          <ol className={styles.trackList}>
            {annotations.tracks.map((track) => {
              const key = moodKey("retrospective", track.listeningEventId);
              return (
                <li key={track.listeningEventId} className={styles.track}>
                  <div className={styles.trackHead}>
                    <span className={styles.trackTime}>{formatTrackTime(track)}</span>
                    <span className={styles.trackName}>{track.trackName}</span>
                    <span className={styles.trackArtist}>{track.artistName}</span>
                  </div>
                  {annotations.extendedCollection && (
                    <div className={styles.pickers}>
                      <MoodPicker
                        legend="この曲を聴いていたときの気分"
                        value={moods[key] ?? null}
                        onChange={(value) => void changeMood("retrospective", track.listeningEventId, value)}
                        status={moodStatus[key] ?? null}
                      />
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
        )}
      </section>

      <section className={styles.section} aria-labelledby="detail-music-title">
        <h2 id="detail-music-title" className={styles.sectionTitle}>曲の取得</h2>
        {status.musicSource === "legacy" ? (
          <p className={styles.muted}>
            この記録は、音楽履歴の取得元をListenBrainzに変更する前の同意で記録されたため、曲の取得・再取得は行いません。
          </p>
        ) : (
          <>
            <p className={styles.muted}>
              ListenBrainzへの曲の反映には、再生から最大2時間程度かかります。記録した曲が足りない場合は、時間をおいてから「曲を再取得」を押してください。
            </p>
            <div className={styles.actions}>
              <button type="button" className={styles.secondary} onClick={() => void refetchListens()} disabled={refetchState.kind === "running"}>
                <RefreshCw size={18} aria-hidden="true" />
                {refetchState.kind === "running" ? "再取得中…" : "曲を再取得"}
              </button>
            </div>
            {refetchState.kind === "done" && (
              <p className={styles.muted}>
                取得しました（この記録の曲：{refetchState.result.inSessionCount}曲、うち今回新たに追加：{refetchState.result.savedCount}曲）。
              </p>
            )}
            {refetchState.kind === "error" && <p className={styles.error} role="alert">{refetchState.message}</p>}
          </>
        )}
      </section>
    </main>
  );
}
