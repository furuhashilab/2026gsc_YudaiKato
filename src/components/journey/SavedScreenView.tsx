"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { CircleCheck, House, Map as MapIcon } from "lucide-react";

import { fetchJourneyAnnotations, requestJson, saveMood } from "@/app/journey/annotations-client.ts";
import type { JourneyAnnotations } from "@/app/journey/annotations-client.ts";
import { MoodPicker } from "@/app/journey/mood-picker.tsx";
import type { MoodValue } from "@/app/journey/mood-picker.tsx";
import { ErrorState } from "@/components/ui/ErrorState.tsx";
import { LoadingState } from "@/components/ui/LoadingState.tsx";
import { distanceMetric } from "@/components/journey-list/metrics.ts";
import { MetricBand, MetricHero, type MetricItem } from "@/components/ui/Metric.tsx";
import { PrimaryButton } from "@/components/ui/PrimaryButton.tsx";
import { GPS_LONG_GAP_MS, GPS_MIN_SAMPLES_PER_MINUTE } from "@/lib/gps-coverage";
import type { GpsCoverage } from "@/lib/gps-coverage";
import type { RouteSummary } from "@/lib/journey-overview";
import type { MoodTiming } from "@/lib/mood-responses";
import { UI_FLAGS } from "@/lib/ui-flags.ts";

import { moodKey, WeatherSection } from "./annotations-shared.tsx";
import styles from "./journey.module.css";

/**
 * JourneyResultView（src/app/journey/[id]/result/journey-result-view.tsx）から受け取る値と操作。
 * 保存後の処理（runPendingSteps：セッション終了 → 曲の取込 → 時刻結合）と「曲を再取得」は JourneyResultView にあり、
 * この部品は表示と、そこから渡された関数の呼び出しだけを行う。型は JourneyResultView のものと同じ形。
 */
export type SavedJourneyStatus = {
  journey: { id: string; startedAt: string; endedAt: string | null };
  recordingSession: { id: string; status: "recording" | "completed" | "cancelled"; endedAt: string | null };
  locationSampleCount: number;
  gpsCoverage: GpsCoverage;
  listeningEventCount: number;
  startUnknownCount: number;
  musicSource: "listenbrainz" | "legacy";
  joinResultCount: number;
  hasJoinRun: boolean;
};
export type SavedRefetchState =
  | { kind: "idle" }
  | { kind: "running" }
  | { kind: "done"; result: { fetchedAt: string; savedCount: number; inSessionCount: number; startUnknownCount: number } }
  | { kind: "error"; message: string };

type Props = {
  journeyId: string;
  viewState: "loading" | "running" | "done" | "error";
  status: SavedJourneyStatus | null;
  error: string | null;
  onRetry: () => void;
  refetchState: SavedRefetchState;
  onRefetch: () => void;
  /** 「曲を再取得」のたびに増え、終了時の気分・天気を読み直させる（刷新前の key と同じ役割）。 */
  annotationsVersion: number;
};

