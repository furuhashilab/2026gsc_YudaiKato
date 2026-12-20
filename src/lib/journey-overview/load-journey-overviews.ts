import type { SupabaseClient } from "@supabase/supabase-js";

import { firstTransportMode, journeyDisplayName, journeyDistanceM } from "../journey-display/index.ts";
import { listJourneys } from "../journeys/index.ts";
import type { Journey } from "../journeys/index.ts";
import { listLocationSamplesBySession } from "../location-samples/index.ts";
import { listRecordingSessions } from "../recording-sessions/index.ts";
import type { RecordingSessionStatus } from "../recording-sessions/index.ts";
import type { TransportMode } from "../transport-segments/index.ts";

import { buildRouteThumbnail } from "./route-thumbnail.ts";
import type { RouteThumbnail } from "./route-thumbnail.ts";

/**
 * Home・Library の一覧に出す値をまとめて読む（読み取りだけ。研究データは変更しない）。
 *
 * - 結合済みか（join_runs があるか）・最初の移動手段・取得した曲数は、Journey ごとではなく
 *   セッション／Journey の ID でまとめて 1 回ずつ問い合わせる（刷新前は Journey ごとに件数を 2 回問い合わせていた）。
 * - 距離とサムネイルには位置サンプルが要るため、Journey ごとに listLocationSamplesBySession で読む（全件をページで読む）。
 *   同時に読む数は OVERVIEW_SAMPLE_CONCURRENCY までに抑える。読んだ座標はサーバーで SVG のパスにし、ブラウザには送らない。
 * - 取得した曲数は、刷新前の Library・Saved と同じく confirmed の listening_events の件数（開始時刻不明を含む。§3.4）。
 * - 呼び出し側で本人の userId を渡すこと（service role のクライアントで読むため、user_id で絞る）。
 */

export const OVERVIEW_SAMPLE_CONCURRENCY = 8;
/** .in() に渡す ID の数の上限（URL の長さを抑える）。 */
const IN_CHUNK_SIZE = 100;
const PAGE_SIZE = 1000;

export type JourneyOverview = {
  kind: "journey";
  id: string;
  sessionId: string;
  name: string;
  startedAt: string;
  endedAt: string | null;
  firstTransportMode: TransportMode | null;
  distanceM: number;
  trackCount: number;
  /** 結合（join_runs）が 1 回でも行われたか。false なら「未結合」。 */
  joined: boolean;
  thumbnail: RouteThumbnail;
};

/** journeys に行が無いセッション（記録が最後まで終わらなかった、または Journey の作成だけ失敗した）。 */
export type UnfinishedSessionOverview = {
  kind: "session";
  sessionId: string;
  startedAt: string;
  status: RecordingSessionStatus;
};

export type JourneyOverviews = {
  /** 新しい順。limit を渡したときは先頭の limit 件だけ。 */
  journeys: JourneyOverview[];
  /** 新しい順。limit に関係なくすべて。 */
  unfinishedSessions: UnfinishedSessionOverview[];
  /** limit で切る前の Journey の件数。 */
  journeyCount: number;
  /**
   * status = recording のセッション（新しい順）。Journey の有無を問わない（Journey を作ったあと Saved が
   * セッションを終了させる前に閉じた場合も、まだ recording のまま）。Home の「終了していない記録があります」に使う。
   */
  recordingSessionIds: string[];
};

function chunk<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let index = 0; index < items.length; index += size) chunks.push(items.slice(index, index + size));
  return chunks;
}

