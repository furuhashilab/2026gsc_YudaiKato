/** ゼミ論（2025gsc）から継承した4択。 */
export const MOODS = ["happy", "soso", "sad", "other"] as const;
export type Mood = (typeof MOODS)[number];

/**
 * 画面表示ラベル。ゼミ論との比較の前提をそろえるため、ゼミ論と同じ英語ラベルを
 * そのまま表示し、日本語訳は付けない（研究者決定 2026-12-03）。
 */
export const MOOD_LABELS: Record<Mood, string> = {
  happy: "happy",
  soso: "soso",
  sad: "sad",
  other: "other",
};

/** other選択時のメモ欄のプレースホルダ（ゼミ論と同じ文言）。 */
export const MOOD_NOTE_PLACEHOLDER = "moodメモ（任意）";

/** DBの既定値と同じ。設問の文言・選択肢を変えたら新しい値にする。 */
export const MOOD_INSTRUMENT_VERSION = "2025gsc-4choice-v1";
/** other選択時の任意メモの上限（文字数＝Unicodeコードポイント数、DBのchar_lengthと一致）。 */
export const MOOD_NOTE_MAX_LENGTH = 120;

/** start/end = 記録の開始時・終了時、retrospective = 結果画面で曲ごとに振り返って回答。 */
export const MOOD_TIMINGS = ["start", "end", "retrospective"] as const;
export type MoodTiming = (typeof MOOD_TIMINGS)[number];

export function isMood(value: unknown): value is Mood {
  return typeof value === "string" && (MOODS as readonly string[]).includes(value);
}

export function isMoodTiming(value: unknown): value is MoodTiming {
  return typeof value === "string" && (MOOD_TIMINGS as readonly string[]).includes(value);
}

/** mood_responsesの1行。行がない＝未回答（初期値は持たない）。 */
export type MoodResponse = {
  id: string;
  sessionId: string;
  timing: MoodTiming;
  listeningEventId: string | null;
  mood: Mood;
  note: string | null;
  instrumentVersion: string;
  /** 最後に回答（上書き）した端末時刻。 */
  answeredAt: string;
  createdAt: string;
  updatedAt: string;
};

/** 回答の設定（moodがnullなら回答の取り消し＝行の削除）。 */
export type SetMoodInput = {
  timing: MoodTiming;
  listeningEventId: string | null;
  mood: Mood | null;
  note: string | null;
  answeredAt: string;
};
