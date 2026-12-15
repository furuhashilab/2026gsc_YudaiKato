/**
 * オンボーディング（ログイン → 同意 → 音楽連携）で決まった操作を行い、API に送った書き込みと、DB に残った
 * 同意の記録・音楽連携の行を記録する。刷新前（UI_FLAGS.onboarding=false）と刷新後（true）で比べる（A5）。
 * 開発用 DB とローカルのアプリだけに使う。実行ごとに、新しい架空のユーザー（e2e-onb-…@example.com）を 1 人作る。
 *
 * 使い方：node --experimental-strip-types e2e/onboarding-flow.mts <old|new> <baseUrl> <出力 JSON>
 *
 * 操作（両方で同じ）：
 *   1. /auth でログイン（フォームを送る）
 *   2. /consent で「同意する」→ 同意のあとの移動先（old は /journey/record、new は /）を経て、ガードで /settings/music へ
 *   3. /settings/music で ListenBrainz のユーザー名（架空：mwm-e2e-nonexistent）を保存
 *      → アプリが ListenBrainz に存在を問い合わせ、見つからないので 404 になる（両方で同じであること）
 */
import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";

import { createClient } from "@supabase/supabase-js";
import { chromium } from "playwright-core";

import { assertDevTarget, assertLocalBaseUrl, Normalizer, readDevEnv } from "./lib.mts";

const [variantArg, baseUrlArg, outPath] = process.argv.slice(2);
if ((variantArg !== "old" && variantArg !== "new") || !baseUrlArg || !outPath) {
  console.error("使い方：node --experimental-strip-types e2e/onboarding-flow.mts <old|new> <baseUrl> <出力 JSON>");
  process.exit(2);
}
const base = assertLocalBaseUrl(baseUrlArg);
assertDevTarget();
const env = readDevEnv();
const db = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });

const email = `e2e-onb-${randomUUID().slice(0, 8)}@example.com`;
const password = `${env.SEED_USER_PASSWORD}-onb`;
const { data: created, error: createError } = await db.auth.admin.createUser({ email, password, email_confirm: true });
if (createError) throw createError;
const userId = created.user.id;

type Captured = { method: string; pathname: string; body: unknown; status: number | null };
const browser = await chromium.launch();
try {
  const context = await browser.newContext({ baseURL: base.origin });
  const page = await context.newPage();
  const captured: Captured[] = [];
  const pending = new Map<object, Captured>();
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.origin !== base.origin || !url.pathname.startsWith("/api/") || request.method() === "GET") return;
    let body: unknown = null;
    const raw = request.postData();
    if (raw) { try { body = JSON.parse(raw); } catch { body = raw; } }
    const entry: Captured = { method: request.method(), pathname: url.pathname, body, status: null };
    captured.push(entry);
    pending.set(request, entry);
  });
  page.on("response", (response) => {
    const entry = pending.get(response.request());
    if (entry) entry.status = response.status();
  });

  // 1. ログイン
  await page.goto("/auth");
  await page.locator('input[type="email"]').fill(email);
  await page.locator('input[type="password"]').fill(password);
  await page.locator('form button[type="submit"]').click();
  // ログイン状態になるまで待つ（old は同じ画面にログイン中の表示、new は / へ進み、ガードで /consent へ）。
  await page.waitForFunction(() => document.cookie.includes("auth-token") || location.pathname !== "/auth", null, { timeout: 30_000 });
  await page.waitForTimeout(1_500);
  const afterLogin = new URL(page.url()).pathname;

  // 2. 同意
  if (new URL(page.url()).pathname !== "/consent") await page.goto("/consent");
  await page.getByRole("button", { name: "同意する", exact: true }).click();
  await page.waitForURL(/\/settings\/music$/, { timeout: 30_000 });
  await page.waitForTimeout(1_000);

  // 3. 音楽連携（架空のユーザー名）
  await page.getByLabel("ListenBrainzユーザー名").fill("mwm-e2e-nonexistent");
  const saved = page.waitForResponse((r) => r.request().method() === "PUT" && new URL(r.url()).pathname === "/api/music-accounts", { timeout: 30_000 });
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await saved;
  await page.waitForTimeout(1_000);

  // ---- DB（同意の記録と音楽連携の行） ----
  const { data: consents } = await db.from("consent_events").select("event_type, version").eq("user_id", userId).order("created_at");
  const { data: accounts } = await db.from("music_accounts").select("provider, listenbrainz_username").eq("user_id", userId);

  const normalizer = new Normalizer();
  normalizer.id(userId);
  const output = {
    kind: "saved", // compare-requests.mts で、記録の開始・終了の順番の規則を当てはめないため
    variant: variantArg,
    recordedAt: new Date().toISOString(),
    resultPath: "/settings/music",
    nonSampleRequests: captured.map((c) => ({ method: c.method, path: normalizer.path(c.pathname), status: c.status, body: normalizer.value(c.body) })),
    samples: [],
    sampleBatchSizes: [],
    invariants: {
      detailLoadWrites: null,
      finalPath: new URL(page.url()).pathname,
      consentEvents: consents ?? [],
      musicAccounts: accounts ?? [],
    },
    afterLoginPath: afterLogin,
    rawIds: { sessionId: null },
  };
  writeFileSync(outPath, `${JSON.stringify(output, null, 2)}\n`);
  console.log(`${variantArg}: 書き込み ${captured.length} 件（ログイン直後 ${afterLogin}、最後 ${output.invariants.finalPath}）→ ${outPath}`);
} catch (cause) {
  console.error("onboarding-flow failed:", cause instanceof Error ? cause.message : cause);
  process.exitCode = 1;
} finally {
  await browser.close();
}
