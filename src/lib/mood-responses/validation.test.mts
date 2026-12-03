import assert from "node:assert/strict";
import test from "node:test";

import {
  MOOD_INSTRUMENT_VERSION,
  MOOD_LABELS,
  MOOD_NOTE_MAX_LENGTH,
  MOOD_NOTE_PLACEHOLDER,
  MOODS,
} from "./types.ts";
import { countNoteCharacters, normalizeMoodNote, parseMoodInput } from "./validation.ts";

const AT = "2026-12-03T09:00:00.000Z";
const EVENT_ID = "33333333-3333-4333-8333-333333333333";

test("the instrument inherits the 2025gsc 4-choice set", () => {
  assert.deepEqual([...MOODS], ["happy", "soso", "sad", "other"]);
  assert.equal(MOOD_INSTRUMENT_VERSION, "2025gsc-4choice-v1");
});

test("labels and the note placeholder match the 2025gsc paper (no Japanese translation)", () => {
  for (const mood of MOODS) assert.equal(MOOD_LABELS[mood], mood);
  assert.equal(MOOD_NOTE_PLACEHOLDER, "moodメモ（任意）");
});

test("start/end answers need no listening event and reject one", () => {
  assert.deepEqual(parseMoodInput({ timing: "start", mood: "happy" }, AT), {
    ok: true,
    input: { timing: "start", listeningEventId: null, mood: "happy", note: null, answeredAt: AT },
  });
  assert.equal(parseMoodInput({ timing: "end", mood: "sad", listeningEventId: EVENT_ID }, AT).ok, false);
});

test("retrospective answers require a UUID listening event", () => {
  assert.equal(parseMoodInput({ timing: "retrospective", mood: "soso" }, AT).ok, false);
  assert.equal(parseMoodInput({ timing: "retrospective", mood: "soso", listeningEventId: "1" }, AT).ok, false);
  const result = parseMoodInput({ timing: "retrospective", mood: "soso", listeningEventId: EVENT_ID }, AT);
  assert.equal(result.ok && result.input.listeningEventId, EVENT_ID);
});

test("mood=null clears the answer; unknown values are rejected", () => {
  const cleared = parseMoodInput({ timing: "end", mood: null, note: "x" }, AT);
  assert.deepEqual(cleared, {
    ok: true,
    input: { timing: "end", listeningEventId: null, mood: null, note: null, answeredAt: AT },
  });
  assert.equal(parseMoodInput({ timing: "end", mood: "angry" }, AT).ok, false);
  assert.equal(parseMoodInput({ timing: "middle", mood: "happy" }, AT).ok, false);
  assert.equal(parseMoodInput({ timing: "end" }, AT).ok, false, "mood must be explicit (null to clear)");
  assert.equal(parseMoodInput(null, AT).ok, false);
});

test("note is kept only for other, trimmed, and limited to 120 code points", () => {
  assert.equal(normalizeMoodNote("happy", "memo"), null);
  assert.equal(normalizeMoodNote("other", "  "), null);
  assert.equal(normalizeMoodNote("other", " ねむい "), "ねむい");

  const atLimit = "あ".repeat(MOOD_NOTE_MAX_LENGTH);
  const result = parseMoodInput({ timing: "end", mood: "other", note: atLimit }, AT);
  assert.equal(result.ok && result.input.note, atLimit);
  assert.equal(parseMoodInput({ timing: "end", mood: "other", note: `${atLimit}あ` }, AT).ok, false);

  // Emoji count as one character each, matching PostgreSQL char_length.
  const emoji = "😀".repeat(MOOD_NOTE_MAX_LENGTH);
  assert.equal(emoji.length, MOOD_NOTE_MAX_LENGTH * 2);
  assert.equal(countNoteCharacters(emoji), MOOD_NOTE_MAX_LENGTH);
  assert.equal(parseMoodInput({ timing: "end", mood: "other", note: emoji }, AT).ok, true);
});
