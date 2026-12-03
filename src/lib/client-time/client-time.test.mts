import assert from "node:assert/strict";
import test from "node:test";

import { MAX_CLIENT_CLOCK_SKEW_MS, parseClientTimestamp } from "./client-time.ts";

const NOW = Date.parse("2026-12-03T09:00:00.000Z");

test("parseClientTimestamp normalizes device-clock ISO strings", () => {
  assert.equal(parseClientTimestamp("2026-12-03T18:00:00.123+09:00", NOW), "2026-12-03T09:00:00.123Z");
});

test("parseClientTimestamp rejects non-strings, garbage and excessive skew", () => {
  assert.equal(parseClientTimestamp(undefined, NOW), null);
  assert.equal(parseClientTimestamp(NOW, NOW), null);
  assert.equal(parseClientTimestamp("", NOW), null);
  assert.equal(parseClientTimestamp("yesterday", NOW), null);
  assert.equal(parseClientTimestamp(new Date(NOW + MAX_CLIENT_CLOCK_SKEW_MS + 1).toISOString(), NOW), null);
  assert.notEqual(parseClientTimestamp(new Date(NOW - MAX_CLIENT_CLOCK_SKEW_MS).toISOString(), NOW), null);
});
