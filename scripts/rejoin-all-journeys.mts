import { createClient } from "@supabase/supabase-js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { createJoinRunWithResults } from "../src/lib/join-runs/index.ts";
import { listConfirmedListeningEventsWithTrack } from "../src/lib/listening-events/index.ts";
import type { ListeningEventWithTrack } from "../src/lib/listening-events/index.ts";
import { listLocationSamplesBySession } from "../src/lib/location-samples/index.ts";
import type { LocationSample } from "../src/lib/location-samples/index.ts";
import { joinScrobblesWithLocations } from "../src/lib/timeline-join/index.ts";
import type {
  TimelineJoinStatus,
  TimelineLocationSample,
  TimelineScrobble,
} from "../src/lib/timeline-join/index.ts";

/**
 * 既存Journey全件をアルゴリズムv0.2（geolocation_recorded_at優先）で再結合する。
 * 旧join_runは削除せず、新しいjoin_runを追加するのみ。
 *
 * 比較のため、同じ入力スナップショットから「v0.1相当（recorded_atのみ使用）」も
 * メモリ上でのみ再計算し、DBには書き込まない。実際のv0.1 join_runの再現ではなく、
 * 「この修正が無かったら今日の時点でどう結合されていたか」を同一データで比較する。
 *
 * 注意（2026-12-04）：このスクリプトはv0.2への移行の記録として残している。現行の結合は
 * v0.3（ListenBrainzの再生終了時刻を使う）であり、ここでの再計算は終了時刻を使わないv0.2の規則のため、
 * 書き込むjoin_runのバージョンはv0.2に固定する。現行アルゴリズムで再結合する場合は
 * 結果画面の「曲を再取得」または POST /api/journeys/[id]/join を使う。
 * 全員の記録をまとめて「曲を再取得」と同じ処理（取り込み直し＋現行の結合）にかける場合は scripts/refetch-all-journeys.mts を使う。
 */

/** このスクリプトが書き込むjoin_runのバージョン（現行のDEFAULT_JOIN_ALGORITHM_VERSIONとは独立）。 */
const SCRIPT_JOIN_ALGORITHM_VERSION = "v0.2";
const SCRIPT_JOIN_ALGORITHM_CONFIG = {
  maxGapMs: 30_000,
  representativeMethod: "nearest_midpoint",
  intervalRule: "half-open",
};

function requireEnv(env: Record<string, string>, name: string): string {
  const value = env[name];
  if (!value) throw new Error(`環境変数 ${name} が.env.localにありません。`);
  return value;
}

function loadEnvLocal(path: string): Record<string, string> {
  if (!existsSync(path)) return {};
  return Object.fromEntries(
    readFileSync(path, "utf8")
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith("#") && line.includes("="))
      .map((line) => {
        const idx = line.indexOf("=");
        return [line.slice(0, idx), line.slice(idx + 1)];
      }),
  );
}

function toTimelineScrobble(event: ListeningEventWithTrack): TimelineScrobble {
  return {
    id: event.id,
    externalEventKey: event.externalEventKey,
    trackName: event.trackName,
    artistName: event.artistName,
    playedAt: event.startedAt,
    playedAtUnixMs: Date.parse(event.startedAt),
    durationMs: null,
    source: "lastfm",
  };
}

/** v0.1相当：ブラウザが位置を受け取った時刻(recorded_at、端末時計)のみを使う（比較用、DBには書き込まない）。 */
function toTimelineLocationSampleV1(sample: LocationSample): TimelineLocationSample {
  return {
    id: sample.id,
    recordedAt: sample.recordedAt,
    recordedAtUnixMs: Date.parse(sample.recordedAt),
    latitude: sample.latitude,
    longitude: sample.longitude,
    accuracyM: sample.accuracyM,
    source: "geolocation",
  };
}

/** v0.2：端末測位時刻(geolocation_recorded_at)優先、NULL時のみrecorded_atへフォールバック。 */
function toTimelineLocationSampleV2(sample: LocationSample): TimelineLocationSample {
  const effectiveRecordedAt = sample.geolocationRecordedAt ?? sample.recordedAt;
  return {
    id: sample.id,
    recordedAt: effectiveRecordedAt,
    recordedAtUnixMs: Date.parse(effectiveRecordedAt),
    latitude: sample.latitude,
    longitude: sample.longitude,
    accuracyM: sample.accuracyM,
    source: "geolocation",
  };
}

