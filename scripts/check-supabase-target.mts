/**
 * 開発用 Supabase に対して操作する前の安全確認（読み取りのみ。DB には接続しない）。
 *
 * - 開発用の接続先：.env.local の NEXT_PUBLIC_SUPABASE_URL（と、あれば SUPABASE_DB_URL）
 * - 本番の接続先：.env.prod-readonly.local の NEXT_PUBLIC_SUPABASE_URL（本番を読み取り専用で集計するときだけ使うファイル）
 * - Supabase CLI のリンク先：supabase/.temp/project-ref（supabase link 済みの場合）
 *
 * 次のどれかに当たれば終了コード 1 で止める（migration の適用・シードの前後に必ず実行する）：
 *   1. 本番の接続先が分からない（.env.prod-readonly.local が無い）… 比較できないので安全側で止める
 *   2. 開発用の接続先が分からない
 *   3. 開発用の ref が本番の ref と同じ
 *   4. SUPABASE_DB_URL・CLI のリンク先が、開発用の ref と一致しない（＝別のプロジェクトを指している）
 *
 * ref・キー・接続文字列は出力しない（ref は先頭4文字だけ表示する）。
 * リポジトリには ref を書かない。比較はローカルの環境変数ファイルどうしで行う。
 *
 * 使い方：node --experimental-strip-types scripts/check-supabase-target.mts
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function readEnvFile(path: string): Record<string, string> | null {
  if (!existsSync(path)) return null;
  return Object.fromEntries(
    readFileSync(path, "utf8").split("\n")
      .map((line) => line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/))
      .filter((match): match is RegExpMatchArray => match !== null)
      .map((match) => [match[1], match[2].replace(/^["']|["']$/g, "")]),
  );
}

/** https://<ref>.supabase.co → ref */
export function refFromApiUrl(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const host = new URL(url).hostname;
    const match = host.match(/^([a-z0-9]{20})\.supabase\.co$/);
    return match ? match[1] : null;
  } catch {
    return null;
  }
}

/** db.<ref>.supabase.co（直接接続）または postgres.<ref>@...pooler.supabase.com（プーラー）→ ref */
export function refFromDbUrl(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    const direct = parsed.hostname.match(/^db\.([a-z0-9]{20})\.supabase\.co$/);
    if (direct) return direct[1];
    const pooler = decodeURIComponent(parsed.username).match(/^postgres\.([a-z0-9]{20})$/);
    return pooler ? pooler[1] : null;
  } catch {
    return null;
  }
}

const mask = (ref: string) => `${ref.slice(0, 4)}…`;

function fail(message: string): never {
  console.error(`NG: ${message}`);
  process.exit(1);
}

const devEnv = readEnvFile(resolve(ROOT, ".env.local"));
const prodEnv = readEnvFile(resolve(ROOT, ".env.prod-readonly.local"));

if (!prodEnv) fail(".env.prod-readonly.local がありません。本番の接続先と比較できないため止めます。");
const prodRef = refFromApiUrl(prodEnv.NEXT_PUBLIC_SUPABASE_URL);
if (!prodRef) fail(".env.prod-readonly.local の NEXT_PUBLIC_SUPABASE_URL から本番の ref を読めません。");

if (!devEnv) fail(".env.local がありません。");
const devRef = refFromApiUrl(devEnv.NEXT_PUBLIC_SUPABASE_URL);
if (!devRef) fail(".env.local の NEXT_PUBLIC_SUPABASE_URL から ref を読めません。");

if (devRef === prodRef) fail(`.env.local が本番と同じプロジェクト（${mask(devRef)}）を指しています。`);

if (devEnv.SUPABASE_DB_URL) {
  const dbRef = refFromDbUrl(devEnv.SUPABASE_DB_URL);
  if (!dbRef) fail(".env.local の SUPABASE_DB_URL から ref を読めません。");
  if (dbRef === prodRef) fail("SUPABASE_DB_URL が本番のプロジェクトを指しています。");
  if (dbRef !== devRef) fail("SUPABASE_DB_URL が NEXT_PUBLIC_SUPABASE_URL と別のプロジェクトを指しています。");
}

const linkedRefPath = resolve(ROOT, "supabase/.temp/project-ref");
if (existsSync(linkedRefPath)) {
  const linkedRef = readFileSync(linkedRefPath, "utf8").trim();
  if (linkedRef === prodRef) fail("Supabase CLI のリンク先が本番のプロジェクトです。");
  if (linkedRef !== devRef) fail("Supabase CLI のリンク先が .env.local と別のプロジェクトです。");
}

console.log(`OK: 開発用（${mask(devRef)}）は本番（${mask(prodRef)}）と別のプロジェクトです。`
  + `${devEnv.SUPABASE_DB_URL ? " SUPABASE_DB_URL も一致。" : ""}`
  + `${existsSync(linkedRefPath) ? " CLI のリンク先も一致。" : ""}`);
