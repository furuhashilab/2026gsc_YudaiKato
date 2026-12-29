import assert from "node:assert/strict";
import test from "node:test";

import { errorForLog } from "./error-for-log.ts";

test("PostgREST のエラー：code と message だけ（details・hint・stack は出さない）", () => {
  class FakePostgrestError extends Error {
    details = "Failing row contains (…, 35.6812, 139.7671, …).";
    hint = "Check your constraint";
    code = "23514";
  }
  const cause = new FakePostgrestError('new row for relation "location_samples" violates check constraint');
  const logged = errorForLog(cause);
  assert.deepEqual(logged, { code: "23514", message: 'new row for relation "location_samples" violates check constraint' });
  assert.ok(!JSON.stringify(logged).includes("35.6812"));
});

test("Supabase がプレーンなオブジェクトで返すエラーも同じ", () => {
  assert.deepEqual(
    errorForLog({ code: "PGRST116", message: "JSON object requested", details: "secret", hint: "secret" }),
    { code: "PGRST116", message: "JSON object requested" },
  );
});

test("ふつうの Error は message だけ（stack・cause は出さない）", () => {
  const logged = errorForLog(new Error("boom", { cause: { lat: 35.68 } }));
  assert.deepEqual(logged, { message: "boom" });
});

test("数値のコードは文字列にする", () => {
  assert.deepEqual(errorForLog({ code: 409, message: "conflict" }), { code: "409", message: "conflict" });
});

test("文字列・そのほかの値", () => {
  assert.deepEqual(errorForLog("plain"), { message: "plain" });
  assert.deepEqual(errorForLog(undefined), { message: "non-error value (undefined)" });
  assert.deepEqual(errorForLog(null), { message: "non-error value (object)" });
});
