import type { SupabaseClient } from "@supabase/supabase-js";

import {
  createJoinRunWithResults,
  DEFAULT_JOIN_ALGORITHM_CONFIG,
  DEFAULT_JOIN_ALGORITHM_VERSION,
} from "@/lib/join-runs";
import type { JoinRun } from "@/lib/join-runs";
import type { Journey } from "@/lib/journeys";
import { listConfirmedListeningEventsWithTrack } from "@/lib/listening-events";
import { listLocationSamplesBySession } from "@/lib/location-samples";

import { buildJoinResultDrafts } from "./build-join-results.ts";

export type JourneyJoinSummary = {
  joinRun: JoinRun;
  listeningEventCount: number;
  locationSampleCount: number;
  joinedCount: number;
  startUnknownCount: number;
};

/**
 * Journeyの再生イベントと位置サンプルを現行アルゴリズムで結合し、新しいjoin_runとして保存する。
 * 以前のjoin_runは削除しない（何度実行しても、最新のrunが現在の結果になる）。
 */
export async function runJourneyJoin(
  client: SupabaseClient,
  journey: Pick<Journey, "id" | "sessionId">,
): Promise<JourneyJoinSummary> {
  const [locationSamples, listeningEvents] = await Promise.all([
    listLocationSamplesBySession(client, journey.sessionId),
    listConfirmedListeningEventsWithTrack(client, journey.sessionId),
  ]);
  const drafts = buildJoinResultDrafts(listeningEvents, locationSamples);

  const joinRun = await createJoinRunWithResults(
    client,
    {
      journeyId: journey.id,
      algorithmVersion: DEFAULT_JOIN_ALGORITHM_VERSION,
      algorithmConfig: DEFAULT_JOIN_ALGORITHM_CONFIG,
    },
    drafts,
  );

  return {
    joinRun,
    listeningEventCount: listeningEvents.length,
    locationSampleCount: locationSamples.length,
    joinedCount: drafts.length,
    startUnknownCount: drafts.filter((draft) => draft.endMethod === "unknown").length,
  };
}
