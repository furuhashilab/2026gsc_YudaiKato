/**
 * 記録画面（/journey/record）で決まった操作を行い、アプリが API に送った内容を記録する。
 * 刷新前（UI_FLAGS.recordingScreen=false）と刷新後（true）で同じ操作をして、compare-requests.mts で比べる。
 *
 * 前提：
 *   - .env.local が開発用 Supabase（本番と別。実行前に確認する）
 *   - アプリをローカルで起動している（pnpm build && pnpm start）。対象は localhost だけ
 *   - Chromium：pnpm exec playwright-core install chromium（ローカルだけ。Vercel のビルドでは使わない）
 *   - シードのユーザー（SEED_USER_EMAIL / SEED_USER_PASSWORD）が同意 v3・音楽連携済み
 *
 * 使い方：
 *   node --experimental-strip-types e2e/record-flow.mts <old|new> <baseUrl> <出力 JSON>
 *   例：node --experimental-strip-types e2e/record-flow.mts old http://localhost:3000 /tmp/old.json
 *   baseUrl にはブランチのプレビュー（https://2026gsc-yudai-kato-git-…-yudai1206s-projects.vercel.app）も使える。
 *   そのときは .env.preview-bypass.local の秘密で保護を通り、プレビューの Supabase の接続先が開発用であることを確かめてから動く。
 *
 * 操作（両方で同じ。所要約 50 秒。送信の 30 秒タイマーが 1 回は動くようにしている）：
 *   1. 開始前に移動手段「徒歩」、気分「happy」を選ぶ
 *   2. 記録を開始し、位置を 1 秒ごとに与える（計 40 回）
 *   3. 15 回目のあとで「電車」に乗り換え、25 回目のあとで気分を「soso」に変える
 *   4. 記録を終了する（new は確認画面の「終了する」まで）。結果画面に移ったら記録を止める
 */
import { writeFileSync } from "node:fs";

import { createServerClient } from "@supabase/ssr";
import { chromium } from "playwright-core";
import type { Page, Request } from "playwright-core";

import { allowPreviewAccess, assertDevTarget, assertTargetApp, Normalizer, readDevEnv } from "./lib.mts";

type Variant = "old" | "new";
const [variantArg, baseUrlArg, outPath] = process.argv.slice(2);
if ((variantArg !== "old" && variantArg !== "new") || !baseUrlArg || !outPath) {
  console.error("使い方：node --experimental-strip-types e2e/record-flow.mts <old|new> <baseUrl> <出力 JSON>");
  process.exit(2);
}
const variant: Variant = variantArg;
assertDevTarget();
const target = await assertTargetApp(baseUrlArg);
const base = target.base;
const env = readDevEnv();

/** 画面ごとのボタンの名前（気分と移動手段のボタンは新旧で同じ部品）。 */
const LABELS = {
  old: { start: "記録開始", finish: "記録終了", confirm: null },
  new: { start: "記録を開始", finish: "記録を終了", confirm: "終了する" },
} as const satisfies Record<Variant, { start: string; finish: string; confirm: string | null }>;

/** シードのユーザーのログイン状態（@supabase/ssr と同じ Cookie）を作る。 */
async function authCookies() {
  const jar = new Map<string, string>();
  const client = createServerClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
    cookies: {
      getAll: () => [...jar].map(([name, value]) => ({ name, value })),
      setAll: (list) => list.forEach((cookie) => jar.set(cookie.name, cookie.value)),
    },
  });
  const { error } = await client.auth.signInWithPassword({ email: env.SEED_USER_EMAIL, password: env.SEED_USER_PASSWORD });
  if (error) throw new Error(`シードのユーザーでログインできません: ${error.message}`);
  return [...jar].map(([name, value]) => ({ name, value, domain: base.hostname, path: "/" }));
}

/** 東京駅付近から東へ進む架空の経路（約 11 m ずつ）。 */
const positionAt = (index: number) => ({ latitude: 35.681236, longitude: 139.767125 + index * 0.0001, accuracy: 8 });

type Captured = { atMs: number; method: string; pathname: string; body: unknown; status: number | null };

async function clickButton(page: Page, name: string) {
  const button = page.getByRole("button", { name, exact: true });
  await button.waitFor({ state: "visible" });
  await button.click();
}

