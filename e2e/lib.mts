/**
 * e2e（記録画面の刷新前後の比較）の共通部分。開発用 Supabase と、ローカルのアプリ（または開発用 DB を使う
 * ブランチのプレビュー。record-flow だけ）に使う。本番には使わない（check-supabase-target で .env.local が本番と
 * 別であることを確かめ、アクセス先も localhost か、接続先が開発用であることを確かめたプレビューに限る）。
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import type { BrowserContext } from "playwright-core";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export function readDevEnv(): Record<string, string> {
  const path = resolve(ROOT, ".env.local");
  if (!existsSync(path)) throw new Error(".env.local がありません。");
  return Object.fromEntries(
    readFileSync(path, "utf8").split("\n")
      .map((line) => line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/))
      .filter((match): match is RegExpMatchArray => match !== null)
      .map((match) => [match[1], match[2].replace(/^["']|["']$/g, "")]),
  );
}

/** .env.local が本番と別の Supabase を指していることを確かめる（違えば終了コード 1 で止まる）。 */
export function assertDevTarget(): void {
  execFileSync(process.execPath, ["--experimental-strip-types", resolve(ROOT, "scripts/check-supabase-target.mts")], {
    stdio: "inherit",
  });
}

/** ローカルで起動したアプリだけを対象にする。 */
export function assertLocalBaseUrl(baseUrl: string): URL {
  const url = new URL(baseUrl);
  if (url.hostname !== "localhost" && url.hostname !== "127.0.0.1") {
    throw new Error(`ローカルのアプリ（localhost）だけを対象にします: ${url.hostname}`);
  }
  return url;
}

/**
 * Vercel のブランチのプレビュー（<project>-git-<branch>-<team>.vercel.app）。本番のドメイン
 * （2026gsc-yudai-kato.vercel.app など、-git- を含まないもの）は対象にしない。
 */
const PREVIEW_HOST = /^2026gsc-yudai-kato-git-[a-z0-9-]+-yudai1206s-projects\.vercel\.app$/;

