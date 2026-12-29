"use client";

import { useCallback, useEffect, useState } from "react";

import { GPS_LONG_GAP_MS, GPS_MIN_SAMPLES_PER_MINUTE } from "@/lib/gps-coverage";
import type { GpsCoverage } from "@/lib/gps-coverage";
import { SavedScreenView } from "@/components/journey/SavedScreenView.tsx";
import { UI_FLAGS } from "@/lib/ui-flags.ts";

import { JourneyAnnotationsPanel } from "./journey-annotations.tsx";

type JourneyStatus = {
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

type ViewState = "loading" | "running" | "done" | "error";

type RefetchResponse = {
  fetchedAt: string;
  savedCount: number;
  inSessionCount: number;
  startUnknownCount: number;
};
type RefetchState =
  | { kind: "idle" }
  | { kind: "running" }
  | { kind: "done"; result: RefetchResponse }
  | { kind: "error"; message: string };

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

function formatClockTime(iso: string) {
  return new Date(iso).toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit" });
}

/** 再生履歴の取得元についての説明と「曲を再取得」ボタン。 */
function MusicSourcePanel({
  status,
  refetchState,
  onRefetch,
}: {
  status: JourneyStatus;
  refetchState: RefetchState;
  onRefetch: () => void;
}) {
  if (status.musicSource === "legacy") {
    return (
      <p className="summary">
        この記録は、音楽履歴の取得元をListenBrainzに変更する前の同意で記録されたため、曲の取得・再取得は行いません。
      </p>
    );
  }
  return (
    <section className="annotation-panel" aria-label="曲の取得">
      <p className="notice">
        ListenBrainzへの曲の反映には、再生から最大2時間程度かかります。記録した曲が足りない場合は、時間をおいてから「曲を再取得」を押してください。
      </p>
      {status.startUnknownCount > 0 && (
        <p className="summary">
          再生時間が取得できず開始時刻が分からない曲が{status.startUnknownCount}曲あります。これらの曲は地図上の位置とは結びつけていません。
        </p>
      )}
      <div className="actions">
        <button type="button" onClick={onRefetch} disabled={refetchState.kind === "running"}>
          {refetchState.kind === "running" ? "再取得中…" : "曲を再取得"}
        </button>
      </div>
      {refetchState.kind === "done" && (
        <p className="summary">
          {formatClockTime(refetchState.result.fetchedAt)}に取得しました（この記録の曲：{refetchState.result.inSessionCount}曲、うち今回新たに追加：{refetchState.result.savedCount}曲）。
        </p>
      )}
      {refetchState.kind === "error" && (
        <p className="error" role="alert"><strong>エラー:</strong> {refetchState.message}</p>
      )}
    </section>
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
  const [refetchState, setRefetchState] = useState<RefetchState>({ kind: "idle" });
  /** 再取得のたびに増やし、曲ごとの気分の一覧を読み直させる。 */
  const [annotationsVersion, setAnnotationsVersion] = useState(0);

  // 「曲を再取得」：ListenBrainzから取り込み直して再結合する（反映の遅れで後から追加された曲を拾う）。
  const refetchListens = useCallback(async () => {
    setRefetchState({ kind: "running" });
    try {
      const result = await requestJson<RefetchResponse>(`/api/journeys/${journeyId}/refetch-listens`, { method: "POST" });
      setStatus(await fetchStatus(journeyId));
      setAnnotationsVersion((version) => version + 1);
      setRefetchState({ kind: "done", result });
    } catch (cause) {
      setRefetchState({ kind: "error", message: cause instanceof Error ? cause.message : "再取得に失敗しました。" });
    }
  }, [journeyId]);

  // GPS flush→セッション終了→再生履歴の取得（ListenBrainz）→結合の一連の処理を実行する。
  // どのステップも再実行して安全なため（終了済みセッションは無害、再生履歴は重複せず追加、結合は新しいjoin_runを作るだけ）、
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

      // v3より前の同意で記録したセッションでは取り込まずskippedが返る（結合はそのまま続ける）。
      await requestJson(`/api/recording-sessions/${current.recordingSession.id}/listens`, { method: "POST" });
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

  // 刷新後の表示（A3 Saved）。上の状態・runPendingSteps・refetchListens はそのまま使い、表示だけを SavedScreenView に任せる。
  // UI_FLAGS.savedScreen が false なら、下の刷新前の表示（変更なし）になる。
  if (UI_FLAGS.savedScreen) {
    return (
      <SavedScreenView
        journeyId={journeyId}
        viewState={viewState}
        status={status}
        error={error}
        onRetry={() => void runPendingSteps()}
        refetchState={refetchState}
        onRefetch={() => void refetchListens()}
        annotationsVersion={annotationsVersion}
      />
    );
  }

  if (viewState === "loading") {
    return <p className="summary">読み込み中…</p>;
  }

  if (viewState === "running") {
    return <p className="notice">GPSログと音楽の再生履歴を結合しています…</p>;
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
        <div><strong>曲数</strong><span>{status?.listeningEventCount ?? 0}曲</span></div>
        <div><strong>結合件数</strong><span>{status?.joinResultCount ?? 0}件</span></div>
      </section>

      <div className="actions">
        <a href={`/journey/${journeyId}/map`}>地図で見る</a>
        <a href="/journey/record">もう一度記録する</a>
      </div>

      {status && (
        <MusicSourcePanel status={status} refetchState={refetchState} onRefetch={() => void refetchListens()} />
      )}

      <JourneyAnnotationsPanel key={annotationsVersion} journeyId={journeyId} />
    </>
  );
}
