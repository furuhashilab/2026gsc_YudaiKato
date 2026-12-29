"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { User } from "@supabase/supabase-js";

import { GPS_STALE_WARNING_MS, isGpsStale } from "@/lib/gps-coverage";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser-client.ts";
import type { TransportMode } from "@/lib/transport-segments";
import { RecordingScreenView } from "@/components/recording/RecordingScreenView.tsx";
import { UI_FLAGS } from "@/lib/ui-flags.ts";

import { MoodPicker } from "../mood-picker.tsx";
import type { MoodValue } from "../mood-picker.tsx";
import { TransportPicker } from "../transport-picker.tsx";

type Phase = "idle" | "recording" | "finishing" | "error";
type WakeLockStatus = "idle" | "active" | "unavailable";

type PendingLocationSample = {
  sampleId: string;
  recordedAt: string;
  geolocationRecordedAt: string | null;
  positionAgeAtReceiptMs: number;
  latitude: number;
  longitude: number;
  accuracyM: number | null;
  speedMps: number | null;
  headingDeg: number | null;
  altitudeM: number | null;
  visibilityState: "visible" | "hidden";
  intervalFromPrevMs: number | null;
};

/** 記録中の移動手段の切替。clientEventIdでサーバー側が冪等に扱うため、失敗時はそのまま再送する。 */
type PendingTransportSwitch = { clientEventId: string; mode: TransportMode; at: string };
/** 開始時の気分の未送信分（最新の1件だけを送ればよい）。value=nullは取り消し。 */
type PendingStartMood = { value: MoodValue | null; answeredAt: string };

type RecordingSessionResponse = {
  recordingSession: { id: string; startedAt: string };
};
type JourneyResponse = { journey: { id: string } };

const BATCH_SIZE = 5;
/** 開始時の天気の要求回数の上限（サンプル未保存・通信失敗での再試行を含む）。 */
const START_WEATHER_MAX_ATTEMPTS = 5;
const BATCH_INTERVAL_MS = 30_000;
const GEOLOCATION_ERROR_CODE = {
  PERMISSION_DENIED: 1,
  POSITION_UNAVAILABLE: 2,
  TIMEOUT: 3,
} as const;
const WATCH_OPTIONS: PositionOptions = {
  enableHighAccuracy: true,
  timeout: 20_000,
  maximumAge: 0,
};

class HttpError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

/** 4xxは再送しても結果が変わらない（入力不正・対象外）ため、キューから捨てる。 */
function isPermanentFailure(cause: unknown) {
  return cause instanceof HttpError && cause.status >= 400 && cause.status < 500 && cause.status !== 401;
}

function geolocationErrorName(code: number) {
  switch (code) {
    case GEOLOCATION_ERROR_CODE.PERMISSION_DENIED:
      return "PERMISSION_DENIED";
    case GEOLOCATION_ERROR_CODE.POSITION_UNAVAILABLE:
      return "POSITION_UNAVAILABLE";
    case GEOLOCATION_ERROR_CODE.TIMEOUT:
      return "TIMEOUT";
    default:
      return "UNKNOWN";
  }
}

function formatDuration(milliseconds: number) {
  const totalSeconds = Math.max(0, Math.floor(milliseconds / 1_000));
  const hours = Math.floor(totalSeconds / 3_600);
  const minutes = Math.floor((totalSeconds % 3_600) / 60);
  const seconds = totalSeconds % 60;
  return [hours, minutes, seconds].map((part) => String(part).padStart(2, "0")).join(":");
}

async function requestJson<T>(url: string, options: { method: string; body?: unknown }): Promise<T> {
  const init: RequestInit = { method: options.method };
  if (options.body !== undefined) {
    init.headers = { "Content-Type": "application/json" };
    init.body = JSON.stringify(options.body);
  }

  const response = await fetch(url, init);
  const data: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const message =
      data && typeof data === "object" && typeof (data as { error?: unknown }).error === "string"
        ? (data as { error: string }).error
        : `リクエストに失敗しました（HTTP ${response.status}）。`;
    throw new HttpError(message, response.status);
  }
  return data as T;
}

async function sendLocationSamples(sessionId: string, samples: PendingLocationSample[]): Promise<void> {
  await requestJson("/api/location-samples", { method: "POST", body: { sessionId, samples } });
}

type Props = {
  /** 気分・移動手段の記録（v2同意の有効化と同時に公開）を表示するか。 */
  extendedCollection: boolean;
};

