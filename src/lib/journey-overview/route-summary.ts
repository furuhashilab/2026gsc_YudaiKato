import type { SupabaseClient } from "@supabase/supabase-js";

import { journeyDistanceM } from "../journey-display/distance.ts";
import type { MapLocationSample } from "../journey-map/journey-map-data.ts";

import { buildRouteThumbnail } from "./route-thumbnail.ts";
import type { RouteThumbnail } from "./route-thumbnail.ts";

/**
 * Home・Library の経路の図（SVG）と距離（表示専用。仕様書 §3.4・§5.3）。読み取りだけ。
 *
 * 計算は今までと同じ関数（journeyDistanceM・buildRouteThumbnail）。違うのは位置サンプルの読み方だけ：
 * - 計算に使う 6 列だけを読む（ROUTE_SAMPLE_COLUMNS）。全 15 列に比べて転送量が約半分になる。
 * - 1 ページ目と一緒に件数（count: exact）を受け取り、残りのページは並行して読む
 *   （今まではページを順番に読み、最後に空のページを読んで止めていた）。
 * - 件数とページの中身が合わない場合（API の行数の上限が PAGE_SIZE より小さい、読んでいる間に行が増えた）は、
 *   空のページが返るまで順番に読む方法に切り替える（今までと同じ読み方）。
 * - 時刻結合・地図が使う listLocationSamplesBySession（location-samples）は使わず、変更もしない。
 *
 * 距離とサムネイルは、どちらも点を「時刻、同時刻なら id」で並べ直してから計算するため、読んだ順番には依存しない。
 * 重複した id は今までと同じく 1 件にまとめる。
 */

export const ROUTE_SAMPLE_COLUMNS = "id, recorded_at, geolocation_recorded_at, latitude, longitude, accuracy_m";
export const ROUTE_SAMPLE_PAGE_SIZE = 1000;
/** 1 つの Journey について、同時に読むページの数の上限。 */
export const ROUTE_SAMPLE_PAGE_CONCURRENCY = 4;

export type RouteSummary = {
  distanceM: number;
  thumbnail: RouteThumbnail;
};

type RouteSampleRow = {
  id: string;
  recorded_at: string;
  geolocation_recorded_at: string | null;
  latitude: number;
  longitude: number;
  accuracy_m: number | null;
};

type PageResult = { data: RouteSampleRow[]; count: number | null };

function toSample(row: RouteSampleRow): MapLocationSample {
  return {
    id: row.id,
    recordedAt: row.recorded_at,
    geolocationRecordedAt: row.geolocation_recorded_at,
    latitude: row.latitude,
    longitude: row.longitude,
    accuracyM: row.accuracy_m,
  };
}

/** 距離とサムネイル。今までの Home・Library と同じ関数で計算する。 */
export function summarizeRoute(samples: MapLocationSample[]): RouteSummary {
  return { distanceM: journeyDistanceM(samples), thumbnail: buildRouteThumbnail(samples) };
}

async function readPage(
  db: SupabaseClient,
  sessionId: string,
  from: number,
  pageSize: number,
  withCount: boolean,
): Promise<PageResult> {
  const { data, error, count } = await db
    .from("location_samples")
    .select(ROUTE_SAMPLE_COLUMNS, withCount ? { count: "exact" } : undefined)
    .eq("session_id", sessionId)
    .order("recorded_at", { ascending: true })
    .order("id", { ascending: true })
    .range(from, from + pageSize - 1);
  if (error) throw error;
  return { data: (data ?? []) as unknown as RouteSampleRow[], count: count ?? null };
}

async function mapWithConcurrency<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index]);
    }
  });
  await Promise.all(workers);
  return results;
}

function dedupeById(rows: RouteSampleRow[]): RouteSampleRow[] {
  const seen = new Set<string>();
  return rows.filter((row) => (seen.has(row.id) ? false : (seen.add(row.id), true)));
}

/** 空のページが返るまで順番に読む（今までの読み方。件数が合わないときだけ使う）。 */
async function readSequentially(db: SupabaseClient, sessionId: string, pageSize: number): Promise<RouteSampleRow[]> {
  const rows: RouteSampleRow[] = [];
  for (let from = 0; ; ) {
    const page = await readPage(db, sessionId, from, pageSize, false);
    if (page.data.length === 0) break;
    rows.push(...page.data);
    from += page.data.length;
  }
  return dedupeById(rows);
}

/** セッションの位置サンプルを、距離とサムネイルに要る 6 列だけ全件読む。 */
export async function listRouteSamplesBySession(
  db: SupabaseClient,
  sessionId: string,
  options: { pageSize?: number; concurrency?: number } = {},
): Promise<MapLocationSample[]> {
  const pageSize = options.pageSize ?? ROUTE_SAMPLE_PAGE_SIZE;
  const concurrency = options.concurrency ?? ROUTE_SAMPLE_PAGE_CONCURRENCY;

  const first = await readPage(db, sessionId, 0, pageSize, true);
  const total = first.count;
  // 件数が返らない、または 1 ページ目が期待より短い（API の行数の上限が pageSize より小さい）なら順番に読む。
  if (total === null || first.data.length !== Math.min(pageSize, total)) {
    return (await readSequentially(db, sessionId, pageSize)).map(toSample);
  }

  const offsets: number[] = [];
  for (let from = pageSize; from < total; from += pageSize) offsets.push(from);
  const rest = await mapWithConcurrency(offsets, concurrency, (from) => readPage(db, sessionId, from, pageSize, false));

  const rows = dedupeById([first, ...rest].flatMap((page) => page.data));
  // 読んでいる間に行が増えた・減った場合、ページの境目で行が抜けたり重なったりしうるので、順番に読み直す。
  if (rows.length !== total) {
    return (await readSequentially(db, sessionId, pageSize)).map(toSample);
  }
  return rows.map(toSample);
}

export async function loadRouteSummary(db: SupabaseClient, sessionId: string): Promise<RouteSummary> {
  return summarizeRoute(await listRouteSamplesBySession(db, sessionId));
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * 本人の Journey の経路の図と距離（GET /api/journeys/[id]/route-summary の中身）。
 * journeys を id と user_id の両方で絞って読み、本人の Journey でなければ（他人の ID・存在しない ID・
 * UUID でない文字列）null を返す。呼び出し側は null を 404 にする（存在するかどうかを明かさない）。
 * userId は認証済みのユーザーの ID を渡すこと（service role のクライアントで読むため）。
 */
export async function loadOwnRouteSummary(
  db: SupabaseClient,
  userId: string,
  journeyId: string,
): Promise<RouteSummary | null> {
  if (!UUID_PATTERN.test(journeyId)) return null;
  const { data, error } = await db
    .from("journeys")
    .select("session_id")
    .eq("id", journeyId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  return loadRouteSummary(db, (data as { session_id: string }).session_id);
}
