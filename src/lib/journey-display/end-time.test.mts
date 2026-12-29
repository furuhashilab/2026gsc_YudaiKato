import assert from "node:assert/strict";
import { test } from "node:test";

import { journeyEndedAt, journeyEndedAtFromSessions } from "./end-time.ts";

const SESSION_END = "2026-12-28T05:19:00.000Z";

test("recording_sessions.ended_at を Journey の終了時刻にする", () => {
  assert.equal(journeyEndedAt({ sessionId: "s1" }, { id: "s1", endedAt: SESSION_END }), SESSION_END);
});

test("journeys.ended_at（常に null）の値は見ない", () => {
  const journey = { sessionId: "s1", endedAt: null as string | null };
  assert.equal(journeyEndedAt(journey, { id: "s1", endedAt: SESSION_END }), SESSION_END);
  const written = { sessionId: "s1", endedAt: "2000-01-01T00:00:00.000Z" };
  assert.equal(journeyEndedAt(written, { id: "s1", endedAt: SESSION_END }), SESSION_END);
});

test("セッションが終了していないときは null", () => {
  assert.equal(journeyEndedAt({ sessionId: "s1" }, { id: "s1", endedAt: null }), null);
});

test("セッションが見つからない・別のセッションのときは null", () => {
  assert.equal(journeyEndedAt({ sessionId: "s1" }, null), null);
  assert.equal(journeyEndedAt({ sessionId: "s1" }, undefined), null);
  assert.equal(journeyEndedAt({ sessionId: "s1" }, { id: "s2", endedAt: SESSION_END }), null);
});

test("一覧用：Journey ごとに自分のセッションの終了時刻を引く", () => {
  const endedAtOf = journeyEndedAtFromSessions([
    { id: "s1", endedAt: SESSION_END },
    { id: "s2", endedAt: null },
  ]);
  assert.equal(endedAtOf({ sessionId: "s1" }), SESSION_END);
  assert.equal(endedAtOf({ sessionId: "s2" }), null);
  assert.equal(endedAtOf({ sessionId: "s3" }), null);
});