function formatDuration(milliseconds: number) {
  const totalMinutes = Math.floor(milliseconds / 60_000);
  const seconds = Math.floor((milliseconds % 60_000) / 1_000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return hours > 0 ? `${hours}時間${minutes}分` : `${minutes}分${seconds}秒`;
}

/** 案B：経過時間を「18 MIN 51 SEC」、1 時間を超えたら「1 H 05 MIN」で（時刻と見分ける）。値は formatDuration と同じ。 */
function savedDurationMetric(milliseconds: number): MetricItem {
  const totalMinutes = Math.floor(milliseconds / 60_000);
  const seconds = Math.floor((milliseconds % 60_000) / 1_000);
  const hours = Math.floor(totalMinutes / 60);
  const parts = hours > 0
    ? [{ n: String(hours), u: "h" }, { n: String(totalMinutes % 60).padStart(2, "0"), u: "min" }]
    : [{ n: String(totalMinutes), u: "min" }, { n: String(seconds).padStart(2, "0"), u: "sec" }];
  return { value: formatDuration(milliseconds), parts, unit: "time", name: `記録時間 ${formatDuration(milliseconds)}` };
}

/**
 * 案B：距離を表示するため、Library と同じ読み取り専用の GET /api/journeys/[id]/route-summary を 1 回だけ読む。
 * 保存後の処理（runPendingSteps）が終わって「保存しました」を出したあとにだけ読み、処理の流れには関わらない。
 * 読めなかったときは距離を「—」にする。
 */
function useRouteSummary(journeyId: string): RouteSummary | null {
  const [route, setRoute] = useState<RouteSummary | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/journeys/${encodeURIComponent(journeyId)}/route-summary`, { signal: controller.signal, cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((data: RouteSummary | null) => { if (!controller.signal.aborted && data) setRoute(data); })
      .catch(() => {});
    return () => controller.abort();
  }, [journeyId]);
  return route;
}

function formatClockTime(iso: string) {
  return new Date(iso).toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit" });
}

/** 刷新前の GpsCoverageNotice と同じ判定・文言。 */
function gpsCoverageDetails(coverage: GpsCoverage): string[] {
  const details: string[] = [];
  if (coverage.issues.includes("no_samples")) details.push("この記録では位置情報が記録されていません。");
  if (coverage.issues.includes("low_rate") && coverage.samplesPerMinute !== null) {
    details.push(`記録全体では1分あたり${coverage.samplesPerMinute.toFixed(1)}件でした（目安：${GPS_MIN_SAMPLES_PER_MINUTE}件）。`);
  }
  if (coverage.issues.includes("long_gap")) {
    details.push(`位置情報が届かなかった最長の時間は${formatDuration(coverage.maxGapMs)}でした（目安：${Math.round(GPS_LONG_GAP_MS / 60_000)}分）。`);
  }
  return details;
}

export function detailHref(journeyId: string) {
  return UI_FLAGS.detailScreen ? `/journey/${journeyId}` : `/journey/${journeyId}/map`;
}

/**
 * Saved（仕様書 §5.6）。保存後の処理は JourneyResultView がこの画面で必ず実行する（Detail では実行しない）。
 * 終了時の気分の入力と、終了時の天気の再要求（刷新前の結果画面と同じ条件）はこの画面で行う。
 */
export function SavedScreenView(props: Props) {
  const { journeyId, viewState, status, error } = props;

  return (
    <div className={styles.screen}>
      <header className={styles.header}>
        <h1 className={styles.headerTitle}>Saved</h1>
      </header>
      <main className={styles.page}>
        {viewState === "loading" && <LoadingState />}
        {viewState === "running" && <LoadingState label="記録を保存し、曲の取り込みと結合をしています…" />}
        {viewState === "error" && (
          <ErrorState
            title="保存後の処理を完了できませんでした"
            description={error}
            action={<button type="button" className={styles.secondary} onClick={props.onRetry}>再試行</button>}
          />
        )}
        {viewState === "done" && status && <SavedDone {...props} status={status} />}

        {viewState !== "done" && (
          <p className={styles.muted}>
            処理が終わらないまま画面を離れても、記録は Library に「未結合」として残り、この画面からもう一度完了できます。
          </p>
        )}
        <div className={styles.actions}>
          <PrimaryButton href={detailHref(journeyId)} icon={<MapIcon size={20} />}>Journey を見る</PrimaryButton>
          <Link href="/" className={styles.secondary}><House size={18} aria-hidden="true" />ホームへ</Link>
        </div>
      </main>
    </div>
  );
}

function SavedDone({ journeyId, status, refetchState, onRefetch, annotationsVersion }: Props & { status: SavedJourneyStatus }) {
  const sessionEnded = status.recordingSession.status === "completed";
  const route = useRouteSummary(journeyId);
  const coverageDetails = gpsCoverageDetails(status.gpsCoverage);

  return (
    <>
      <section className={styles.section} aria-live="polite">
        {/* 「保存しました」はセッション終了がサーバーで確認できたときだけ（§5.6） */}
        <h2 className={styles.title}>
          {sessionEnded ? <><CircleCheck size={24} aria-hidden="true" /> 保存しました</> : "記録の終了を確認できていません"}
        </h2>
        <p className={styles.text}>
          <span className={styles.badge}>
            {status.hasJoinRun ? `結合済み（取得した曲 ${status.listeningEventCount} 曲）` : "未結合"}
          </span>
        </p>
        {/* 案B：記録のまとめを大きな数字で。経過時間を一番大きく、その下に距離と曲数（Home と同じ数字） */}
        <div className={styles.summaryBand}>
          <MetricHero item={savedDurationMetric(status.gpsCoverage.durationMs ?? 0)} />
          <MetricBand
            items={[
              distanceMetric(route),
              { value: String(status.listeningEventCount), unit: "tracks", name: "取得した曲" },
            ]}
          />
        </div>
        {coverageDetails.length > 0 && (
          <div className={styles.muted}>
            <strong>GPSが少なかった区間があります</strong>
            <ul className={styles.list}>{coverageDetails.map((detail) => <li key={detail}>{detail}</li>)}</ul>
          </div>
        )}
      </section>

      <SavedAnnotations key={annotationsVersion} journeyId={journeyId} />

      <section className={styles.section} aria-labelledby="music-title">
        <h2 id="music-title" className={styles.sectionTitle}>曲の取得</h2>
        {status.musicSource === "legacy" ? (
          <p className={styles.muted}>
            この記録は、音楽履歴の取得元をListenBrainzに変更する前の同意で記録されたため、曲の取得・再取得は行いません。
          </p>
        ) : (
          <>
            <p className={styles.muted}>
              ListenBrainzへの曲の反映には、再生から最大2時間程度かかります。記録した曲が足りない場合は、時間をおいてから「曲を再取得」を押してください。
            </p>
            {status.startUnknownCount > 0 && (
              <p className={styles.muted}>
                再生時間が取得できず開始時刻が分からない曲が{status.startUnknownCount}曲あります。これらの曲は地図上の位置とは結びつけていません。
              </p>
            )}
            <div className={styles.actions}>
              <button type="button" className={styles.secondary} onClick={onRefetch} disabled={refetchState.kind === "running"}>
                {refetchState.kind === "running" ? "再取得中…" : "曲を再取得"}
              </button>
            </div>
            {refetchState.kind === "done" && (
              <p className={styles.muted}>
                {formatClockTime(refetchState.result.fetchedAt)}に取得しました（この記録の曲：{refetchState.result.inSessionCount}曲、うち今回新たに追加：{refetchState.result.savedCount}曲）。
              </p>
            )}
            {refetchState.kind === "error" && <p className={styles.error} role="alert">{refetchState.message}</p>}
          </>
        )}
      </section>
    </>
  );
}

/**
 * 終了時の気分と天気（Saved）。刷新前の JourneyAnnotationsPanel と同じ処理：
 * 読み込み時に終了時の天気が無ければ一度だけ再要求し、気分は saveMood（同じ API・同じ本文）で保存する。
 * 曲ごとの気分は Detail で入力する。
 */
function SavedAnnotations({ journeyId }: { journeyId: string }) {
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
        // 気分の状態は、天気の再要求より前に入れる。刷新前の結果画面は再要求のあとに入れているため、
        // 再要求の応答を待つ数秒の間に選んだ気分が、画面の上でだけ未回答に戻る（保存はされている）。
        // 送る要求とその順番は刷新前と同じ。
        setMoods(Object.fromEntries(annotations.moods.map((mood) => [
          moodKey(mood.timing, mood.listeningEventId),
          { mood: mood.mood, note: mood.note },
        ])));
        // 終了時の天気が記録画面から届いていなければ、ここでもう一度要求する（刷新前と同じ条件）。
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
      })
      .catch((cause: unknown) => {
        if (!cancelled) setLoadError(cause instanceof Error ? cause.message : "読み込みに失敗しました。");
      });
    return () => {
      cancelled = true;
    };
  }, [journeyId]);

  const changeMood = useCallback(async (timing: MoodTiming, value: MoodValue | null) => {
    if (!data) return;
    const key = moodKey(timing, null);
    const previous = moods[key] ?? null;
    setMoods((current) => ({ ...current, [key]: value }));
    setMoodStatus((current) => ({ ...current, [key]: "保存中…" }));
    try {
      await saveMood(data.session.id, { timing, mood: value?.mood ?? null, note: value?.note ?? null });
      setMoodStatus((current) => ({ ...current, [key]: value ? "保存しました" : "回答を取り消しました" }));
    } catch (cause) {
      setMoods((current) => ({ ...current, [key]: previous }));
      setMoodStatus((current) => ({
        ...current,
        [key]: `保存に失敗しました: ${cause instanceof Error ? cause.message : "不明なエラー"}`,
      }));
    }
  }, [data, moods]);

  if (loadError) return <p className={styles.error} role="alert">{loadError}</p>;
  if (!data || !data.extendedCollection) return null;

  return (
    <>
      <section className={styles.section} aria-labelledby="mood-title">
        <h2 id="mood-title" className={styles.sectionTitle}>気分</h2>
        <p className={styles.muted}>記録開始時の気分：{moods.start ? "回答済み" : "未回答"}</p>
        <div className={styles.pickers}>
          <MoodPicker
            legend="記録終了時の気分"
            value={moods.end ?? null}
            onChange={(value) => void changeMood("end", value)}
            status={moodStatus.end ?? null}
          />
        </div>
      </section>
      <WeatherSection weather={data.weather} />
    </>
  );
}