const browser = await chromium.launch();
try {
  const context = await browser.newContext({
    geolocation: positionAt(0),
    permissions: ["geolocation"],
    baseURL: base.origin,
  });
  await allowPreviewAccess(context, target);
  await context.addCookies(await authCookies());
  const page = await context.newPage();

  const t0 = Date.now();
  const captured: Captured[] = [];
  const pending = new Map<Request, Captured>();
  let stopped = false;
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (stopped || url.origin !== base.origin || !url.pathname.startsWith("/api/")) return;
    let body: unknown = null;
    const raw = request.postData();
    if (raw) {
      try { body = JSON.parse(raw); } catch { body = raw; }
    }
    const entry: Captured = { atMs: Date.now() - t0, method: request.method(), pathname: url.pathname, body, status: null };
    captured.push(entry);
    pending.set(request, entry);
  });
  page.on("response", (response) => {
    const entry = pending.get(response.request());
    if (entry) entry.status = response.status();
  });

  await page.goto("/journey/record");
  // ログイン状態の読み込み（JourneyRecorder の getUser）を待つ。
  await page.waitForTimeout(1_500);

  await clickButton(page, "徒歩");
  await clickButton(page, "happy");
  await clickButton(page, LABELS[variant].start);
  await page.waitForResponse((response) => new URL(response.url()).pathname === "/api/recording-sessions");

  for (let index = 1; index <= 40; index++) {
    await page.waitForTimeout(1_000);
    await context.setGeolocation(positionAt(index));
    if (index === 15) await clickButton(page, "電車");
    if (index === 25) await clickButton(page, "soso");
  }
  // 30 秒タイマーでの送信と、最後の位置の受け取りを待つ。
  await page.waitForTimeout(2_000);

  await clickButton(page, LABELS[variant].finish);
  if (LABELS[variant].confirm) await clickButton(page, LABELS[variant].confirm);
  await page.waitForURL(/\/journey\/[0-9a-f-]+\/result$/, { timeout: 60_000 });
  stopped = true;
  await page.waitForTimeout(500);

  // ---- 記録を整理して書き出す ----
  const normalizer = new Normalizer();
  const sessionCreate = captured.find((c) => c.method === "POST" && c.pathname === "/api/recording-sessions");
  const sessionId = new URL(page.url()).pathname; // 結果画面の URL（Journey の ID）。DB の比較では使わない
  const requests = captured.map((c) => ({
    method: c.method,
    path: normalizer.path(c.pathname),
    status: c.status,
    body: normalizer.value(c.body),
  }));

  const sampleBatches = captured.filter((c) => c.method === "POST" && c.pathname === "/api/location-samples");
  const samples = sampleBatches.flatMap((c) => (c.body as { samples: unknown[] }).samples);
  const transportSwitches = captured.filter((c) => c.pathname.endsWith("/transport-segments/switch"))
    .map((c) => c.body as { mode: string; at: string; clientEventId: string });
  const moods = captured.filter((c) => c.pathname.endsWith("/moods")).map((c) => c.body as { answeredAt: string });
  const clientStartedAt = (sessionCreate?.body as { clientStartedAt?: string } | null)?.clientStartedAt ?? null;
  const finish = captured.find((c) => c.method === "PATCH" && /^\/api\/recording-sessions\/[^/]+$/.test(c.pathname));

  const output = {
    variant,
    recordedAt: new Date().toISOString(),
    resultPath: sessionId.replace(/[0-9a-f-]{36}/, "<journey>"),
    /** 位置の送信以外の要求（順番どおり）。比較の中心。 */
    nonSampleRequests: requests.filter((r) => r.path !== "/api/location-samples"),
    /** 送った位置サンプル（送信の区切りをなくして順番どおりに並べたもの）。 */
    samples: normalizer.value(samples),
    /** 何件ずつ送ったか（タイミングに左右されるため参考）。 */
    sampleBatchSizes: sampleBatches.map((c) => (c.body as { samples: unknown[] }).samples.length),
    /** 値の関係（時刻は置き換えてしまうので、置き換える前に確かめる）。 */
    invariants: {
      firstTransportAtEqualsClientStartedAt: transportSwitches.length > 0 && transportSwitches[0].at === clientStartedAt,
      transportSwitchModes: transportSwitches.map((s) => s.mode),
      transportClientEventIdsUnique: new Set(transportSwitches.map((s) => s.clientEventId)).size === transportSwitches.length,
      moodAnsweredAtNonDecreasing: moods.every((m, i) => i === 0 || Date.parse(m.answeredAt) >= Date.parse(moods[i - 1].answeredAt)),
      sampleIdsUnique: new Set(samples.map((s) => (s as { sampleId: string }).sampleId)).size === samples.length,
      clientEndedAtAfterLastSample: (() => {
        const ended = (finish?.body as { clientEndedAt?: string } | null)?.clientEndedAt;
        const last = samples.at(-1) as { recordedAt?: string } | undefined;
        return Boolean(ended && last?.recordedAt && Date.parse(ended) >= Date.parse(last.recordedAt));
      })(),
    },
    /** 開発用 DB の行の比較（compare-db.mts）に使う。ID は DB を引くためだけに使い、比較には使わない。 */
    rawIds: {
      sessionId: (captured.find((c) => c.pathname === "/api/location-samples")?.body as { sessionId?: string } | null)?.sessionId ?? null,
    },
  };
  writeFileSync(outPath, `${JSON.stringify(output, null, 2)}\n`);
  console.log(`${variant}: ${captured.length} 件の要求を記録（位置サンプル ${samples.length} 件、送信 ${sampleBatches.length} 回）→ ${outPath}`);
} finally {
  await browser.close();
}
