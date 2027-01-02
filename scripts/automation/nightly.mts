/**
 * 場所の分類の実行（手動・のちに launchd）。docs/analysis-place-genre-plan.md §4。
 *
 * 1 回の実行で行うこと（今は場所の分類だけ。MBID とジャンルは後で足す）：
 *   1. 前の確認：FileVault が有効か、同時に 2 つ動いていないか、接続先が正しいか、
 *      ローカルの DB の分類の版・OSM の版がアプリ（src/lib/place-category/version.ts）と同じか。
 *   2. Supabase の mwm_auto_pending_sessions で、まだ分類していない終了済みの記録を得る。
 *   3. 記録ごとに、mwm_auto_session_samples で位置サンプルの ID と座標を読み、
 *      ローカルの mwm_classify_points で分類し、結果と済み印を 1 つのトランザクションで書く。
 *   4. 実行の記録を、ローカルの ~/Library/Logs/mwm-automation/runs.jsonl と Supabase の automation_runs に残す。
 *
 * 座標はメモリとクエリのパラメータの中だけで扱い、ファイル・ログ・標準出力には出さない。
 * 曲名・ユーザー・記録の ID も出さない（件数だけ）。エラーはメッセージではなく種類（SQLSTATE など）だけを書く。
 *
 * 使い方：
 *   node --experimental-strip-types scripts/automation/nightly.mts --target=dev            # 確認モード（書かない）
 *   node --experimental-strip-types scripts/automation/nightly.mts --target=dev --execute  # 書き込む
 *
 * 接続先：
 *   dev  … .env.local の SUPABASE_DB_URL（開発用だけ）。scripts/check-supabase-target.mts が OK のときだけ。
 *   prod … まだ使えない。専用のロール mwm_automation（キーチェーンのパスワード）を用意してから足す。
 * TLS：~/.config/mwm-automation/supabase-prod-ca-2021.crt（Supabase の公開のルート証明書）で verify-full。
 */
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, openSync, readFileSync, unlinkSync, writeFileSync, closeSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import pg from "pg";

import { PLACE_CLASSIFIER_VERSION, PLACE_OSM_VERSION } from "../../src/lib/place-category/version.ts";
import { isSamplePlaceCategory } from "../../src/lib/place-category/categories.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const CONFIG_DIR = join(homedir(), ".config", "mwm-automation");
const LOG_DIR = join(homedir(), "Library", "Logs", "mwm-automation");
const CA_FILE = join(CONFIG_DIR, "supabase-prod-ca-2021.crt");
const LOCK_FILE = join(CONFIG_DIR, "nightly.lock");
const WRITE_BATCH = 1000;

type Target = "dev" | "prod";

const args = process.argv.slice(2);
const targetArg = args.find((a) => a.startsWith("--target="))?.slice("--target=".length);
const EXECUTE = args.includes("--execute");
const RUNNER = args.includes("--runner=launchd") ? "launchd" : "manual";

class RunError extends Error {
  readonly kind: string;
  constructor(kind: string) {
    super(kind);
    this.kind = kind;
  }
}

function errorKind(error: unknown): string {
  if (error instanceof RunError) return error.kind;
  const code = (error as { code?: unknown })?.code;
  if (typeof code === "string" && /^[A-Z0-9_]{2,20}$/.test(code)) return `pg:${code}`;
  return "unexpected";
}