/** プレビューの保護（Vercel Authentication）を通るための秘密。.env.preview-bypass.local（git の対象外）から読む。 */
function readPreviewBypassSecret(): string {
  const path = resolve(ROOT, ".env.preview-bypass.local");
  if (!existsSync(path)) throw new Error(".env.preview-bypass.local がありません（VERCEL_AUTOMATION_BYPASS_SECRET=…）。");
  const match = readFileSync(path, "utf8").match(/^\s*VERCEL_AUTOMATION_BYPASS_SECRET\s*=\s*["']?([^"'\s]+)/m);
  if (!match) throw new Error(".env.preview-bypass.local に VERCEL_AUTOMATION_BYPASS_SECRET がありません。");
  return match[1];
}

export type TargetApp = { base: URL; kind: "local" | "preview"; bypassSecret: string | null };

/**
 * 対象のアプリを確かめる：ローカル（localhost）か、開発用 DB を使うブランチのプレビュー。
 * プレビューのときは、公開されている JS に埋め込まれた Supabase の接続先が .env.local（開発用）と同じことを確かめ、
 * 違えば止める（プレビューが本番の DB を指していたら、記録を試さない。仕様書 §9.1）。
 */
export async function assertTargetApp(baseUrl: string): Promise<TargetApp> {
  const url = new URL(baseUrl);
  if (url.hostname === "localhost" || url.hostname === "127.0.0.1") return { base: url, kind: "local", bypassSecret: null };
  if (url.protocol !== "https:" || !PREVIEW_HOST.test(url.hostname)) {
    throw new Error(`ローカルか、ブランチのプレビュー（*-git-*.vercel.app）だけを対象にします: ${url.hostname}`);
  }
  const secret = readPreviewBypassSecret();
  const devHost = new URL(readDevEnv().NEXT_PUBLIC_SUPABASE_URL).host;
  // 秘密はプレビューのホストにだけ送る。
  const get = async (path: string) => {
    const response = await fetch(new URL(path, url.origin), { headers: { "x-vercel-protection-bypass": secret } });
    if (!response.ok) throw new Error(`プレビューを読めません（${response.status}）: ${path}`);
    return response.text();
  };
  const html = await get("/auth");
  const scripts = [...html.matchAll(/src="(\/_next\/static\/chunks\/[^"]+\.js)"/g)].map((m) => m[1]);
  const hosts = new Set<string>();
  for (const script of scripts) {
    for (const m of (await get(script)).matchAll(/https:\/\/([a-z0-9]{20}\.supabase\.co)/g)) hosts.add(m[1]);
  }
  if (hosts.size !== 1 || !hosts.has(devHost)) {
    throw new Error(`プレビューの Supabase の接続先が開発用と一致しません（${hosts.size} 件見つかった）。中止します。`);
  }
  console.log("OK: プレビューの Supabase の接続先は開発用と同じです。");
  return { base: url, kind: "preview", bypassSecret: secret };
}

/** プレビューのときだけ、プレビューのホストへの要求に保護を通るヘッダーを足す（ほかのホストには送らない）。 */
export async function allowPreviewAccess(context: BrowserContext, target: TargetApp): Promise<void> {
  if (target.kind !== "preview" || !target.bypassSecret) return;
  const secret = target.bypassSecret;
  await context.route((url) => url.origin === target.base.origin, (route) =>
    route.continue({ headers: { ...route.request().headers(), "x-vercel-protection-bypass": secret } }));
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

/**
 * 実行ごとに変わる値（UUID・時刻・実行時間に依存する数値）を置き換える。
 * UUID は出てきた順に <uuid:1>, <uuid:2> … とし、同じ UUID には同じ番号を付ける（参照関係は比べられる）。
 */
export class Normalizer {
  private readonly ids = new Map<string, string>();
  private static readonly TIMING_KEYS = new Set(["positionAgeAtReceiptMs", "intervalFromPrevMs"]);
  /**
   * 端末が 1 件ごとに新しく作る ID（位置サンプル・移動手段の切替）。番号を付けると、送信の区切り方
   * （タイミングで変わる）で番号がずれるため、まとめて置き換える。重なりがないことは record-flow の invariants で確かめる。
   */
  static readonly CLIENT_ID_KEYS = new Set(["sampleId", "clientEventId"]);

  id(value: string): string {
    const lower = value.toLowerCase();
    if (!this.ids.has(lower)) this.ids.set(lower, `<uuid:${this.ids.size + 1}>`);
    return this.ids.get(lower)!;
  }

  path(pathname: string): string {
    return pathname.split("/").map((part) => (UUID.test(part) ? this.id(part) : part)).join("/");
  }

  value(input: unknown, key?: string): unknown {
    if (typeof input === "string") {
      if (key && Normalizer.CLIENT_ID_KEYS.has(key) && UUID.test(input)) return "<client-id>";
      if (UUID.test(input)) return this.id(input);
      if (ISO.test(input)) return "<time>";
      return input;
    }
    if (typeof input === "number" && key && Normalizer.TIMING_KEYS.has(key)) return "<ms>";
    if (Array.isArray(input)) return input.map((item) => this.value(item));
    if (input && typeof input === "object") {
      return Object.fromEntries(Object.entries(input).map(([k, v]) => [k, this.value(v, k)]));
    }
    return input;
  }
}

/** ログイン状態（@supabase/ssr と同じ Cookie）を作る。Playwright の context.addCookies にそのまま渡せる形。 */
export async function authCookiesFor(email: string, password: string, hostname: string) {
  const { createServerClient } = await import("@supabase/ssr");
  const env = readDevEnv();
  const jar = new Map<string, string>();
  const client = createServerClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
    cookies: {
      getAll: () => [...jar].map(([name, value]) => ({ name, value })),
      setAll: (list) => list.forEach((cookie) => jar.set(cookie.name, cookie.value)),
    },
  });
  const { error } = await client.auth.signInWithPassword({ email, password });
  if (error) throw new Error(`${email} でログインできません: ${error.message}`);
  return [...jar].map(([name, value]) => ({ name, value, domain: hostname, path: "/" }));
}
