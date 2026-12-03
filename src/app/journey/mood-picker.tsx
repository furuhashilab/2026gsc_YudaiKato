"use client";

import { useId, useState } from "react";

import {
  countNoteCharacters,
  MOOD_LABELS,
  MOOD_NOTE_MAX_LENGTH,
  MOOD_NOTE_PLACEHOLDER,
  MOODS,
} from "@/lib/mood-responses";
import type { Mood } from "@/lib/mood-responses";

export type MoodValue = { mood: Mood; note: string | null };

type Props = {
  legend: string;
  /** null = 未回答。初期値は持たない。 */
  value: MoodValue | null;
  onChange: (next: MoodValue | null) => void;
  disabled?: boolean;
  /** 保存状態などの補足（「保存しました」「保存に失敗しました」など）。 */
  status?: string | null;
};

/**
 * ゼミ論から継承した気分の4択（happy / soso / sad / other）。任意回答で、未回答を許す。
 * otherを選んだときだけ120字までの任意メモを入力でき、入力欄から離れたときに保存する。
 */
export function MoodPicker({ legend, value, onChange, disabled = false, status = null }: Props) {
  const noteId = useId();
  const [noteDraft, setNoteDraft] = useState(value?.note ?? "");
  const noteLength = countNoteCharacters(noteDraft.trim());
  const noteTooLong = noteLength > MOOD_NOTE_MAX_LENGTH;

  const normalizedDraft = () => {
    const trimmed = noteDraft.trim();
    return trimmed === "" ? null : trimmed;
  };

  const selectMood = (mood: Mood) => {
    if (value?.mood === mood) return;
    onChange({ mood, note: mood === "other" && !noteTooLong ? normalizedDraft() : null });
  };

  const commitNote = () => {
    if (value?.mood !== "other" || noteTooLong) return;
    const note = normalizedDraft();
    if (note !== value.note) onChange({ mood: "other", note });
  };

  return (
    <fieldset className="choice-group" disabled={disabled}>
      <legend>{legend}<span className="optional-tag">任意</span></legend>
      <div className="choice-buttons">
        {MOODS.map((mood) => (
          <button
            key={mood}
            type="button"
            className={value?.mood === mood ? "is-selected" : ""}
            aria-pressed={value?.mood === mood}
            onClick={() => selectMood(mood)}
          >
            {MOOD_LABELS[mood]}
          </button>
        ))}
        {value && (
          <button type="button" className="choice-clear" onClick={() => onChange(null)}>
            回答を取り消す
          </button>
        )}
      </div>
      {value?.mood === "other" && (
        <label htmlFor={noteId} className="choice-note">
          <input
            id={noteId}
            type="text"
            placeholder={MOOD_NOTE_PLACEHOLDER}
            aria-label={MOOD_NOTE_PLACEHOLDER}
            value={noteDraft}
            onChange={(event) => setNoteDraft(event.target.value)}
            onBlur={commitNote}
            onKeyDown={(event) => {
              if (event.key === "Enter") commitNote();
            }}
            aria-invalid={noteTooLong}
          />
          <span className={noteTooLong ? "choice-note-count is-over" : "choice-note-count"}>
            {noteLength}/{MOOD_NOTE_MAX_LENGTH}
          </span>
        </label>
      )}
      {status && <p className="choice-status">{status}</p>}
    </fieldset>
  );
}
