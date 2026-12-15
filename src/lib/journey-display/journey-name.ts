import { TRANSPORT_MODE_LABELS } from "../transport-segments/types.ts";
import type { TransportMode } from "../transport-segments/types.ts";

/**
 * Journey の名称（表示専用。仕様書 §3.4）。DB には保存しない。
 *
 * journeys.title があればそれを使う。null（または空白だけ）なら、開始時刻から
 * 「日付＋時間帯＋最初の移動手段」を作る（例：12月10日 夕方の徒歩）。
 * 日付と時間帯は日本時間（JST）で判定する（サーバーの実行環境のタイムゾーンに依存させない）。
 */

/** 時間帯の境界（JST の時。開始の時を含み、次の境界の時を含まない）。 */
export const TIME_OF_DAY_BOUNDARIES = [
  { fromHour: 5, label: "朝" },
  { fromHour: 10, label: "昼" },
  { fromHour: 16, label: "夕方" },
  { fromHour: 19, label: "夜" },
] as const;

export type TimeOfDayLabel = (typeof TIME_OF_DAY_BOUNDARIES)[number]["label"];

/** 移動手段が無いときの名称の末尾。 */
export const JOURNEY_NAME_FALLBACK_SUFFIX = "Journey";

const JST_OFFSET_MS = 9 * 60 * 60 * 1_000;

function jstParts(startedAt: string): { month: number; day: number; hour: number } | null {
  const ms = Date.parse(startedAt);
  if (Number.isNaN(ms)) return null;
  const jst = new Date(ms + JST_OFFSET_MS);
  return { month: jst.getUTCMonth() + 1, day: jst.getUTCDate(), hour: jst.getUTCHours() };
}

/** 0〜23 時 → 時間帯。5 時より前は前日の「夜」の続きとして夜。 */
export function timeOfDayLabel(hour: number): TimeOfDayLabel {
  let label: TimeOfDayLabel = "夜";
  for (const boundary of TIME_OF_DAY_BOUNDARIES) {
    if (hour >= boundary.fromHour) label = boundary.label;
  }
  return label;
}

/** 有効な移動手段の区間のうち、開始時刻が最も早いものの手段。区間が無ければ null。 */
export function firstTransportMode(segments: { mode: TransportMode; startedAt: string }[]): TransportMode | null {
  let first: { mode: TransportMode; startedAtMs: number } | null = null;
  for (const segment of segments) {
    const startedAtMs = Date.parse(segment.startedAt);
    if (Number.isNaN(startedAtMs)) continue;
    if (!first || startedAtMs < first.startedAtMs) first = { mode: segment.mode, startedAtMs };
  }
  return first?.mode ?? null;
}

export function journeyDisplayName(input: {
  title: string | null;
  startedAt: string;
  firstTransportMode: TransportMode | null;
}): string {
  const title = input.title?.trim();
  if (title) return title;

  const parts = jstParts(input.startedAt);
  const suffix = input.firstTransportMode ? TRANSPORT_MODE_LABELS[input.firstTransportMode] : JOURNEY_NAME_FALLBACK_SUFFIX;
  if (!parts) return suffix;
  return `${parts.month}月${parts.day}日 ${timeOfDayLabel(parts.hour)}の${suffix}`;
}