export function JourneyRecorder({ extendedCollection }: Props) {
  const router = useRouter();

  const [user, setUser] = useState<User | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [phase, setPhase] = useState<Phase>("idle");
  const [startedAt, setStartedAt] = useState<string | null>(null);
  const [now, setNow] = useState<Date | null>(null);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [uploadWarning, setUploadWarning] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [wakeLockStatus, setWakeLockStatus] = useState<WakeLockStatus>("idle");
  const [recordingStartedAtMs, setRecordingStartedAtMs] = useState<number | null>(null);
  const [lastSampleAtMs, setLastSampleAtMs] = useState<number | null>(null);
  const [sampleCount, setSampleCount] = useState(0);
  const [transportMode, setTransportMode] = useState<TransportMode | null>(null);
  const [startMood, setStartMood] = useState<MoodValue | null>(null);
  const [annotationWarning, setAnnotationWarning] = useState<string | null>(null);

  const watchIdRef = useRef<number | null>(null);
  const watchGenerationRef = useRef(0);
  const sessionIdRef = useRef<string | null>(null);
  const recordingRef = useRef(false);
  const bufferRef = useRef<PendingLocationSample[]>([]);
  const flushingRef = useRef(false);
  const batchTimerRef = useRef<number | null>(null);
  const lastReceivedAtRef = useRef<number | null>(null);
  const wakeLockRef = useRef<WakeLockSentinel | null>(null);
  const transportQueueRef = useRef<PendingTransportSwitch[]>([]);
  const pendingStartMoodRef = useRef<PendingStartMood | null>(null);
  const annotationsFlushingRef = useRef(false);
  /** 記録開始前に選んだ移動手段。開始タップ時刻を区間の開始として送る。 */
  const preStartTransportRef = useRef<TransportMode | null>(null);
  /** 終了タップ時の端末時刻。再試行でも最初の終了操作の時刻を使う。 */
  const clientEndedAtRef = useRef<string | null>(null);
  /** 開始時の天気の取得状況（最初の位置サンプルの保存後に1回。失敗時は数回まで再試行）。 */
  const startWeatherRef = useRef({ done: false, inFlight: false, attempts: 0 });

  useEffect(() => {
    const supabase = createSupabaseBrowserClient();

    supabase.auth.getUser().then(({ data }) => {
      setUser(data.user);
      setAuthChecked(true);
    });

    const { data: subscription } = supabase.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user ?? null);
    });

    return () => subscription.subscription.unsubscribe();
  }, []);

  const stopGpsWatch = useCallback(() => {
    watchGenerationRef.current += 1;
    const watchId = watchIdRef.current;
    watchIdRef.current = null;
    if (watchId !== null && "geolocation" in navigator) {
      navigator.geolocation.clearWatch(watchId);
    }
  }, []);

  const stopBatchTimer = useCallback(() => {
    if (batchTimerRef.current !== null) {
      window.clearInterval(batchTimerRef.current);
      batchTimerRef.current = null;
    }
  }, []);

  // Screen Wake Lockは記録中の画面消灯を防ぐためのベストエフォートな機能であり、
  // 非対応ブラウザや取得失敗時も記録自体は継続させる（失敗を握りつぶして状態表示のみ更新する）。
  const requestWakeLock = useCallback(async () => {
    if (!("wakeLock" in navigator)) {
      setWakeLockStatus("unavailable");
      return;
    }
    try {
      const sentinel = await navigator.wakeLock.request("screen");
      wakeLockRef.current = sentinel;
      setWakeLockStatus("active");
      sentinel.addEventListener("release", () => {
        wakeLockRef.current = null;
        // 明示的なreleaseWakeLock()呼び出し後はすでに"idle"になっているため上書きしない。
        setWakeLockStatus((previous) => (previous === "active" ? "unavailable" : previous));
      });
    } catch {
      wakeLockRef.current = null;
      setWakeLockStatus("unavailable");
    }
  }, []);

  const releaseWakeLock = useCallback(() => {
    const sentinel = wakeLockRef.current;
    wakeLockRef.current = null;
    setWakeLockStatus("idle");
    if (sentinel) {
      void sentinel.release().catch(() => {});
    }
  }, []);

  // 開始時の天気：最初の位置サンプルがサーバーに保存された後に要求する（座標はサーバーが
  // 保存済みのサンプルから選ぶ）。結果は待たず、失敗しても記録は止めない。
  // 202（サンプル未保存）や通信失敗のときは、次の送信のあとに再試行する。
  const requestStartWeather = useCallback(() => {
    const sid = sessionIdRef.current;
    const state = startWeatherRef.current;
    if (!extendedCollection || !sid || !recordingRef.current) return;
    if (state.done || state.inFlight || state.attempts >= START_WEATHER_MAX_ATTEMPTS) return;
    state.inFlight = true;
    state.attempts += 1;
    fetch(`/api/recording-sessions/${sid}/weather`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ timing: "start" }),
    })
      .then((response) => {
        if (response.status !== 202 && response.status < 500) state.done = true;
      })
      .catch(() => {})
      .finally(() => {
        state.inFlight = false;
      });
  }, [extendedCollection]);

  const flushBuffer = useCallback(() => {
    const sid = sessionIdRef.current;
    if (!sid || flushingRef.current || bufferRef.current.length === 0) return;

    flushingRef.current = true;
    const batch = bufferRef.current;
    bufferRef.current = [];

    sendLocationSamples(sid, batch)
      .then(() => {
        setUploadWarning(null);
        requestStartWeather();
      })
      .catch((cause: unknown) => {
        bufferRef.current = [...batch, ...bufferRef.current];
        setUploadWarning(
          cause instanceof Error
            ? `GPSログの送信に失敗しました: ${cause.message}（次の送信タイミングで再送します）`
            : "GPSログの送信に失敗しました（次の送信タイミングで再送します）。",
        );
      })
      .finally(() => {
        flushingRef.current = false;
      });
  }, [requestStartWeather]);

  // 移動手段の切替（順序どおり）と開始時の気分（最新1件）を送る。GPSと同じく、通信失敗時は
  // キューに残して次の機会に再送し、4xx（再送しても通らない）なら捨てて警告だけ出す。
  const flushAnnotations = useCallback(async () => {
    const sid = sessionIdRef.current;
    if (!sid || annotationsFlushingRef.current) return;
    annotationsFlushingRef.current = true;
    try {
      while (transportQueueRef.current.length > 0) {
        const next = transportQueueRef.current[0];
        try {
          await requestJson(`/api/recording-sessions/${sid}/transport-segments/switch`, {
            method: "POST",
            body: next,
          });
        } catch (cause) {
          if (!isPermanentFailure(cause)) throw cause;
          setAnnotationWarning(`移動手段の切替を保存できませんでした: ${(cause as Error).message}`);
        }
        transportQueueRef.current.shift();
      }

      const pendingMood = pendingStartMoodRef.current;
      if (pendingMood) {
        try {
          await requestJson(`/api/recording-sessions/${sid}/moods`, {
            method: "PUT",
            body: {
              timing: "start",
              mood: pendingMood.value?.mood ?? null,
              note: pendingMood.value?.note ?? null,
              answeredAt: pendingMood.answeredAt,
            },
          });
        } catch (cause) {
          if (!isPermanentFailure(cause)) throw cause;
          setAnnotationWarning(`開始時の気分を保存できませんでした: ${(cause as Error).message}`);
        }
        // 送信中に回答が変わっていれば、新しい回答を次回送る。
        if (pendingStartMoodRef.current === pendingMood) pendingStartMoodRef.current = null;
      }
      setAnnotationWarning((previous) => (previous?.includes("再送します") ? null : previous));
    } catch (cause) {
      setAnnotationWarning(
        `移動手段・気分の送信に失敗しました: ${cause instanceof Error ? cause.message : "不明なエラー"}（次の送信タイミングで再送します）`,
      );
    } finally {
      annotationsFlushingRef.current = false;
    }
  }, []);

  const startBatchTimer = useCallback(() => {
    stopBatchTimer();
    batchTimerRef.current = window.setInterval(() => {
      flushBuffer();
      void flushAnnotations();
    }, BATCH_INTERVAL_MS);
  }, [flushBuffer, flushAnnotations, stopBatchTimer]);

  const handlePosition = useCallback((position: GeolocationPosition, generation: number) => {
    if (generation !== watchGenerationRef.current || !recordingRef.current) return;

    const receivedAtMs = Date.now();
    const previousReceivedAtMs = lastReceivedAtRef.current;
    lastReceivedAtRef.current = receivedAtMs;

    const sample: PendingLocationSample = {
      sampleId: crypto.randomUUID(),
      recordedAt: new Date(receivedAtMs).toISOString(),
      geolocationRecordedAt: new Date(position.timestamp).toISOString(),
      positionAgeAtReceiptMs: receivedAtMs - position.timestamp,
      latitude: position.coords.latitude,
      longitude: position.coords.longitude,
      accuracyM: position.coords.accuracy,
      speedMps: position.coords.speed,
      headingDeg: position.coords.heading,
      altitudeM: position.coords.altitude,
      visibilityState: document.visibilityState === "hidden" ? "hidden" : "visible",
      intervalFromPrevMs: previousReceivedAtMs === null ? null : receivedAtMs - previousReceivedAtMs,
    };

    bufferRef.current.push(sample);
    setGpsError(null);
    setLastSampleAtMs(receivedAtMs);
    setSampleCount((count) => count + 1);

    // 開始時の天気を早く取れるよう、天気の取得が済むまでは受け取るたびに送信する。
    const startWeather = startWeatherRef.current;
    const awaitingStartWeather =
      extendedCollection && !startWeather.done && startWeather.attempts < START_WEATHER_MAX_ATTEMPTS;
    if (bufferRef.current.length >= BATCH_SIZE || awaitingStartWeather) {
      flushBuffer();
    }
  }, [flushBuffer, extendedCollection]);

  const handleGeolocationError = useCallback((positionError: GeolocationPositionError) => {
    const name = geolocationErrorName(positionError.code);
    const guidance = positionError.code === GEOLOCATION_ERROR_CODE.PERMISSION_DENIED
      ? "ブラウザのサイト設定で位置情報を許可してください。"
      : positionError.code === GEOLOCATION_ERROR_CODE.POSITION_UNAVAILABLE
        ? "GPSを有効にし、屋外など測位しやすい場所で再試行してください。"
        : positionError.code === GEOLOCATION_ERROR_CODE.TIMEOUT
          ? "20秒以内に測位できませんでした。次の更新を待ちます。"
          : "不明な位置情報エラーです。";
    setGpsError(`${name}: ${positionError.message || guidance} ${guidance}`);
    if (positionError.code === GEOLOCATION_ERROR_CODE.PERMISSION_DENIED) {
      stopGpsWatch();
    }
  }, [stopGpsWatch]);

  const startRecording = useCallback(async () => {
    if (!user) {
      setError("記録を開始するには /auth からログインしてください。");
      setPhase("error");
      return;
    }
    if (!window.isSecureContext) {
      setError("LAN内IPへのHTTP接続では位置情報を利用できません。HTTPSでこのページを開いてください。");
      setPhase("error");
      return;
    }
    if (!("geolocation" in navigator)) {
      setError("このブラウザはGeolocation APIに対応していません。");
      setPhase("error");
      return;
    }

    // 開始タップ時の端末時刻。位置サンプルのgeolocation_recorded_at（端末時計）と同じ時間軸。
    const clientStartedAtMs = Date.now();
    const clientStartedAt = new Date(clientStartedAtMs).toISOString();

    setError(null);
    setGpsError(null);
    setUploadWarning(null);
    setAnnotationWarning(null);
    bufferRef.current = [];
    lastReceivedAtRef.current = null;
    clientEndedAtRef.current = null;
    startWeatherRef.current = { done: false, inFlight: false, attempts: 0 };
    setLastSampleAtMs(null);
    setSampleCount(0);

    // ユーザー操作（クリック）の文脈を保つため、fetchの前・awaitせずに要求する
    // （iOS Safariはユーザー操作から離れたタイミングでの取得を拒否する場合がある）。
    void requestWakeLock();

    try {
      const { recordingSession } = await requestJson<RecordingSessionResponse>(
        "/api/recording-sessions",
        { method: "POST", body: { clientStartedAt } },
      );
      sessionIdRef.current = recordingSession.id;
      recordingRef.current = true;
      setStartedAt(recordingSession.startedAt);
      setRecordingStartedAtMs(clientStartedAtMs);
      setPhase("recording");

      const generation = watchGenerationRef.current;
      watchIdRef.current = navigator.geolocation.watchPosition(
        (position) => handlePosition(position, generation),
        (positionError) => {
          if (generation === watchGenerationRef.current) handleGeolocationError(positionError);
        },
        WATCH_OPTIONS,
      );
      startBatchTimer();

      if (extendedCollection) {
        const preStartMode = preStartTransportRef.current;
        if (preStartMode) {
          transportQueueRef.current.push({
            clientEventId: crypto.randomUUID(),
            mode: preStartMode,
            at: clientStartedAt,
          });
        }
        void flushAnnotations();
      }
    } catch (cause) {
      releaseWakeLock();
      setError(cause instanceof Error ? cause.message : "Recording Sessionの作成に失敗しました。");
      setPhase("error");
    }
  }, [
    user,
    extendedCollection,
    handleGeolocationError,
    handlePosition,
    startBatchTimer,
    requestWakeLock,
    releaseWakeLock,
    flushAnnotations,
  ]);

  const selectTransportMode = useCallback((mode: TransportMode) => {
    setTransportMode(mode);
    if (!recordingRef.current) {
      preStartTransportRef.current = mode;
      return;
    }
    transportQueueRef.current.push({
      clientEventId: crypto.randomUUID(),
      mode,
      at: new Date().toISOString(),
    });
    void flushAnnotations();
  }, [flushAnnotations]);

  const changeStartMood = useCallback((value: MoodValue | null) => {
    setStartMood(value);
    // 上書きのたびに回答時刻を端末時刻で更新する。記録開始前の回答は開始後にまとめて送る。
    pendingStartMoodRef.current = { value, answeredAt: new Date().toISOString() };
    if (recordingRef.current) void flushAnnotations();
  }, [flushAnnotations]);

  // finishRecordingはエラー後に同じsessionIdで再試行できるよう設計する。
  // PATCH（終了）・POST /api/journeys はどちらも再実行してよい（終了済みは無害、Journey作成は冪等）。
  const finishRecording = useCallback(async () => {
    const sid = sessionIdRef.current;
    if (!sid) return;

    if (clientEndedAtRef.current === null) {
      clientEndedAtRef.current = new Date().toISOString();
    }
    if (recordingRef.current) {
      recordingRef.current = false;
      stopGpsWatch();
      stopBatchTimer();
    }
    releaseWakeLock();
    setError(null);
    setPhase("finishing");

    try {
      while (flushingRef.current || annotationsFlushingRef.current) {
        await new Promise((resolve) => window.setTimeout(resolve, 100));
      }
      if (bufferRef.current.length > 0) {
        const remaining = bufferRef.current;
        bufferRef.current = [];
        try {
          await sendLocationSamples(sid, remaining);
        } catch (cause) {
          bufferRef.current = [...remaining, ...bufferRef.current];
          throw cause;
        }
      }

      // 移動手段・開始時の気分はセッションが記録中のうちに送り切る（終了後は受け付けないため）。
      await flushAnnotations();
      if (transportQueueRef.current.length > 0 || pendingStartMoodRef.current !== null) {
        throw new Error("移動手段・気分の送信に失敗しました。通信状況を確認して再試行してください。");
      }

      try {
        await requestJson(`/api/recording-sessions/${sid}`, {
          method: "PATCH",
          body: { clientEndedAt: clientEndedAtRef.current },
        });
      } catch (cause) {
        const alreadyEnded = cause instanceof Error && cause.message.includes("すでに終了");
        if (!alreadyEnded) throw cause;
      }

      // 終了時の天気（最後の位置サンプルの座標）。結果は待たず、失敗しても終了処理は止めない。
      // 届かなかった場合も、結果画面がもう一度要求する。
      if (extendedCollection) {
        void fetch(`/api/recording-sessions/${sid}/weather`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ timing: "end" }),
        }).catch(() => {});
      }

      const { journey } = await requestJson<JourneyResponse>("/api/journeys", {
        method: "POST",
        body: { sessionId: sid },
      });

      router.push(`/journey/${journey.id}/result`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "予期しないエラーが発生しました。");
      setPhase("error");
    }
  }, [router, stopGpsWatch, stopBatchTimer, releaseWakeLock, flushAnnotations, extendedCollection]);

  useEffect(() => {
    if (phase !== "recording") return;
    const initialId = window.setTimeout(() => setNow(new Date()), 0);
    const intervalId = window.setInterval(() => setNow(new Date()), 1_000);
    return () => {
      window.clearTimeout(initialId);
      window.clearInterval(intervalId);
    };
  }, [phase]);

  // Wake Lockはページが非表示になると自動解除されるため、記録中に再表示されたら再取得する。
  useEffect(() => {
    if (phase !== "recording") return;
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible" && recordingRef.current && wakeLockRef.current === null) {
        void requestWakeLock();
      }
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [phase, requestWakeLock]);

  useEffect(() => {
    return () => {
      stopGpsWatch();
      stopBatchTimer();
      releaseWakeLock();
    };
  }, [stopGpsWatch, stopBatchTimer, releaseWakeLock]);

  const recording = phase === "recording";
  const canStart = phase === "idle";
  const canFinish = phase === "recording" || phase === "error";
  const elapsedMs = startedAt && now ? now.getTime() - new Date(startedAt).getTime() : 0;
  const gpsStale =
    recording && now !== null && recordingStartedAtMs !== null &&
    isGpsStale(now.getTime(), lastSampleAtMs, recordingStartedAtMs);
  const annotationsEditable = phase === "idle" || phase === "recording";

  // 刷新後の表示（A6）。上の状態・処理はそのまま使い、表示だけを RecordingScreenView に任せる。
  // UI_FLAGS.recordingScreen が false なら、下の刷新前の表示（変更なし）になる。
  if (UI_FLAGS.recordingScreen) {
    return (
      <RecordingScreenView
        phase={phase}
        authChecked={authChecked}
        signedIn={user !== null}
        hasSession={startedAt !== null}
        elapsedMs={elapsedMs}
        sampleCount={sampleCount}
        gpsStale={gpsStale}
        gpsError={gpsError}
        uploadWarning={uploadWarning}
        annotationWarning={annotationWarning}
        error={error}
        wakeLockStatus={wakeLockStatus}
        extendedCollection={extendedCollection}
        transportMode={transportMode}
        startMood={startMood}
        annotationsEditable={annotationsEditable}
        canStart={canStart}
        canFinish={canFinish}
        onStart={() => void startRecording()}
        onFinish={() => void finishRecording()}
        onSelectTransport={selectTransportMode}
        onChangeStartMood={changeStartMood}
      />
    );
  }

  return (
    <>
      {authChecked && !user && (
        <p className="error" role="alert">
          <strong>未ログイン:</strong> <a href="/auth">/auth</a> からログインしてください。
        </p>
      )}

      <section className={`recording-panel ${recording ? "is-recording" : ""}`} aria-live="polite">
        <span className="recording-indicator" aria-hidden="true" />
        <strong>{formatDuration(elapsedMs)}</strong>
        {recording && <span className="recording-sample-count">位置 {sampleCount}件</span>}
      </section>

      {gpsStale && (
        <p className="error" role="alert">
          <strong>位置情報が{Math.round(GPS_STALE_WARNING_MS / 1_000)}秒以上届いていません。</strong>
          画面を点けたままこのページを開いておき、端末の位置情報がオンになっているか確認してください。地下鉄やトンネルなどでは届かないことがあり、その場合はそのまま記録を続けて構いません。
        </p>
      )}

      <div className="actions">
        <button type="button" onClick={() => void startRecording()} disabled={!canStart}>
          記録開始
        </button>
        <button type="button" onClick={() => void finishRecording()} disabled={!canFinish}>
          {phase === "error" ? "再試行" : "記録終了"}
        </button>
      </div>

      {phase === "finishing" && <p className="notice">記録を保存しています…</p>}
      {recording && wakeLockStatus === "active" && <p className="notice">画面の自動消灯を防止中</p>}
      {recording && wakeLockStatus === "unavailable" && (
        <p className="notice">
          この端末では画面の自動ロックを防止できません。画面が消えると位置が記録されない場合があるため、記録中はこの画面を開いたままにしてください。
        </p>
      )}
      {gpsError && <p className="error" role="alert"><strong>Geolocationエラー:</strong> {gpsError}</p>}
      {uploadWarning && <p className="notice">{uploadWarning}</p>}
      {annotationWarning && <p className="notice">{annotationWarning}</p>}
      {error && <p className="error" role="alert"><strong>エラー:</strong> {error}</p>}

      {extendedCollection && (
        <section className="annotation-panel" aria-label="移動手段と気分">
          <TransportPicker
            legend={recording ? "いまの移動手段（乗り換えたら押してください）" : "移動手段"}
            value={transportMode}
            onSelect={selectTransportMode}
            disabled={!annotationsEditable}
          />
          <MoodPicker
            legend="記録開始時の気分"
            value={startMood}
            onChange={changeStartMood}
            disabled={!annotationsEditable}
          />
        </section>
      )}
    </>
  );
}
