import assert from "node:assert/strict";
import test from "node:test";

import { firstTransportMode, journeyDisplayName, timeOfDayLabel } from "./journey-name.ts";

/** JST の日時（"2026-12-10T17:30"）→ ISO（UTC）。 */
const jst = (local: string) => new Date(`${local}:00+09:00`).toISOString();

test("title があればそのまま使う", () => {
  assert.equal(journeyDisplayName({ title: "大学からの帰り道", startedAt: jst("2026-12-10T17:30"), firstTransportMode: "walk" }), "大学からの帰り道");
});

test("title が null・空白なら「日付＋時間帯＋最初の移動手段」", () => {
  assert.equal(journeyDisplayName({ title: null, startedAt: jst("2026-12-10T17:30"), firstTransportMode: "walk" }), "12月10日 夕方の徒歩");
  assert.equal(journeyDisplayName({ title: "  ", startedAt: jst("2026-12-10T08:00"), firstTransportMode: "train" }), "12月10日 朝の電車");
});

test("移動手段が無ければ「Journey」", () => {
  assert.equal(journeyDisplayName({ title: null, startedAt: jst("2026-12-10T12:00"), firstTransportMode: null }), "12月10日 昼のJourney");
});

test("日付と時間帯は JST で判定する（UTC では前日になる時刻）", () => {
  // JST 12/11 07:00 = UTC 12/10 22:00
  assert.equal(journeyDisplayName({ title: null, startedAt: "2026-12-10T22:00:00.000Z", firstTransportMode: "bus" }), "12月11日 朝のバス");
});

test("時間帯の境界（開始の時を含む）", () => {
  const cases: [number, string][] = [
    [0, "夜"], [4, "夜"], [5, "朝"], [9, "朝"], [10, "昼"], [15, "昼"], [16, "夕方"], [18, "夕方"], [19, "夜"], [23, "夜"],
  ];
  for (const [hour, label] of cases) assert.equal(timeOfDayLabel(hour), label, `${hour}時`);
});

test("境界の分：4:59 は夜、5:00 は朝、18:59 は夕方、19:00 は夜", () => {
  const name = (local: string) => journeyDisplayName({ title: null, startedAt: jst(local), firstTransportMode: null });
  assert.equal(name("2026-12-10T04:59"), "12月10日 夜のJourney");
  assert.equal(name("2026-12-10T05:00"), "12月10日 朝のJourney");
  assert.equal(name("2026-12-10T18:59"), "12月10日 夕方のJourney");
  assert.equal(name("2026-12-10T19:00"), "12月10日 夜のJourney");
});

test("開始時刻が不正なら手段だけ", () => {
  assert.equal(journeyDisplayName({ title: null, startedAt: "invalid", firstTransportMode: "car" }), "車");
});

test("最初の移動手段は開始時刻が最も早い区間（配列の順番に依存しない）", () => {
  assert.equal(firstTransportMode([]), null);
  assert.equal(
    firstTransportMode([
      { mode: "train", startedAt: jst("2026-12-10T17:45") },
      { mode: "walk", startedAt: jst("2026-12-10T17:30") },
    ]),
    "walk",
  );
});
