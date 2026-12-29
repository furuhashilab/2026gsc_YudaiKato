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
 *
 * --new-prod：新しい本番のプロジェクトへ migration を適用する前の確認（2026-12 の東京への作り直しで追加）。
 *   適用先は .env.prod-migrate.local の SUPABASE_DB_URL（migration の適用のためだけのファイル）。次のどれかに当たれば止める：
 *   1. 適用先の ref が .env.prod-readonly.local（本番）の ref と違う
 *   2. 適用先が開発用（.env.local）と同じ
 *   3. 適用先が一時停止した前の本番（.env.prod-seoul-paused.local がある場合）と同じ
 *   4. 適用先の DB が空でない（public にテーブル・ビュー・関数がある、または migration の履歴がある）
 *   4 は psql で読み取り専用のトランザクションの中で数える（書き込まない）。接続文字列・パスワードは出力しない。
 *   使い方：node --experimental-strip-types scripts/check-supabase-target.mts --new-prod
 */
import { execFileSync } from "node:child_process";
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

/** 新しい本番へ migration を適用する前の確認（--new-prod）。問題がなければ戻り、あれば fail で止まる。 */
function checkNewProd(): void {
  const prodEnv = readEnvFile(resolve(ROOT, ".env.prod-readonly.local"));
  if (!prodEnv) fail(".env.prod-readonly.local がありません。");
  const prodRef = refFromApiUrl(prodEnv.NEXT_PUBLIC_SUPABASE_URL);
  if (!prodRef) fail(".env.prod-readonly.local の NEXT_PUBLIC_SUPABASE_URL から ref を読めません。");

  const migrateEnv = readEnvFile(resolve(ROOT, ".env.prod-migrate.local"));
  if (!migrateEnv?.SUPABASE_DB_URL) fail(".env.prod-migrate.local に SUPABASE_DB_URL がありません。");
  const targetRef = refFromDbUrl(migrateEnv.SUPABASE_DB_URL);
  if (!targetRef) fail(".env.prod-migrate.local の SUPABASE_DB_URL から ref を読めません。");
  if (targetRef !== prodRef) fail(`適用先（${mask(targetRef)}）が .env.prod-readonly.local の本番（${mask(prodRef)}）と違います。`);

  const devEnv = readEnvFile(resolve(ROOT, ".env.local"));
  const devRef = refFromApiUrl(devEnv?.NEXT_PUBLIC_SUPABASE_URL);
  if (!devRef) fail(".env.local の NEXT_PUBLIC_SUPABASE_URL から開発用の ref を読めません。");
  if (targetRef === devRef) fail("適用先が開発用のプロジェクトです。");

  const pausedEnv = readEnvFile(resolve(ROOT, ".env.prod-seoul-paused.local"));
  const pausedRef = refFromApiUrl(pausedEnv?.NEXT_PUBLIC_SUPABASE_URL);
  if (pausedRef && targetRef === pausedRef) fail("適用先が一時停止した前の本番のプロジェクトです。");

  // 空のプロジェクトか（読み取り専用のトランザクションで数える）。
  const sql = `
    SELECT (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
             WHERE n.nspname = 'public' AND c.relkind IN ('r', 'v', 'm', 'p'))
         || ',' || (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public')
         || ',' || (CASE WHEN to_regclass('supabase_migrations.schema_migrations') IS NULL THEN '0'
                         ELSE (xpath('/row/c/text()', query_to_xml('SELECT count(*) AS c FROM supabase_migrations.schema_migrations', false, true, '')))[1]::text END)
         || ',' || current_setting('server_version');`;
  let output: string;
  try {
    output = execFileSync("psql", [migrateEnv.SUPABASE_DB_URL, "-X", "-At", "-v", "ON_ERROR_STOP=1", "-c", sql], {
      encoding: "utf8",
      env: { ...process.env, PGOPTIONS: "-c default_transaction_read_only=on", PGCONNECT_TIMEOUT: "15" },
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  } catch {
    fail("適用先の DB に接続できません（接続文字列・パスワード・ネットワークを確かめてください。詳細は表示しません）。");
  }
  const [tables, functions, migrations, version] = output.split(",");
  if (tables !== "0" || functions !== "0" || migrations !== "0") {
    fail(`適用先の DB が空ではありません（public のテーブル・ビュー ${tables}、関数 ${functions}、migration の履歴 ${migrations}）。`);
  }
  console.log(`OK: 適用先（${mask(targetRef)}）は .env.prod-readonly.local の本番と同じで、開発用（${mask(devRef)}）`
    + `${pausedRef ? `・前の本番（${mask(pausedRef)}）` : ""}と別のプロジェクトです。`
    + ` DB は空です（public のテーブル・ビュー 0、関数 0、migration の履歴 0。Postgres ${version}）。`
    + `${pausedRef ? "" : " ※ .env.prod-seoul-paused.local が無いため、前の本番との比較はしていません。"}`);
}

if (process.argv.includes("--new-prod")) {
  checkNewProd();
  process.exit(0);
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
