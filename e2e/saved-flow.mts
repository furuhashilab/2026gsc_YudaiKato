/**
 * Saved（/journey/[id]/result）と Journey Detail（/journey/[id]）で決まった操作を行い、アプリが API に送った内容を記録する。
 * 刷新前（savedScreen・detailScreen が false：結果画面ですべて入力）と、刷新後（true：終了時の気分は Saved、
 * 曲ごとの気分と再取得は Detail）で同じ操作をして、compare-requests.mts と compare-db.mts で比べる。
 *
 * 前提：fixture-saved.mts で作った Journey（未結合）。実行ごとに新しく作ること。
 * 使い方：node --experimental-strip-types e2e/saved-flow.mts <old|new> <baseUrl> <fixture.json> <出力 JSON>
 *
 * 操作（両方で同じ）：
 *   1. Saved（結果画面）を開く → 保存後の処理（セッション終了の確認 → 取り込み → 結合）と、終了時の天気の再要求が走る
 *   2. 終了時の気分「sad」
 *   3. （new は Detail へ移る）1 曲目「happy」、2 曲目「other」→ メモ「e2e のメモ」を入力して Enter、1 曲目の回答を取り消す
 *   4. 「曲を再取得」（ボタンが出ているときだけ。v2 の同意の fixture では刷新前後とも出ない）
 * new では、Detail を開いた直後（操作の前）の要求が GET だけであること（保存後の処理を走らせないこと）も記録する。
 */
import { readFileSync, writeFileSync } from "node:fs";

import { chromium } from "playwright-core";
import type { Page } from "playwright-core";

import { assertDevTarget, assertLocalBaseUrl, authCookiesFor, Normalizer, readDevEnv } from "./lib.mts";

const [variantArg, baseUrlArg, fixturePath, outPath] = process.argv.slice(2);
if ((variantArg !== "old" && variantArg !== "new") || !baseUrlArg || !fixturePath || !outPath) {
  console.error("使い方：node --experimental-strip-types e2e/saved-flow.mts <old|new> <baseUrl> <fixture.json> <出力 JSON>");
  process.exit(2);
}
const variant = variantArg;
const base = assertLocalBaseUrl(baseUrlArg);
assertDevTarget();
const env = readDevEnv();
const fixture = JSON.parse(readFileSync(fixturePath, "utf8")) as { email: string; journeyId: string; sessionId: string };

type Captured = { atMs: number; method: string; pathname: string; search: string; body: unknown; status: number | null; page: string };

async function clickIn(page: Page, groupName: RegExp, buttonName: string, nth = 0) {
  const group = page.getByRole("group", { name: groupName }).nth(nth);
  await group.waitFor({ state: "visible" });
  await group.getByRole("button", { name: buttonName, exact: true }).click();
}
const waitApi = (page: Page, method: string, test: (path: string) => boolean) => {
  const waiting = page.waitForResponse((r) => r.request().method() === method && test(new URL(r.url()).pathname), { timeout: 60_000 });
  // 先に別のエラーで止まったとき、待ち合わせの失敗が未処理のエラーとして元のエラーを隠さないようにする。
  waiting.catch(() => {});
  return waiting;
};

