import { isTransportMode } from "./types.ts";
import type { TransportMode, TransportSegment, TransportTimelineItem } from "./types.ts";

/**
 * 移動手段タイムラインの純粋関数群（DBアクセスなし）。サーバーの入力検証と、
 * 事後修正画面の編集操作（分割・時刻入力）の両方で使う。
 *
 * 区間は半開区間 [startedAt, endedAt)。endedAtがnullの区間は終了時刻不明で、
 * タイムラインの最後の1区間だけに許す。区間同士の重なりは不可、隙間は「未回答」として許す。
 */

/** セッションの開始・終了時刻から前後にはみ出してよい幅（端末時計の誤差や操作の遅れを吸収する）。 */
export const TIMELINE_BOUNDS_TOLERANCE_MS = 10 * 60_000;
/** 1セッションで保存できる区間数の上限。 */
export const MAX_TIMELINE_SEGMENTS = 50;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type TimelineBounds = { startMs: number; endMs: number };

export type TimelineResult =
  | { ok: true; items: TransportTimelineItem[] }
  | { ok: false; error: string };

type SessionTimes = {
  startedAt: string;
  endedAt: string | null;
  clientStartedAt: string | null;
  clientEndedAt: string | null;
};

/**
 * セッションの時間範囲（端末時刻を優先）。終了前・終了時刻不明ならnowMsを終点にする。
 */
export function sessionTimelineBounds(session: SessionTimes, nowMs: number): TimelineBounds {
  const startMs = Date.parse(session.clientStartedAt ?? session.startedAt);
  const endIso = session.clientEndedAt ?? session.endedAt;
  const endMs = endIso ? Date.parse(endIso) : nowMs;
  return { startMs, endMs: Math.max(startMs, endMs) };
}

/** APIのリクエストボディ（unknown）を区間の配列として読み取る。形の検証のみ。 */
export function parseTimelineItems(raw: unknown): TimelineResult {
  if (!Array.isArray(raw)) return { ok: false, error: "segmentsは配列で指定してください。" };
  if (raw.length > MAX_TIMELINE_SEGMENTS) {
    return { ok: false, error: `区間は${MAX_TIMELINE_SEGMENTS}件までです。` };
  }
  const items: TransportTimelineItem[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      return { ok: false, error: "segmentsの各要素はオブジェクトで指定してください。" };
    }
    const { id, mode, startedAt, endedAt } = entry as Record<string, unknown>;
    if (id !== undefined && (typeof id !== "string" || !UUID_PATTERN.test(id))) {
      return { ok: false, error: "idは省略するか既存区間のIDを指定してください。" };
    }
    if (!isTransportMode(mode)) return { ok: false, error: "移動手段の値が不正です。" };
    if (typeof startedAt !== "string") return { ok: false, error: "startedAtは必須です。" };
    if (endedAt !== null && typeof endedAt !== "string") {
      return { ok: false, error: "endedAtは文字列またはnullで指定してください。" };
    }
    items.push({ ...(id === undefined ? {} : { id }), mode, startedAt, endedAt });
  }
  return { ok: true, items };
}

/**
 * タイムラインの整合性を検証し、開始時刻順に並べ・時刻をISO文字列に正規化して返す。
 */
export function validateTimeline(
  items: readonly TransportTimelineItem[],
  bounds: TimelineBounds,
  toleranceMs: number = TIMELINE_BOUNDS_TOLERANCE_MS,
): TimelineResult {
  if (items.length > MAX_TIMELINE_SEGMENTS) {
    return { ok: false, error: `区間は${MAX_TIMELINE_SEGMENTS}件までです。` };
  }

  const parsed: { item: TransportTimelineItem; startMs: number; endMs: number | null }[] = [];
  const seenIds = new Set<string>();
  for (const item of items) {
    const startMs = Date.parse(item.startedAt);
    const endMs = item.endedAt === null ? null : Date.parse(item.endedAt);
    if (!Number.isFinite(startMs) || (endMs !== null && !Number.isFinite(endMs))) {
      return { ok: false, error: "時刻の形式が不正です。" };
    }
    if (endMs !== null && endMs <= startMs) {
      return { ok: false, error: "区間の終了時刻は開始時刻より後にしてください。" };
    }
    if (startMs < bounds.startMs - toleranceMs || startMs > bounds.endMs + toleranceMs ||
        (endMs !== null && endMs > bounds.endMs + toleranceMs)) {
      return { ok: false, error: "区間は記録の開始から終了までの範囲で指定してください。" };
    }
    if (item.id !== undefined) {
      if (seenIds.has(item.id)) return { ok: false, error: "同じ区間が重複しています。" };
      seenIds.add(item.id);
    }
    parsed.push({ item, startMs, endMs });
  }

  parsed.sort((a, b) => a.startMs - b.startMs);
  for (let index = 1; index < parsed.length; index += 1) {
    const previous = parsed[index - 1];
    const current = parsed[index];
    if (previous.endMs === null) {
      return { ok: false, error: "終了時刻が不明な区間は最後の区間にだけ設定できます。" };
    }
    if (previous.endMs > current.startMs) {
      return { ok: false, error: "区間どうしが重なっています。" };
    }
  }

  return {
    ok: true,
    items: parsed.map(({ item, startMs, endMs }) => ({
      ...(item.id === undefined ? {} : { id: item.id }),
      mode: item.mode,
      startedAt: new Date(startMs).toISOString(),
      endedAt: endMs === null ? null : new Date(endMs).toISOString(),
    })),
  };
}

