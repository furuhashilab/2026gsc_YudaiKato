/** 移動手段の選択肢（研究者決定 2026-12-03）。地下鉄は train に含める。 */
export const TRANSPORT_MODES = ["walk", "bicycle", "train", "bus", "car", "other"] as const;
export type TransportMode = (typeof TRANSPORT_MODES)[number];

export const TRANSPORT_MODE_LABELS: Record<TransportMode, string> = {
  walk: "徒歩",
  bicycle: "自転車",
  train: "電車",
  bus: "バス",
  car: "車",
  other: "その他",
};

/** 画面に添える補足（「地下鉄は電車に含む」）。 */
export const TRANSPORT_MODE_HINT = "地下鉄は「電車」に含みます。";

export function isTransportMode(value: unknown): value is TransportMode {
  return typeof value === "string" && (TRANSPORT_MODES as readonly string[]).includes(value);
}

/** live = 記録中の切替、post = 結果画面での事後修正・追加。 */
export type TransportSegmentSource = "live" | "post";

/** transport_segmentsの有効な（superseded_atがNULLの）1行。時刻はすべて端末時刻。 */
export type TransportSegment = {
  id: string;
  sessionId: string;
  mode: TransportMode;
  startedAt: string;
  /** NULLは終了時刻不明（記録中、または終了操作をせずに画面を閉じた場合）。 */
  endedAt: string | null;
  source: TransportSegmentSource;
  createdAt: string;
};

/** 事後修正APIへ送る1区間。既存行を変更せず残す場合はidを付ける。 */
export type TransportTimelineItem = {
  id?: string;
  mode: TransportMode;
  startedAt: string;
  endedAt: string | null;
};
