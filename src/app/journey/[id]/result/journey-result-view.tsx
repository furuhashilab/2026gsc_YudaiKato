"use client";

import { useCallback, useEffect, useState } from "react";

import { GPS_LONG_GAP_MS, GPS_MIN_SAMPLES_PER_MINUTE } from "@/lib/gps-coverage";
import type { GpsCoverage } from "@/lib/gps-coverage";

import { JourneyAnnotationsPanel } from "./journey-annotations.tsx";

type JourneyStatus = {
  journey: { id: string; startedAt: string; endedAt: string | null };
  recordingSession: { id: string; status: "recording" | "completed" | "cancelled"; endedAt: string | null };
  locationSampleCount: number;
  gpsCoverage: GpsCoverage;
  listeningEventCount: number;
  joinResultCount: number;
  hasJoinRun: boolean;
};

type ViewState = "loading" | "running" | "done" | "error";

function formatDuration(milliseconds: number) {
  const totalMinutes = Math.floor(milliseconds / 60_000);
  const seconds = Math.floor((milliseconds % 60_000) / 1_000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return hours > 0 ? `${hours}時間${minutes}分` : `${minutes}分${seconds}秒`;
}

/**
 * 記録終了後のGPS取得状況の表示。地下鉄・トンネルなどでは長い欠測が正常に起きるため、
 * 警告ではなく「少なかった区間がある」という事実だけを表示する（研究者決定 2026-12-03）。
 * しきい値はsrc/lib/gps-coverageの仮設定。
 */
function GpsCoverageNotice({ coverage }: { coverage: GpsCoverage }) {
  if (coverage.issues.length === 0) return null;
  const details: string[] = [];
  if (coverage.issues.includes("no_samples")) {
    details.push("この記録では位置情報が記録されていません。");
  }
  if (coverage.issues.includes("low_rate") && coverage.samplesPerMinute !== null) {
    details.push(
      `記録全体では1分あたり${coverage.samplesPerMinute.toFixed(1)}件でした（目安：${GPS_MIN_SAMPLES_PER_MINUTE}件）。`,
    );
  }
  if (coverage.issues.includes("long_gap")) {
    details.push(
      `位置情報が届かなかった最長の時間は${formatDuration(coverage.maxGapMs)}でした（目安：${Math.round(GPS_LONG_GAP_MS / 60_000)}分）。`,
    );
  }
  return (
    <div className="notice gps-coverage-notice">
      <strong>GPSが少なかった区間があります</strong>
      <ul>
        {details.map((detail) => <li key={detail}>{detail}</li>)}
      </ul>
    </div>
  );
}

async function requestJson<T>(url: string, options?: { method?: string }): Promise<T> {
  const response = await fetch(url, { method: options?.method ?? "GET", cache: "no-store" });
  const data: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const message =
      data && typeof data === "object" && typeof (data as { error?: unknown }).error === "string"
        ? (data as { error: string }).error
        : `リクエストに失敗しました（HTTP ${response.status}）。`;
    throw new Error(message);
  }
  return data as T;
}

function fetchStatus(journeyId: string): Promise<JourneyStatus> {
  return requestJson<JourneyStatus>(`/api/journeys/${journeyId}/status`);
}

type Props = { journeyId: string };

export function JourneyResultView({ journeyId }: Props) {
  const [status, setStatus] = useState<JourneyStatus | null>(null);
  const [viewState, setViewState] = useState<ViewState>("loading");
  const [error, setError] = useState<string | null>(null);

  // GPS flush→セッション終了→Scrobble取得→結合の一連の処理を実行する。
  // どのステップも再実行して安全なため（終了済みセッションは無害、Scrobbleはupsert、結合は新しいjoin_runを作るだけ）、
  // 初回の自動実行にも「復旧」ボタンからの再試行にも同じ関数を使える。
  const runPendingSteps = useCallback(async () => {
    setViewState("running");
    setError(null);

    try {
      const current = await fetchStatus(journeyId);

      if (current.recordingSession.status !== "completed") {
        try {
          await requestJson(`/api/recording-sessions/${current.recordingSession.id}`, { method: "PATCH" });
        } catch (cause) {
          const alreadyEnded = cause instanceof Error && cause.message.includes("すでに終了");
          if (!alreadyEnded) throw cause;
        }
      }

      await requestJson(`/api/recording-sessions/${current.recordingSession.id}/scrobbles`, { method: "POST" });
      await requestJson(`/api/journeys/${journeyId}/join`, { method: "POST" });

      const finalStatus = await fetchStatus(journeyId);
      setStatus(finalStatus);
      setViewState("done");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "予期しないエラーが発生しました。");
      setViewState("error");
    }
  }, [journeyId]);

  useEffect(() => {
    let cancelled = false;

    (async () => {
      setViewState("loading");
      setError(null);
      try {
        const initialStatus = await fetchStatus(journeyId);
        if (cancelled) return;
        setStatus(initialStatus);

        if (initialStatus.hasJoinRun) {
          setViewState("done");
        } else {
          await runPendingSteps();
        }
      } catch (cause) {
        if (cancelled) return;
        setError(cause instanceof Error ? cause.message : "予期しないエラーが発生しました。");
        setViewState("error");
      }
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [journeyId]);

  if (viewState === "loading") {
    return <p className="summary">読み込み中…</p>;
  }

  if (viewState === "running") {
    return <p className="notice">GPSログとLast.fmの再生履歴を結合しています…</p>;
  }

  if (viewState === "error") {
    return (
      <>
        <p className="error" role="alert"><strong>エラー:</strong> {error}</p>
        <div className="actions">
          <button type="button" onClick={() => void runPendingSteps()}>復旧する</button>
        </div>
      </>
    );
  }

  return (
    <>
      {status && <GpsCoverageNotice coverage={status.gpsCoverage} />}

      <section className="status-grid" aria-label="記録結果">
        <div><strong>記録時間</strong><span>{formatDuration(status?.gpsCoverage.durationMs ?? 0)}</span></div>
        <div>
          <strong>GPS保存件数</strong>
          <span>
            {status?.locationSampleCount ?? 0}件
            {status?.gpsCoverage.samplesPerMinute != null &&
              `（1分あたり${status.gpsCoverage.samplesPerMinute.toFixed(1)}件）`}
          </span>
        </div>
        <div><strong>Scrobble取得件数</strong><span>{status?.listeningEventCount ?? 0}件</span></div>
        <div><strong>結合件数</strong><span>{status?.joinResultCount ?? 0}件</span></div>
      </section>

      <div className="actions">
        <a href={`/journey/${journeyId}/map`}>地図で見る</a>
        <a href="/journey/record">もう一度記録する</a>
      </div>

      <JourneyAnnotationsPanel journeyId={journeyId} />
    </>
  );
}