/** 保存済みの区間を、編集用のタイムライン項目（id付き＝変更しなければそのまま残る）に変換する。 */
export function toTimelineItems(segments: readonly TransportSegment[]): TransportTimelineItem[] {
  return segments.map((segment) => ({
    id: segment.id,
    mode: segment.mode,
    startedAt: segment.startedAt,
    endedAt: segment.endedAt,
  }));
}

/** ある時刻に有効な移動手段（区間外・隙間ならnull）。位置サンプルや曲の時刻との突き合わせに使う。 */
export function modeAtTime(
  items: readonly Pick<TransportTimelineItem, "mode" | "startedAt" | "endedAt">[],
  atMs: number,
): TransportMode | null {
  for (const item of items) {
    const startMs = Date.parse(item.startedAt);
    const endMs = item.endedAt === null ? Number.POSITIVE_INFINITY : Date.parse(item.endedAt);
    if (atMs >= startMs && atMs < endMs) return item.mode;
  }
  return null;
}

type EditableItem = { id?: string; startedAt: string; endedAt: string | null };

function containsStrictly(item: EditableItem, atMs: number) {
  const startMs = Date.parse(item.startedAt);
  const endMs = item.endedAt === null ? Number.POSITIVE_INFINITY : Date.parse(item.endedAt);
  return atMs > startMs && atMs < endMs;
}

/**
 * atMsを含む区間を2つに分割する（「この曲の開始時刻で乗り換えた」操作）。
 * 後半の区間はmakeSecondで作る（編集画面では手段を未選択にして参加者に選ばせる）。
 * 分割された区間は内容が変わるため前半からidを外す（保存時に元の行はsupersededになり、
 * 2つの区間がsource=postで追加される）。atMsを含む区間がなければnull。
 */
export function splitTimelineAt<T extends EditableItem>(
  items: readonly T[],
  atMs: number,
  makeSecond: (target: T, atIso: string) => T,
): T[] | null {
  const index = items.findIndex((item) => containsStrictly(item, atMs));
  if (index === -1) return null;

  const target = items[index];
  const atIso = new Date(atMs).toISOString();
  const first: T = { ...target, endedAt: atIso };
  delete first.id;
  return [...items.slice(0, index), first, makeSecond(target, atIso), ...items.slice(index + 1)];
}

/**
 * どの区間にも含まれない時刻（隙間・タイムラインが空）に、そこから次の区間の開始
 * （無ければ記録終了）までの新しい区間を挿入する。atMsが既存区間の内側ならnull。
 */
export function insertSegmentAt<T extends EditableItem>(
  items: readonly T[],
  atMs: number,
  boundsEndMs: number,
  makeItem: (startedAt: string, endedAt: string) => T,
): T[] | null {
  const inside = items.some((item) => {
    const startMs = Date.parse(item.startedAt);
    const endMs = item.endedAt === null ? Number.POSITIVE_INFINITY : Date.parse(item.endedAt);
    return atMs >= startMs && atMs < endMs;
  });
  if (inside) return null;

  const nextStartMs = items
    .map((item) => Date.parse(item.startedAt))
    .filter((startMs) => startMs > atMs)
    .reduce((min, startMs) => Math.min(min, startMs), Number.POSITIVE_INFINITY);
  const endMs = Math.min(nextStartMs, boundsEndMs);
  if (endMs <= atMs) return null;

  const inserted = makeItem(new Date(atMs).toISOString(), new Date(endMs).toISOString());
  return [...items, inserted].sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt));
}

const pad2 = (value: number) => String(value).padStart(2, "0");

/** ローカル時刻の "HH:MM"（withSecondsなら "HH:MM:SS"）。 */
export function formatTimeOfDay(ms: number, withSeconds = false): string {
  const date = new Date(ms);
  const base = `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
  return withSeconds ? `${base}:${pad2(date.getSeconds())}` : base;
}

/**
 * <input type="time">の "HH:MM"（または "HH:MM:SS"）を、referenceMsに最も近い日付の
 * ローカル時刻として解釈する。日付をまたぐ記録（23:50〜00:20など）でも、編集前の値に
 * 最も近い日付が選ばれる。不正な入力ならnull。
 */
export function resolveTimeOfDay(value: string, referenceMs: number): number | null {
  const match = /^(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(value);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = match[3] === undefined ? 0 : Number(match[3]);
  if (hours > 23 || minutes > 59 || seconds > 59) return null;

  let best: number | null = null;
  for (const dayOffset of [-1, 0, 1]) {
    const candidate = new Date(referenceMs);
    candidate.setDate(candidate.getDate() + dayOffset);
    candidate.setHours(hours, minutes, seconds, 0);
    const ms = candidate.getTime();
    if (best === null || Math.abs(ms - referenceMs) < Math.abs(best - referenceMs)) best = ms;
  }
  return best;
}