const browser = await chromium.launch();
try {
  const context = await browser.newContext({ baseURL: base.origin });
  await context.addCookies(await authCookiesFor(fixture.email, `${env.SEED_USER_PASSWORD}-e2e`, base.hostname));
  const page = await context.newPage();

  const t0 = Date.now();
  const captured: Captured[] = [];
  const pending = new Map<object, Captured>();
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.origin !== base.origin || !url.pathname.startsWith("/api/")) return;
    let body: unknown = null;
    const raw = request.postData();
    if (raw) {
      try { body = JSON.parse(raw); } catch { body = raw; }
    }
    const entry: Captured = {
      atMs: Date.now() - t0, method: request.method(), pathname: url.pathname, search: url.search, body, status: null,
      page: new URL(page.url()).pathname,
    };
    captured.push(entry);
    pending.set(request, entry);
  });
  page.on("response", (response) => {
    const entry = pending.get(response.request());
    if (entry) entry.status = response.status();
  });

  // 1. Saved（結果画面）。保存後の処理（結合まで）と、終了時の天気の再要求を待つ。
  //    刷新前の結果画面は、天気の再要求の応答を待ってから気分の表示をまとめて入れるため、その前に選ぶと
  //    画面の上でだけ未回答に戻る（保存はされる）。比較を安定させるため、再要求とその後の読み直しを待ってから操作する。
  const joined = waitApi(page, "POST", (p) => p.endsWith("/join"));
  const endWeather = waitApi(page, "POST", (p) => p.endsWith("/weather"));
  await page.goto(`/journey/${fixture.journeyId}/result`);
  await joined;
  await endWeather;
  // 再要求のあとの読み直し（GET annotations）まで終わるのを待つ。
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(500);
  // 終了時の気分の欄（＝保存後の処理と、天気の再要求を含む読み込みの完了）を待つ。
  await page.getByRole("group", { name: /記録終了時の気分/ }).waitFor({ state: "visible", timeout: 60_000 });
  await page.waitForTimeout(1_500);

  // 2. 終了時の気分
  let saved = waitApi(page, "PUT", (p) => p.endsWith("/moods"));
  await clickIn(page, /記録終了時の気分/, "sad");
  await saved;

  // 3. 曲ごとの気分（new は Detail へ）
  let detailLoad: { nonGet: number; requests: string[] } | null = null;
  if (variant === "new") {
    const before = captured.length;
    await page.getByRole("link", { name: "Journey を見る" }).click();
    await page.waitForURL(new RegExp(`/journey/${fixture.journeyId}$`));
    await page.getByRole("group", { name: /この曲を聴いていたときの気分/ }).first().waitFor({ state: "visible", timeout: 60_000 });
    await page.waitForTimeout(2_000);
    const onDetail = captured.slice(before);
    detailLoad = {
      nonGet: onDetail.filter((c) => c.method !== "GET").length,
      requests: onDetail.map((c) => `${c.method} ${c.pathname.replace(/[0-9a-f-]{36}/g, "<id>")}${c.search}`),
    };
  }
  const trackGroup = /この曲を聴いていたときの気分/;
  saved = waitApi(page, "PUT", (p) => p.endsWith("/moods"));
  await clickIn(page, trackGroup, "happy", 0);
  await saved;
  saved = waitApi(page, "PUT", (p) => p.endsWith("/moods"));
  await clickIn(page, trackGroup, "other", 1);
  await saved;
  const note = page.getByRole("group", { name: trackGroup }).nth(1).getByRole("textbox");
  await note.fill("e2e のメモ");
  saved = waitApi(page, "PUT", (p) => p.endsWith("/moods"));
  await note.press("Enter");
  await saved;
  saved = waitApi(page, "PUT", (p) => p.endsWith("/moods"));
  await clickIn(page, trackGroup, "回答を取り消す", 0);
  await saved;

  // 4. 曲を再取得（ボタンが出ているときだけ）。v2 の同意の記録（この fixture）では、刷新前も刷新後も
  //    「取得元を変更する前の同意…再取得は行いません」と表示してボタンを出さない。出たかどうかを記録して比べる。
  const refetchButton = page.getByRole("button", { name: "曲を再取得", exact: true });
  const refetchButtonShown = (await refetchButton.count()) > 0;
  if (refetchButtonShown) {
    const refetched = waitApi(page, "POST", (p) => p.endsWith("/refetch-listens"));
    await refetchButton.click();
    await refetched;
  }
  await page.waitForTimeout(2_000);

  // ---- 書き込み（GET 以外）を、compare-requests.mts と同じ形で書き出す ----
  const normalizer = new Normalizer();
  normalizer.id(fixture.sessionId);
  normalizer.id(fixture.journeyId);
  const writes = captured.filter((c) => c.method !== "GET");
  const moodBodies = writes.filter((c) => c.pathname.endsWith("/moods")).map((c) => c.body as { answeredAt: string });
  const output = {
    kind: "saved",
    variant,
    recordedAt: new Date().toISOString(),
    resultPath: "<saved-flow>",
    nonSampleRequests: writes.map((c) => ({
      method: c.method,
      path: normalizer.path(c.pathname),
      status: c.status,
      body: normalizer.value(c.body),
    })),
    samples: [],
    sampleBatchSizes: [],
    invariants: {
      refetchButtonShown,
      moodAnsweredAtNonDecreasing: moodBodies.every((m, i) => i === 0 || Date.parse(m.answeredAt) >= Date.parse(moodBodies[i - 1].answeredAt)),
      // Detail を開いただけでは書き込みをしない（new のみ。old は対象の画面が無いので null）
      detailLoadWrites: detailLoad === null ? null : detailLoad.nonGet,
    },
    detailLoadRequests: detailLoad?.requests ?? null,
    rawIds: { sessionId: fixture.sessionId },
  };
  writeFileSync(outPath, `${JSON.stringify(output, null, 2)}\n`);
  console.log(`${variant}: 書き込み ${writes.length} 件を記録${detailLoad ? `（Detail を開いたときの要求：${detailLoad.requests.join(", ")}）` : ""} → ${outPath}`);
} catch (cause) {
  console.error("saved-flow failed:", cause instanceof Error ? cause.message : cause);
  process.exitCode = 1;
} finally {
  await browser.close();
}
