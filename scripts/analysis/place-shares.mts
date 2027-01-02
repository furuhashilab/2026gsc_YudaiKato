/**
 * 場所のカテゴリの割合（開発用 DB、読み取り専用）。docs/analysis-place-genre-plan.md §1.1・§1.7。
 *
 * 記録ごとに、位置サンプルの分類の結果（location_sample_places、アプリと同じ版）を、
 *   - サンプルの数
 *   - 時間で重み付け（aggregateSegmentPlace と同じ規則：次のサンプルまでの時間、上限 60 秒、最後は記録の終わりまで）
 * の 2 通りで数え、全体と粗い分類（place-coarse-v1）で出す。記録を 1 つの区間として扱う。
 *
 * 出すのは件数と割合だけ。座標・曲名・ユーザー・記録の ID は出さない。
 * 座標は、地図・結合と同じ検証（filterValidMapSamples）のためにメモリに読むだけ。
 *
 * 使い方：
 *   node --experimental-strip-types scripts/analysis/place-shares.mts [--users=real|seed|e2e]
 *   real（既定）：架空のメール（@example.com）でもシードのユーザー（.env.local の SEED_USER_EMAIL）でもないユーザー
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import pg from "pg";

import type { MapLocationSample } from "../../src/lib/journey-map/journey-map-data.ts";
import { effectiveSampleTimeMs, filterValidMapSamples } from "../../src/lib/journey-map/journey-map-data.ts";
import { aggregateSegmentPlace } from "../../src/lib/place-category/aggregate.ts";
import {
  PLACE_CATEGORY_LABELS_JA,
  SAMPLE_PLACE_CATEGORY_ORDER,
  isSamplePlaceCategory,
} from "../../src/lib/place-category/categories.ts";
import type { SamplePlaceCategory } from "../../src/lib/place-category/categories.ts";
import { getCoarseMap, toCoarseShares } from "../../src/lib/place-category/coarse-map.ts";
import {
  PLACE_CLASSIFIER_VERSION,
  PLACE_COARSE_VERSION,
  PLACE_OSM_VERSION,
} from "../../src/lib/place-category/version.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const CA_FILE = join(process.env.HOME ?? "", ".config", "mwm-automation", "supabase-prod-ca-2021.crt");
const users = process.argv.find((a) => a.startsWith("--users="))?.slice("--users=".length) ?? "real";
if (!["real", "seed", "e2e"].includes(users)) {
  console.error("usage: place-shares.mts [--users=real|seed|e2e]");
  process.exit(2);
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

// 開発用だけ（本番なら止まる）。
execFileSync(process.execPath, ["--experimental-strip-types", join(ROOT, "scripts/check-supabase-target.mts")], {
  cwd: ROOT,
  stdio: "ignore",
});
const env = readEnvFile(join(ROOT, ".env.local"));
const url = new URL(env.SUPABASE_DB_URL);
for (const key of [...url.searchParams.keys()]) if (key.startsWith("ssl")) url.searchParams.delete(key);

const db = new pg.Client({
  connectionString: url.toString(),
  ssl: { ca: readFileSync(CA_FILE, "utf8"), rejectUnauthorized: true },
  options: "-c default_transaction_read_only=on",
});
await db.connect();

const sessions = await db.query<{ id: string; ended_at: Date }>(
  `SELECT s.id, s.ended_at
   FROM public.recording_sessions s
   JOIN auth.users u ON u.id = s.user_id
   WHERE s.status = 'completed'
     AND CASE WHEN u.email = $1 THEN 'seed' WHEN u.email LIKE '%@example.com' THEN 'e2e' ELSE 'real' END = $2
   ORDER BY s.started_at`,
  [env.SEED_USER_EMAIL ?? "", users],
);

const countTotals = new Map<SamplePlaceCategory, number>();
const weightTotals = new Map<SamplePlaceCategory, number>();
const perSessionOther: number[] = [];
let validSamples = 0;
let unclassified = 0;
let sessionsWithSamples = 0;

for (const session of sessions.rows) {
  const rows = await db.query<{
    id: string;
    recorded_at: Date;
    geolocation_recorded_at: Date | null;
    latitude: number;
    longitude: number;
    accuracy_m: number | null;
    category: string | null;
  }>(
    `SELECT ls.id, ls.recorded_at, ls.geolocation_recorded_at, ls.latitude, ls.longitude, ls.accuracy_m, p.category
     FROM public.location_samples ls
     LEFT JOIN public.location_sample_places p
       ON p.location_sample_id = ls.id AND p.classifier_version = $2 AND p.osm_version = $3
     WHERE ls.session_id = $1`,
    [session.id, PLACE_CLASSIFIER_VERSION, PLACE_OSM_VERSION],
  );
  const samples: MapLocationSample[] = rows.rows.map((r) => ({
    id: r.id,
    recordedAt: r.recorded_at.toISOString(),
    geolocationRecordedAt: r.geolocation_recorded_at?.toISOString() ?? null,
    latitude: r.latitude,
    longitude: r.longitude,
    accuracyM: r.accuracy_m,
  }));
  const placeBySampleId = new Map<string, SamplePlaceCategory>();
  for (const r of rows.rows) if (isSamplePlaceCategory(r.category)) placeBySampleId.set(r.id, r.category);

  const valid = filterValidMapSamples(samples);
  if (valid.length === 0) continue;
  sessionsWithSamples++;
  validSamples += valid.length;
  for (const s of valid) {
    const c = placeBySampleId.get(s.id);
    if (c === undefined) unclassified++;
    else countTotals.set(c, (countTotals.get(c) ?? 0) + 1);
  }

  const times = valid.map((s) => effectiveSampleTimeMs(s));
  const first = Math.min(...times);
  const last = Math.max(...times);
  const summary = aggregateSegmentPlace({
    samples,
    startedAtMs: first,
    endedAtMs: Math.max(session.ended_at.getTime(), last + 1),
    placeBySampleId,
  });
  for (const [c, w] of Object.entries(summary.weightsMs) as [SamplePlaceCategory, number][]) {
    weightTotals.set(c, (weightTotals.get(c) ?? 0) + w);
  }
  perSessionOther.push(summary.shares.other ?? 0);
}
await db.end();

const sum = (m: Map<SamplePlaceCategory, number>) => [...m.values()].reduce((a, b) => a + b, 0);
const countSum = sum(countTotals);
const weightSum = sum(weightTotals);
const pct = (x: number, total: number) => (total === 0 ? "-" : `${((100 * x) / total).toFixed(1)}%`);

console.log(`対象：開発用 DB、ユーザーの種類 ${users}、終了した記録 ${sessions.rowCount} 件（位置サンプルがあるもの ${sessionsWithSamples} 件）`);
console.log(`版：${PLACE_CLASSIFIER_VERSION} / ${PLACE_OSM_VERSION}。検証を通った位置サンプル ${validSamples} 件（うち結果なし ${unclassified} 件）`);
console.log(`時間の合計（重み、上限 60 秒）：${(weightSum / 60000).toFixed(1)} 分`);
console.log("");
console.log("| カテゴリ | サンプルの数 | 割合（数） | 時間（分） | 割合（時間） |");
console.log("|---|---:|---:|---:|---:|");
for (const c of SAMPLE_PLACE_CATEGORY_ORDER) {
  const n = countTotals.get(c) ?? 0;
  const w = weightTotals.get(c) ?? 0;
  console.log(`| ${PLACE_CATEGORY_LABELS_JA[c]}（${c}） | ${n} | ${pct(n, countSum)} | ${(w / 60000).toFixed(1)} | ${pct(w, weightSum)} |`);
}

const shareObj = (m: Map<SamplePlaceCategory, number>, total: number) =>
  Object.fromEntries([...m.entries()].map(([c, v]) => [c, total === 0 ? 0 : v / total]));
const coarseCount = toCoarseShares(shareObj(countTotals, countSum), PLACE_COARSE_VERSION);
const coarseWeight = toCoarseShares(shareObj(weightTotals, weightSum), PLACE_COARSE_VERSION);
console.log("");
console.log(`| 粗い分類（${PLACE_COARSE_VERSION}） | 割合（数） | 割合（時間） |`);
console.log("|---|---:|---:|");
for (const g of getCoarseMap(PLACE_COARSE_VERSION).groups) {
  console.log(`| ${g.labelJa} | ${(100 * coarseCount[g.code]).toFixed(1)}% | ${(100 * coarseWeight[g.code]).toFixed(1)}% |`);
}

perSessionOther.sort((a, b) => a - b);
if (perSessionOther.length > 0) {
  const median = perSessionOther[Math.floor((perSessionOther.length - 1) / 2)];
  console.log("");
  console.log(
    `記録ごとの「その他」の割合（時間）：最小 ${(100 * perSessionOther[0]).toFixed(1)}%、`
      + `中央値 ${(100 * median).toFixed(1)}%、最大 ${(100 * perSessionOther[perSessionOther.length - 1]).toFixed(1)}%`,
  );
}
