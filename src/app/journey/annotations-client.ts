import type { Mood, MoodTiming } from "@/lib/mood-responses";
import type { TransportMode, TransportSegmentSource } from "@/lib/transport-segments";

/** GET /api/journeys/[id]/annotations のレスポンス。 */
export type JourneyAnnotations = {
  extendedCollection: boolean;
  session: {
    id: string;
    status: "recording" | "completed" | "cancelled";
    startedAt: string;
    endedAt: string | null;
    clientStartedAt: string | null;
    clientEndedAt: string | null;
  };
  tracks: {
    listeningEventId: string;
    trackName: string;
    artistName: string;
    startedAt: string;
    /** falseなら開始時刻が不明（startedAtは仮置き）。 */
    startTimeKnown: boolean;
    endedAt: string | null;
    estimatedEndedAt: string | null;
  }[];
  moods: {
    timing: MoodTiming;
    listeningEventId: string | null;
    mood: Mood;
    note: string | null;
    answeredAt: string;
  }[];
  transportSegments: {
    id: string;
    mode: TransportMode;
    startedAt: string;
    endedAt: string | null;
    source: TransportSegmentSource;
  }[];
  weather: {
    timing: "start" | "end";
    status: "ok" | "failed" | "no_location";
    dt: string | null;
    weatherMain: string | null;
    weatherDescription: string | null;
    tempC: number | null;
    rain1hMm: number | null;
    errorCode: string | null;
  }[];
  gpsPoints: { t: string; lon: number; lat: number }[];
};

export async function requestJson<T>(
  url: string,
  options: { method?: string; body?: unknown } = {},
): Promise<T> {
  const init: RequestInit = { method: options.method ?? "GET", cache: "no-store" };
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
    throw new Error(message);
  }
  return data as T;
}

export function fetchJourneyAnnotations(
  journeyId: string,
  options: { includeGps?: boolean } = {},
): Promise<JourneyAnnotations> {
  const query = options.includeGps ? "?include=gps" : "";
  return requestJson<JourneyAnnotations>(`/api/journeys/${journeyId}/annotations${query}`);
}

/** 気分を上書き保存（mood=nullで取り消し）。answeredAtは操作時の端末時刻。 */
export async function saveMood(
  sessionId: string,
  input: { timing: MoodTiming; listeningEventId?: string; mood: Mood | null; note: string | null },
): Promise<void> {
  await requestJson(`/api/recording-sessions/${sessionId}/moods`, {
    method: "PUT",
    body: { ...input, answeredAt: new Date().toISOString() },
  });
}

/**
 * 曲一覧の時刻表示。開始時刻が分かる曲は開始時刻（HH:MM:SS）、分からない曲は
 * 「開始時刻不明（終了 HH:MM）」と表示する（仮置きの値を開始時刻として見せない）。
 */
export function formatTrackTime(track: JourneyAnnotations["tracks"][number]): string {
  if (track.startTimeKnown) return formatClock(track.startedAt);
  const end = track.endedAt ?? track.startedAt;
  const endLabel = new Date(end).toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit" });
  return `開始時刻不明（終了 ${endLabel}）`;
}

/** 曲の開始時刻などの表示用（ローカル時刻 HH:MM:SS）。 */
export function formatClock(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}
