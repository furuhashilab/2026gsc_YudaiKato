import { isMood, isMoodTiming, MOOD_NOTE_MAX_LENGTH } from "./types.ts";
import type { SetMoodInput } from "./types.ts";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type MoodInputResult = { ok: true; input: SetMoodInput } | { ok: false; error: string };

/** DBのchar_lengthと同じくUnicodeコードポイント数で数える（絵文字1文字=1）。 */
export function countNoteCharacters(note: string): number {
  return [...note].length;
}

/**
 * otherのときだけメモを受け付ける。前後の空白は除き、空ならnull。
 * other以外でメモが送られた場合は無視してnullにする（UIで選択を切り替えたときの残骸を保存しない）。
 */
export function normalizeMoodNote(mood: SetMoodInput["mood"], note: unknown): string | null {
  if (mood !== "other" || typeof note !== "string") return null;
  const trimmed = note.trim();
  return trimmed === "" ? null : trimmed;
}

/**
 * 気分APIのリクエストボディを検証する。answeredAtは呼び出し側で端末時刻として
 * 検証済み（parseClientTimestamp）の値を渡す。
 */
export function parseMoodInput(raw: unknown, answeredAt: string): MoodInputResult {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "リクエストの形式が不正です。" };
  }
  const { timing, listeningEventId, mood, note } = raw as Record<string, unknown>;

  if (!isMoodTiming(timing)) return { ok: false, error: "timingの値が不正です。" };
  if (mood !== null && !isMood(mood)) return { ok: false, error: "気分の値が不正です。" };

  let eventId: string | null = null;
  if (timing === "retrospective") {
    if (typeof listeningEventId !== "string" || !UUID_PATTERN.test(listeningEventId)) {
      return { ok: false, error: "曲ごとの気分にはlisteningEventIdが必要です。" };
    }
    eventId = listeningEventId;
  } else if (listeningEventId !== undefined && listeningEventId !== null) {
    return { ok: false, error: "開始時・終了時の気分にlisteningEventIdは指定できません。" };
  }

  const normalizedNote = normalizeMoodNote(mood, note);
  if (normalizedNote !== null && countNoteCharacters(normalizedNote) > MOOD_NOTE_MAX_LENGTH) {
    return { ok: false, error: `メモは${MOOD_NOTE_MAX_LENGTH}文字以内で入力してください。` };
  }

  return {
    ok: true,
    input: { timing, listeningEventId: eventId, mood, note: normalizedNote, answeredAt },
  };
}
