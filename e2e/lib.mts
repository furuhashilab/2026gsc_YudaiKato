/**
 * e2e（記録画面の刷新前後の比較）の共通部分。開発用 Supabase とローカルのアプリにだけ使う。
 * 本番には使わない（check-supabase-target で .env.local が本番と別であることを確かめ、アクセス先も localhost に限る）。
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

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