function emptyStatusCounts(): Record<TimelineJoinStatus, number> {
  return { matched: 0, partial: 0, unmatched: 0 };
}

const DRY_RUN = process.env.DRY_RUN === "1";

async function main() {
  // 実行時のCWDに依存しないよう、リポジトリルート(このスクリプトの一つ上の階層)の
  // .env.localを解決する。既に環境変数(CIなど)がセットされていればそちらを優先する。
  const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
  const processEnv = Object.fromEntries(
    Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined),
  );
  const env = { ...loadEnvLocal(resolve(repoRoot, ".env.local")), ...processEnv };
  const db: SupabaseClient = createClient(
    requireEnv(env, "NEXT_PUBLIC_SUPABASE_URL"),
    requireEnv(env, "SUPABASE_SERVICE_ROLE_KEY"),
    { auth: { autoRefreshToken: false, persistSession: false } },
  );

  const { data: journeys, error: journeysError } = await db
    .from("journeys")
    .select("id, session_id")
    .order("started_at", { ascending: true });
  if (journeysError) throw journeysError;

  let successCount = 0;
  const failures: { journeyId: string; message: string }[] = [];
  let totalLocationSamples = 0;
  let changedAssignmentSamples = 0;
  const statusCountsV1 = emptyStatusCounts();
  const statusCountsV2 = emptyStatusCounts();
  const perJourney: Record<string, unknown>[] = [];

  for (const journey of journeys ?? []) {
    try {
      const [locationSamples, listeningEvents] = await Promise.all([
        listLocationSamplesBySession(db, journey.session_id),
        listConfirmedListeningEventsWithTrack(db, journey.session_id),
      ]);
      const scrobbles = listeningEvents.map(toTimelineScrobble);

      const resultsV1 = joinScrobblesWithLocations(
        scrobbles,
        locationSamples.map(toTimelineLocationSampleV1),
      );
      const resultsV2 = joinScrobblesWithLocations(
        scrobbles,
        locationSamples.map(toTimelineLocationSampleV2),
      );

      for (const r of resultsV1) statusCountsV1[r.matchStatus]++;
      for (const r of resultsV2) statusCountsV2[r.matchStatus]++;

      const assignV1 = new Map<string, string>();
      for (const r of resultsV1) for (const s of r.locationSamples) assignV1.set(s.id, r.eventId);
      const assignV2 = new Map<string, string>();
      for (const r of resultsV2) for (const s of r.locationSamples) assignV2.set(s.id, r.eventId);

      let journeyChanged = 0;
      for (const sample of locationSamples) {
        totalLocationSamples++;
        const a1 = assignV1.get(sample.id) ?? null;
        const a2 = assignV2.get(sample.id) ?? null;
        if (a1 !== a2) {
          changedAssignmentSamples++;
          journeyChanged++;
        }
      }

      const joinRun = DRY_RUN
        ? { id: "(dry-run, not written)" }
        : await createJoinRunWithResults(
          db,
          {
            journeyId: journey.id,
            algorithmVersion: SCRIPT_JOIN_ALGORITHM_VERSION,
            algorithmConfig: SCRIPT_JOIN_ALGORITHM_CONFIG,
          },
          resultsV2.map((result) => ({
            listeningEventId: result.eventId,
            representativeLocationId: null,
            estimatedEndedAt: result.estimatedEndedAt,
            endMethod: result.endMethod,
            matchStatus: result.matchStatus,
            locationSampleCount: result.locationSampleCount,
            warnings: result.warnings,
          })),
        );

      successCount++;
      perJourney.push({
        journeyId: journey.id,
        joinRunId: joinRun.id,
        locationSampleCount: locationSamples.length,
        changedAssignmentSamples: journeyChanged,
        resultCountV1: resultsV1.length,
        resultCountV2: resultsV2.length,
      });
      console.error(`OK journey=${journey.id} joinRunId=${joinRun.id}`);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      failures.push({ journeyId: journey.id, message });
      console.error(`FAILED journey=${journey.id}: ${message}`);
    }
  }

  console.log(JSON.stringify(
    {
      journeyTotal: journeys?.length ?? 0,
      successCount,
      failureCount: failures.length,
      failures,
      totalLocationSamples,
      changedAssignmentSamples,
      changedAssignmentRate:
        totalLocationSamples === 0 ? null : changedAssignmentSamples / totalLocationSamples,
      matchStatusV1: statusCountsV1,
      matchStatusV2: statusCountsV2,
      perJourney,
    },
    null,
    2,
  ));
}

await main();