function readEnvFile(path: string): Record<string, string> {
  if (!existsSync(path)) return {};
  return Object.fromEntries(
    readFileSync(path, "utf8").split("\n")
      .map((line) => line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/))
      .filter((m): m is RegExpMatchArray => m !== null)
      .map((m) => [m[1], m[2].replace(/^["']|["']$/g, "")]),
  );
}

/** sslmode などの接続文字列の指定を外す（TLS は下の ssl で verify-full にする）。 */
function stripSslParams(url: string): string {
  const u = new URL(url);
  for (const key of [...u.searchParams.keys()]) {
    if (key.startsWith("ssl")) u.searchParams.delete(key);
  }
  return u.toString();
}

function checkFileVault(): void {
  let out = "";
  try {
    out = execFileSync("fdesetup", ["status"], { encoding: "utf8" });
  } catch {
    throw new RunError("filevault_check_failed");
  }
  if (!out.includes("FileVault is On.")) throw new RunError("filevault_off");
}

function acquireLock(): () => void {
  mkdirSync(CONFIG_DIR, { recursive: true });
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = openSync(LOCK_FILE, "wx");
      writeFileSync(fd, String(process.pid));
      closeSync(fd);
      return () => {
        try {
          unlinkSync(LOCK_FILE);
        } catch {
          /* already gone */
        }
      };
    } catch (error) {
      if ((error as { code?: string }).code !== "EEXIST") throw new RunError("lock_failed");
      const pid = Number(readFileSync(LOCK_FILE, "utf8"));
      let alive = false;
      try {
        if (Number.isInteger(pid) && pid > 0) {
          process.kill(pid, 0);
          alive = true;
        }
      } catch {
        alive = false;
      }
      if (alive) throw new RunError("already_running");
      unlinkSync(LOCK_FILE); // stale lock
    }
  }
  throw new RunError("lock_failed");
}

function checkTarget(target: Target): string {
  if (target === "prod") throw new RunError("prod_not_enabled");
  try {
    execFileSync(process.execPath, ["--experimental-strip-types", join(ROOT, "scripts/check-supabase-target.mts")], {
      cwd: ROOT,
      stdio: "ignore",
    });
  } catch {
    throw new RunError("target_check_failed");
  }
  const url = readEnvFile(join(ROOT, ".env.local")).SUPABASE_DB_URL;
  if (!url) throw new RunError("dev_db_url_missing");
  return url;
}

type Counts = {
  sessionsPending: number;
  sessionsClassified: number;
  samplesClassified: number;
  placeRowsWritten: number;
  failures: number;
  categories: Record<string, number>;
};

async function main(): Promise<number> {
  if (targetArg !== "dev" && targetArg !== "prod") {
    console.error("usage: nightly.mts --target=dev|prod [--execute]");
    return 2;
  }
  const target: Target = targetArg;
  const startedAt = new Date();
  const errorKinds = new Set<string>();
  const counts: Counts = {
    sessionsPending: 0,
    sessionsClassified: 0,
    samplesClassified: 0,
    placeRowsWritten: 0,
    failures: 0,
    categories: {},
  };
  let status: "ok" | "partial" | "failed" = "ok";
  let releaseLock: (() => void) | null = null;
  let local: pg.Client | null = null;
  let remote: pg.Client | null = null;

  try {
    checkFileVault();
    releaseLock = acquireLock();
    const dbUrl = checkTarget(target);
    if (!existsSync(CA_FILE)) throw new RunError("ca_file_missing");

    local = new pg.Client({ host: "localhost", port: 5433, database: "mwm_places" });
    try {
      await local.connect();
    } catch {
      throw new RunError("local_db_unavailable");
    }
    const versions = await local.query<{ classifier_version: string; osm_version: string }>(
      "SELECT classifier_version, osm_version FROM mwm_active_versions()",
    );
    if (versions.rowCount !== 1) throw new RunError("local_no_active_run");
    if (versions.rows[0].classifier_version !== PLACE_CLASSIFIER_VERSION
        || versions.rows[0].osm_version !== PLACE_OSM_VERSION) {
      throw new RunError("version_mismatch");
    }

    remote = new pg.Client({
      connectionString: stripSslParams(dbUrl),
      ssl: { ca: readFileSync(CA_FILE, "utf8"), rejectUnauthorized: true },
      application_name: "mwm-automation",
    });
    try {
      await remote.connect();
    } catch (error) {
      throw new RunError(errorKind(error) === "unexpected" ? "remote_connect_failed" : errorKind(error));
    }

    const pending = await remote.query<{ session_id: string; sample_count: string }>(
      "SELECT session_id, sample_count FROM public.mwm_auto_pending_sessions($1, $2)",
      [PLACE_CLASSIFIER_VERSION, PLACE_OSM_VERSION],
    );
    counts.sessionsPending = pending.rowCount ?? 0;

    for (const { session_id: sessionId } of pending.rows) {
      try {
        const samples = await remote.query<{ id: string; latitude: number; longitude: number }>(
          "SELECT id, latitude, longitude FROM public.mwm_auto_session_samples($1)",
          [sessionId],
        );
        const ids = samples.rows.map((r) => r.id);
        let categories: string[] = [];
        let hits: string[] = [];
        if (ids.length > 0) {
          const classified = await local.query<{ id: string; category: string; categories: string[] }>(
            "SELECT id, category, categories FROM mwm_classify_points($1::uuid[], $2::float8[], $3::float8[])",
            [ids, samples.rows.map((r) => r.latitude), samples.rows.map((r) => r.longitude)],
          );
          if (classified.rowCount !== ids.length
              || classified.rows.some((r, i) => r.id !== ids[i] || !isSamplePlaceCategory(r.category))) {
            throw new RunError("classify_mismatch");
          }
          categories = classified.rows.map((r) => r.category);
          hits = classified.rows.map((r) => r.categories.join(","));
        }
        for (const c of categories) counts.categories[c] = (counts.categories[c] ?? 0) + 1;

        if (EXECUTE) {
          await remote.query("BEGIN");
          try {
            for (let i = 0; i < ids.length; i += WRITE_BATCH) {
              const written = await remote.query(
                `INSERT INTO public.location_sample_places
                   (location_sample_id, session_id, category, categories, classifier_version, osm_version)
                 SELECT u.id, $2, u.category, string_to_array(u.hits, ','), $3, $4
                 FROM unnest($1::uuid[], $5::text[], $6::text[]) AS u(id, category, hits)
                 ON CONFLICT DO NOTHING`,
                [
                  ids.slice(i, i + WRITE_BATCH), sessionId, PLACE_CLASSIFIER_VERSION, PLACE_OSM_VERSION,
                  categories.slice(i, i + WRITE_BATCH), hits.slice(i, i + WRITE_BATCH),
                ],
              );
              counts.placeRowsWritten += written.rowCount ?? 0;
            }
            await remote.query(
              `INSERT INTO public.session_place_classifications
                 (session_id, classifier_version, osm_version, classified_sample_count)
               VALUES ($1, $2, $3, $4)
               ON CONFLICT (session_id, classifier_version, osm_version)
                 DO UPDATE SET classified_sample_count = EXCLUDED.classified_sample_count, classified_at = now()`,
              [sessionId, PLACE_CLASSIFIER_VERSION, PLACE_OSM_VERSION, ids.length],
            );
            await remote.query("COMMIT");
          } catch (error) {
            await remote.query("ROLLBACK").catch(() => undefined);
            throw error;
          }
        }
        counts.sessionsClassified++;
        counts.samplesClassified += ids.length;
      } catch (error) {
        counts.failures++;
        errorKinds.add(errorKind(error));
      }
    }
    if (counts.failures > 0) status = counts.sessionsClassified > 0 ? "partial" : "failed";
  } catch (error) {
    status = "failed";
    errorKinds.add(errorKind(error));
  }

  const finishedAt = new Date();
  const record = {
    started_at: startedAt.toISOString(),
    finished_at: finishedAt.toISOString(),
    runner: RUNNER,
    target,
    mode: EXECUTE ? "execute" : "dry_run",
    status,
    classifier_version: PLACE_CLASSIFIER_VERSION,
    osm_version: PLACE_OSM_VERSION,
    sessions_pending: counts.sessionsPending,
    sessions_classified: counts.sessionsClassified,
    samples_classified: counts.samplesClassified,
    place_rows_written: counts.placeRowsWritten,
    failures: counts.failures,
    error_kinds: [...errorKinds].sort(),
    category_counts: counts.categories,
  };

  if (EXECUTE && remote) {
    try {
      await remote.query(
        `INSERT INTO public.automation_runs
           (started_at, finished_at, runner, target, status, classifier_version, osm_version,
            sessions_pending, sessions_classified, samples_classified, place_rows_written, failures, error_kinds)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
        [
          startedAt, finishedAt, RUNNER, target, status, PLACE_CLASSIFIER_VERSION, PLACE_OSM_VERSION,
          counts.sessionsPending, counts.sessionsClassified, counts.samplesClassified, counts.placeRowsWritten,
          counts.failures, record.error_kinds,
        ],
      );
    } catch (error) {
      record.error_kinds = [...record.error_kinds, `run_record:${errorKind(error)}`];
    }
  }

  mkdirSync(LOG_DIR, { recursive: true });
  appendFileSync(join(LOG_DIR, "runs.jsonl"), `${JSON.stringify(record)}\n`);
  console.log(JSON.stringify(record, null, 2));

  await remote?.end().catch(() => undefined);
  await local?.end().catch(() => undefined);
  releaseLock?.();
  return status === "ok" ? 0 : 1;
}

process.exitCode = await main();