/** column が ids のどれかに一致する行を全件読む（API の行数の上限で切れないよう、ページで読む）。 */
async function selectAllIn<T>(
  db: SupabaseClient,
  table: string,
  columns: string,
  column: string,
  ids: string[],
  filter: { equals?: Record<string, string>; isNull?: string[] } = {},
): Promise<T[]> {
  const rows: T[] = [];
  for (const idChunk of chunk(ids, IN_CHUNK_SIZE)) {
    for (let from = 0; ; ) {
      let query = db.from(table).select(columns).in(column, idChunk);
      for (const [key, value] of Object.entries(filter.equals ?? {})) query = query.eq(key, value);
      for (const key of filter.isNull ?? []) query = query.is(key, null);
      const { data, error } = await query.order("id").range(from, from + PAGE_SIZE - 1);
      if (error) throw error;
      const page = (data ?? []) as T[];
      if (page.length === 0) break;
      rows.push(...page);
      from += page.length;
    }
  }
  return rows;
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

export async function loadJourneyOverviews(
  db: SupabaseClient,
  userId: string,
  options: { limit?: number } = {},
): Promise<JourneyOverviews> {
  const [allJourneys, sessions] = await Promise.all([listJourneys(db, userId), listRecordingSessions(db, userId)]);

  const recordingSessionIds = sessions.filter((session) => session.status === "recording").map((session) => session.id);
  const sessionIdsWithJourney = new Set(allJourneys.map((journey) => journey.sessionId));
  const unfinishedSessions: UnfinishedSessionOverview[] = sessions
    .filter((session) => !sessionIdsWithJourney.has(session.id))
    .map((session) => ({ kind: "session", sessionId: session.id, startedAt: session.startedAt, status: session.status }));

  const journeys: Journey[] = options.limit === undefined ? allJourneys : allJourneys.slice(0, options.limit);
  if (journeys.length === 0) {
    return { journeys: [], unfinishedSessions, journeyCount: allJourneys.length, recordingSessionIds };
  }

  const journeyIds = journeys.map((journey) => journey.id);
  const sessionIds = journeys.map((journey) => journey.sessionId);

  // 位置サンプル（距離・サムネイル用）と、まとめて読む 3 つの問い合わせを並行して読む。
  // 位置サンプルの要約（距離とサムネイル）だけを残し、サンプルそのものは保持しない。
  const [joinRuns, transportSegments, listeningEvents, sampleSummaries] = await Promise.all([
    selectAllIn<{ journey_id: string }>(db, "join_runs", "journey_id", "journey_id", journeyIds),
    selectAllIn<{ session_id: string; mode: TransportMode; started_at: string }>(
      db, "transport_segments", "session_id, mode, started_at", "session_id", sessionIds,
      { isNull: ["superseded_at"] },
    ),
    selectAllIn<{ session_id: string }>(
      db, "listening_events", "session_id", "session_id", sessionIds,
      { equals: { status: "confirmed" } },
    ),
    mapWithConcurrency(journeys, OVERVIEW_SAMPLE_CONCURRENCY, async (journey) => {
      const samples = await listLocationSamplesBySession(db, journey.sessionId);
      return { distanceM: journeyDistanceM(samples), thumbnail: buildRouteThumbnail(samples) };
    }),
  ]);

  const joinedJourneyIds = new Set(joinRuns.map((row) => row.journey_id));
  const segmentsBySession = new Map<string, { mode: TransportMode; startedAt: string }[]>();
  for (const row of transportSegments) {
    const list = segmentsBySession.get(row.session_id) ?? [];
    list.push({ mode: row.mode, startedAt: row.started_at });
    segmentsBySession.set(row.session_id, list);
  }
  const trackCountBySession = new Map<string, number>();
  for (const row of listeningEvents) {
    trackCountBySession.set(row.session_id, (trackCountBySession.get(row.session_id) ?? 0) + 1);
  }

  const overviews = journeys.map((journey, index): JourneyOverview => {
    const mode = firstTransportMode(segmentsBySession.get(journey.sessionId) ?? []);
    return {
      kind: "journey",
      id: journey.id,
      sessionId: journey.sessionId,
      name: journeyDisplayName({ title: journey.title, startedAt: journey.startedAt, firstTransportMode: mode }),
      startedAt: journey.startedAt,
      endedAt: journey.endedAt,
      firstTransportMode: mode,
      distanceM: sampleSummaries[index].distanceM,
      trackCount: trackCountBySession.get(journey.sessionId) ?? 0,
      joined: joinedJourneyIds.has(journey.id),
      thumbnail: sampleSummaries[index].thumbnail,
    };
  });

  return { journeys: overviews, unfinishedSessions, journeyCount: allJourneys.length, recordingSessionIds };
}
