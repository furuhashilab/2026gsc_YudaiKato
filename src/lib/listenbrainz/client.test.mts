import assert from "node:assert/strict";
import test from "node:test";

import { fetchListensInRange, ListenBrainzError, listenBrainzUserExists, LISTENS_PAGE_SIZE } from "./client.ts";
import type { ListenBrainzListen } from "./types.ts";

type Call = { url: URL; headers: Headers };

function listen(listenedAt: number, track = `t${listenedAt}`): ListenBrainzListen {
  return { listened_at: listenedAt, recording_msid: `msid-${track}`, track_metadata: { track_name: track, artist_name: "a" } };
}

/**
 * ListenBrainzの /listens の振る舞いを再現するfake：max_ts未満（境界を含まない）を
 * 新しい順にcount件まで返す。min_tsとmax_tsの同時指定はエラーにする（実APIと同じ）。
 */
function fakeListenBrainz(allListens: ListenBrainzListen[], options: { statuses?: number[] } = {}) {
  const calls: Call[] = [];
  const statuses = [...(options.statuses ?? [])];
  const fetchImpl = async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    calls.push({ url, headers: new Headers(init?.headers) });
    const status = statuses.shift();
    if (status !== undefined && status !== 200) {
      return new Response("{}", { status, headers: status === 429 ? { "X-RateLimit-Reset-In": "2" } : {} });
    }
    if (url.searchParams.has("min_ts") && url.searchParams.has("max_ts")) {
      return new Response('{"error":"both"}', { status: 400 });
    }
    const maxTs = Number(url.searchParams.get("max_ts") ?? Number.POSITIVE_INFINITY);
    const count = Number(url.searchParams.get("count") ?? 25);
    const listens = allListens
      .filter((item) => (item.listened_at ?? 0) < maxTs)
      .sort((a, b) => (b.listened_at ?? 0) - (a.listened_at ?? 0))
      .slice(0, count);
    return new Response(JSON.stringify({ payload: { count: listens.length, listens } }), { status: 200 });
  };
  return { calls, fetchImpl };
}

const noSleep = async () => {};

test("returns only listens strictly inside the range, using max_ts only (never with min_ts)", async () => {
  const fake = fakeListenBrainz([listen(99), listen(100), listen(150), listen(200), listen(201)]);
  const result = await fetchListensInRange(
    { username: "user name", minTsExclusive: 100, maxTsExclusive: 201 },
    { fetchImpl: fake.fetchImpl, sleep: noSleep },
  );
  assert.deepEqual(result.map((item) => item.listened_at).sort(), [150, 200]);
  assert.equal(fake.calls.length, 1, "a short page means there is nothing older to fetch");
  const first = fake.calls[0];
  assert.equal(first.url.pathname, "/1/user/user%20name/listens");
  assert.equal(first.url.searchParams.get("max_ts"), "201");
  assert.equal(first.url.searchParams.has("min_ts"), false);
  assert.equal(first.url.searchParams.get("count"), String(LISTENS_PAGE_SIZE));
  assert.ok(!(first.headers.get("User-Agent") ?? "").includes("user"), "no participant identifier in the User-Agent");
});

test("pages backwards across full pages without losing listens that share a second", async () => {
  // 2,500 listens one per second, plus a second listen at the exact page boundary second.
  const all: ListenBrainzListen[] = [];
  for (let ts = 10_000; ts < 12_500; ts += 1) all.push(listen(ts));
  const boundary = 12_500 - LISTENS_PAGE_SIZE; // oldest listened_at on the first page
  all.push(listen(boundary, "same-second"));
  const fake = fakeListenBrainz(all);

  const result = await fetchListensInRange(
    { username: "u", minTsExclusive: 9_999, maxTsExclusive: 12_500 },
    { fetchImpl: fake.fetchImpl, sleep: noSleep },
  );
  assert.equal(result.length, 2_501, "every listen exactly once");
  assert.ok(result.some((item) => item.track_metadata?.track_name === "same-second"));
  assert.ok(fake.calls.length >= 3);
});

test("stops paging once listens older than the range appear", async () => {
  const all: ListenBrainzListen[] = [];
  for (let ts = 0; ts < 5_000; ts += 1) all.push(listen(ts));
  const fake = fakeListenBrainz(all);
  const result = await fetchListensInRange(
    { username: "u", minTsExclusive: 4_500, maxTsExclusive: 5_000 },
    { fetchImpl: fake.fetchImpl, sleep: noSleep },
  );
  assert.equal(result.length, 499);
  assert.equal(fake.calls.length, 1);
});

test("retries 429 using X-RateLimit-Reset-In, then succeeds", async () => {
  const fake = fakeListenBrainz([listen(150)], { statuses: [429, 200] });
  const waits: number[] = [];
  const result = await fetchListensInRange(
    { username: "u", minTsExclusive: 100, maxTsExclusive: 200 },
    { fetchImpl: fake.fetchImpl, sleep: async (ms) => { waits.push(ms); } },
  );
  assert.equal(result.length, 1);
  assert.deepEqual(waits, [2_000]);
});

test("errors are typed and never contain the user name or URL", async () => {
  const notFound = fakeListenBrainz([], { statuses: [404] });
  await assert.rejects(
    fetchListensInRange({ username: "secret_user", minTsExclusive: 0, maxTsExclusive: 1 }, { fetchImpl: notFound.fetchImpl, sleep: noSleep }),
    (cause: unknown) => {
      assert.ok(cause instanceof ListenBrainzError);
      assert.equal(cause.code, "user_not_found");
      assert.ok(!cause.message.includes("secret_user"));
      assert.ok(!cause.message.includes("listenbrainz.org"));
      return true;
    },
  );

  const limited = fakeListenBrainz([], { statuses: [429, 429, 429] });
  await assert.rejects(
    fetchListensInRange({ username: "secret_user", minTsExclusive: 0, maxTsExclusive: 1 }, { fetchImpl: limited.fetchImpl, sleep: noSleep }),
    (cause: unknown) => cause instanceof ListenBrainzError && cause.code === "rate_limited",
  );

  const network = async () => { throw new TypeError("fetch failed: https://api.listenbrainz.org/1/user/secret_user"); };
  await assert.rejects(
    fetchListensInRange({ username: "secret_user", minTsExclusive: 0, maxTsExclusive: 1 }, { fetchImpl: network, sleep: noSleep }),
    (cause: unknown) => cause instanceof ListenBrainzError && cause.code === "network_error" && !cause.message.includes("secret_user"),
  );
});

test("listenBrainzUserExists distinguishes 404 from other failures", async () => {
  assert.equal(await listenBrainzUserExists("u", { fetchImpl: fakeListenBrainz([]).fetchImpl, sleep: noSleep }), true);
  assert.equal(
    await listenBrainzUserExists("u", { fetchImpl: fakeListenBrainz([], { statuses: [404] }).fetchImpl, sleep: noSleep }),
    false,
  );
  await assert.rejects(
    listenBrainzUserExists("u", { fetchImpl: fakeListenBrainz([], { statuses: [500, 500, 500] }).fetchImpl, sleep: noSleep }),
  );
});
