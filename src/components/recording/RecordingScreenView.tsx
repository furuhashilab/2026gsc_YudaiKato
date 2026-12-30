"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ChevronLeft } from "lucide-react";

import { MoodPicker } from "@/app/journey/mood-picker.tsx";
import type { MoodValue } from "@/app/journey/mood-picker.tsx";
import { TransportPicker } from "@/app/journey/transport-picker.tsx";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog.tsx";
import { GPS_STALE_WARNING_MS } from "@/lib/gps-coverage";
import type { TransportMode } from "@/lib/transport-segments";

import styles from "./RecordingScreenView.module.css";

/**
 * JourneyRecorder（src/app/journey/record/journey-recorder.tsx）から受け取る値と操作。
 * 状態・送信・Wake Lock・欠測の判定はすべて JourneyRecorder にあり、この部品は読むだけ。
 * 操作は JourneyRecorder の startRecording / finishRecording / selectTransportMode / changeStartMood をそのまま呼ぶ。
 */
export type RecorderViewModel = {
  phase: "idle" | "recording" | "finishing" | "error";
  authChecked: boolean;
  signedIn: boolean;
  /** Recording Session を作れたか（startedAt があるか）。エラー時に「再試行（終了）」と「もう一度開始」を分ける。 */
  hasSession: boolean;
  elapsedMs: number;
  sampleCount: number;
  gpsStale: boolean;
  gpsError: string | null;
  uploadWarning: string | null;
  annotationWarning: string | null;
  error: string | null;
  wakeLockStatus: "idle" | "active" | "unavailable";
  extendedCollection: boolean;
  transportMode: TransportMode | null;
  startMood: MoodValue | null;
  annotationsEditable: boolean;
  canStart: boolean;
  canFinish: boolean;
  onStart: () => void;
  onFinish: () => void;
  onSelectTransport: (mode: TransportMode) => void;
  onChangeStartMood: (value: MoodValue | null) => void;
};

function formatDuration(milliseconds: number) {
  const totalSeconds = Math.max(0, Math.floor(milliseconds / 1_000));
  const hours = Math.floor(totalSeconds / 3_600);
  const minutes = Math.floor((totalSeconds % 3_600) / 60);
  const seconds = totalSeconds % 60;
  return [hours, minutes, seconds].map((part) => String(part).padStart(2, "0")).join(":");
}

/**
 * GPS の状態（表示専用。研究データには保存しない。仕様書 §5.5）。既存の値から区別する。
 * gpsError は JourneyRecorder が「PERMISSION_DENIED: …」の形で作る。
 */
function gpsStatus(model: RecorderViewModel): { label: string; tone: "ok" | "wait" | "warn" } {
  if (model.gpsError?.startsWith("PERMISSION_DENIED")) return { label: "位置情報が許可されていません", tone: "warn" };
  if (model.gpsError) return { label: "位置情報を取得できていません", tone: "warn" };
  if (model.gpsStale) return { label: "位置が届いていません", tone: "warn" };
  if (model.sampleCount === 0) return { label: "測位中", tone: "wait" };
  return { label: "位置を記録中", tone: "ok" };
}

