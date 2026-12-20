import assert from "node:assert/strict";
import { test } from "node:test";

import { groupByJstMonth, jstMonth, UNKNOWN_MONTH_LABEL } from "./month-groups.ts";

test("月は日本時間で決める（UTC では前月でも JST で翌月なら翌月）", () => {
  assert.deepEqual(jstMonth("2026-11-30T15:30:00.000Z"), { key: "2026-12", label: "2026年12月" });
  assert.deepEqual(jstMonth("2026-11-30T14:59:59.000Z"), { key: "2026-11", label: "2026年11月" });
  assert.equal(jstMonth("not a date"), null);
});

test("グループもグループの中も新しい順", () => {
  const groups = groupByJstMonth([
    { id: "nov", startedAt: "2026-11-10T00:00:00.000Z" },
    { id: "dec-early", startedAt: "2026-12-01T00:00:00.000Z" },
    { id: "jan", startedAt: "2027-01-02T00:00:00.000Z" },
    { id: "dec-late", startedAt: "2026-12-20T00:00:00.000Z" },
  ]);
  assert.deepEqual(groups.map((group) => [group.label, group.rows.map((row) => row.id)]), [
    ["2027年1月", ["jan"]],
    ["2026年12月", ["dec-late", "dec-early"]],
    ["2026年11月", ["nov"]],
  ]);
});

test("空なら空、読めない日時は最後の「日付不明」", () => {
  assert.deepEqual(groupByJstMonth([]), []);
  const groups = groupByJstMonth([
    { id: "bad", startedAt: "" },
    { id: "ok", startedAt: "2026-12-20T00:00:00.000Z" },
  ]);
  assert.deepEqual(groups.map((group) => group.label), ["2026年12月", UNKNOWN_MONTH_LABEL]);
});