/** 記録中・保存中は、ページを離れようとしたときにブラウザの確認を出す（iOS Safari ではほぼ出ない。§4.3）。 */
function useLeaveWarning(active: boolean) {
  useEffect(() => {
    if (!active) return;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      // 古いブラウザ向け（文言は表示されず、ブラウザ既定の確認になる）。
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [active]);
}

/**
 * New Journey（開始前）と Recording（記録中）の表示（仕様書 §5.4・§5.5）。同じルート・同じ状態で表示を切り替える。
 * - 移動手段のボタンは画面下部に固定し、記録中も常に押せる（乗換＝source=live）。
 * - 終了は確認画面を通す。終了時刻は「終了する」を押した時刻になる（§5.5）。
 * - 記録中はページ内のリンクを出さない（離脱を防ぐ）。
 */
export function RecordingScreenView(model: RecorderViewModel) {
  const { phase } = model;
  const recording = phase === "recording";
  const idle = phase === "idle";
  const [confirmRequested, setConfirmRequested] = useState(false);
  const [startClicked, setStartClicked] = useState(false);

  useLeaveWarning(phase === "recording" || phase === "finishing");

  // 確認画面は記録中にだけ開く（記録中でなくなったら閉じる）。
  const confirmOpen = confirmRequested && phase === "recording";
  // 開始ボタンの連打防止：押してから、記録が始まるかエラーが出るまで押せない。
  // startRecording は要求の前に error を null に戻し、失敗したら error を入れるので、
  // 「押した後で、まだ記録中でもエラーでもない」間だけ押せなくする。
  const startRequested = startClicked && phase !== "recording" && model.error === null;

  const status = gpsStatus(model);
  const showStatus = phase !== "idle" && model.hasSession;

  const requestStart = () => {
    setStartClicked(true);
    model.onStart();
  };
  const setConfirmOpen = setConfirmRequested;

  return (
    <div className={styles.screen}>
      <header className={styles.header}>
        {idle ? (
          <Link href="/" className={styles.back}>
            <ChevronLeft size={20} aria-hidden="true" />
            Home
          </Link>
        ) : (
          <span className={styles.backPlaceholder} />
        )}
        <h1 className={styles.title}>{idle || !model.hasSession ? "New Journey" : "Recording"}</h1>
        <span className={styles.backPlaceholder} />
      </header>

      <main className={styles.body}>
        {model.authChecked && !model.signedIn && (
          <p className={styles.alert} role="alert">
            ログインしていません。<a href="/auth">ログイン画面</a>からログインしてください。
          </p>
        )}

        {showStatus && (
          <section className={styles.status} aria-live="polite" aria-label="記録の状態">
            <p className={styles.statusLine}>
              <span className={`${styles.dot} ${recording ? styles.dotRecording : ""}`} aria-hidden="true" />
              <span className={recording ? styles.recordingLabel : undefined}>
                {recording ? "記録中" : phase === "finishing" ? "保存中" : "停止"}
              </span>
            </p>
            <p className={styles.elapsedLabel} aria-hidden="true">Elapsed</p>
            <p className={styles.elapsed}>{formatDuration(model.elapsedMs)}</p>
            {recording && (
              // 案B：経過時間と同じ流儀の、小さな英字ラベルと数字。GPS の状態の判定（gpsStatus）は今のまま。
              <div className={styles.liveStats}>
                <p className={styles.liveStat}>
                  <span className={styles.statLabel} aria-hidden="true">GPS</span>
                  <span className={`${styles.statDot} ${styles[`statDot_${status.tone}`]}`} aria-hidden="true" />
                  <span className={`${styles.statValue} ${styles[`gps_${status.tone}`]}`}>{status.label}</span>
                </p>
                <p className={styles.liveStat}>
                  <span className={styles.statLabel} aria-hidden="true">Points</span>
                  <span className={styles.srOnly}>位置</span>
                  <span className={styles.statNumber}>{model.sampleCount}</span>
                  <span className={styles.srOnly}>件</span>
                </p>
                {model.wakeLockStatus === "active" && (
                  <p className={styles.liveStat}>
                    <span className={styles.statLabel} aria-hidden="true">Screen</span>
                    <span className={styles.statValue}>消灯防止中</span>
                  </p>
                )}
              </div>
            )}
          </section>
        )}

        {model.gpsStale && (
          <p className={styles.alert} role="alert">
            <strong>位置情報が{Math.round(GPS_STALE_WARNING_MS / 1_000)}秒以上届いていません。</strong>
            画面を点けたままこのページを開いておき、端末の位置情報がオンになっているか確認してください。地下鉄やトンネルなどでは届かないことがあり、その場合はそのまま記録を続けて構いません。
          </p>
        )}
        {model.gpsError && <p className={styles.alert} role="alert"><strong>位置情報のエラー：</strong>{model.gpsError}</p>}
        {model.error && <p className={styles.alert} role="alert"><strong>エラー：</strong>{model.error}</p>}
        {phase === "finishing" && <p className={styles.note} role="status">記録を保存しています…</p>}
        {model.uploadWarning && <p className={styles.note}>{model.uploadWarning}</p>}
        {model.annotationWarning && <p className={styles.note}>{model.annotationWarning}</p>}

        {idle && (
          <div className={`${styles.status} ${styles.statusIdle}`} aria-hidden="true">
            <p className={styles.elapsedLabel}>Ready</p>
            <p className={styles.elapsed}>00:00:00</p>
          </div>
        )}
        {idle && (
          <section className={styles.intro}>
            <p>位置と天気は、記録中に自動で取得します。聴いた曲は、記録を終えたあとに ListenBrainz から取り込みます。</p>
            <p>記録にはログインと位置情報の利用許可が必要です。記録を開始すると、位置情報の利用を確認する表示が出ます。</p>
          </section>
        )}
        {/* 案B：記録中の注意は 1 か所にまとめる（画面が消えると位置が記録されないことは必ず出す）。
            自動消灯を防げているときは、上の SCREEN の表示でも伝える。 */}
        {recording && (
          <p className={styles.keepOpen}>
            画面が消えたり別の画面に移ったりすると、位置が記録されません。この画面を開いたままにしてください。
          </p>
        )}

        {model.extendedCollection && (
          <div className={styles.pickers}>
            <MoodPicker
              legend="記録開始時の気分"
              value={model.startMood}
              onChange={model.onChangeStartMood}
              disabled={!model.annotationsEditable}
            />
          </div>
        )}
      </main>

      <div className={styles.dock}>
        {model.extendedCollection && (
          <div className={styles.pickers}>
            <TransportPicker
              legend={recording ? "移動手段 ― 乗り換えたらタップ" : "移動手段"}
              value={model.transportMode}
              onSelect={model.onSelectTransport}
              disabled={!model.annotationsEditable}
            />
          </div>
        )}
        <div className={styles.actions}>
          {idle && (
            <button type="button" className={styles.primary} onClick={requestStart} disabled={!model.canStart || startRequested}>
              {startRequested ? "開始しています…" : "記録を開始"}
            </button>
          )}
          {recording && (
            <button type="button" className={styles.primary} onClick={() => setConfirmOpen(true)} disabled={!model.canFinish}>
              記録を終了
            </button>
          )}
          {phase === "finishing" && (
            <button type="button" className={styles.primary} disabled>保存しています…</button>
          )}
          {phase === "error" && (model.hasSession ? (
            // 終了の操作は済んでいるので、確認は出さない（§5.5）。
            <button type="button" className={styles.primary} onClick={model.onFinish} disabled={!model.canFinish}>再試行</button>
          ) : (
            <button type="button" className={styles.primary} onClick={requestStart} disabled={startRequested}>
              {startRequested ? "開始しています…" : "もう一度開始する"}
            </button>
          ))}
        </div>
      </div>

      <ConfirmDialog
        open={confirmOpen}
        title="記録を終了しますか？"
        description={(
          <>
            <p>位置の記録を止めて、この Journey を保存します。終了したあとは、この記録を再開できません。</p>
            <p>「終了する」を押した時刻が、記録の終了時刻になります。</p>
          </>
        )}
        confirmLabel="終了する"
        cancelLabel="記録を続ける"
        onConfirm={() => {
          setConfirmOpen(false);
          model.onFinish();
        }}
        onCancel={() => setConfirmOpen(false)}
      />
    </div>
  );
}
