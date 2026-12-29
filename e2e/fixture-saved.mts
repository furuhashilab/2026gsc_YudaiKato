/**
 * saved-flow.mts（Saved・Detail の比較）用の Journey を、開発用 DB に 1 件作る。本番には使わない。
 *
 * 作るもの（架空。実行ごとに新しいセッション・Journey を作る）：
 *   - e2e 専用のユーザー（e2e-saved@example.com。無ければ作る。パスワードは SEED_USER_PASSWORD + "-e2e"）
 *     同意は v2 → v3 の順に記録する（ガードは今の版 v3 を見る）。ListenBrainz のユーザー名は架空（mwm-e2e-user）。
 *   - **v2 の同意を付けた**、終了済みの Recording Session（約 15 分。終了は 1 分前＝終了時の天気の再要求を受け付ける時間内）
 *     v2 の同意のセッションでは、取り込み（POST /listens）が「対象外」として飛ばされ、結合（POST /join）まで進む。
 *     架空のユーザー名でも、保存後の処理（runPendingSteps）を最後まで通して join_runs・join_results を比べられる。
 *   - 位置サンプル（10 秒ごと）、移動手段（徒歩 → 電車、live）、開始時の気分（happy）
 *   - 曲 4 件（ListenBrainz 形式の架空データを parseListen で変換。Spotify 経由・再生時間あり）
 *   - Journey（createJourney と同じ値で挿入。結合はまだしない＝Saved を開くと保存後の処理が走る）
 *
 * 使い方：node --experimental-strip-types e2e/fixture-saved.mts <出力 JSON>
 */
import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";

import { createClient } from "@supabase/supabase-js";

import { assertDevTarget, readDevEnv } from "./lib.mts";

const [outPath] = process.argv.slice(2);
if (!outPath) {
  console.error("使い方：node --experimental-strip-types e2e/fixture-saved.mts <出力 JSON>");
  process.exit(2);
}
assertDevTarget();
const env = readDevEnv();

process.env.RESEARCH_CONSENT_VERSION = "v3";
const { recordResearchConsent } = await import("../src/lib/research-consents/research-consents.ts");
const { upsertListenBrainzUsername } = await import("../src/lib/music-accounts/music-accounts.ts");
const { createLocationSamples } = await import("../src/lib/location-samples/location-samples.ts");
const { switchTransportMode, closeOpenTransportSegment } = await import("../src/lib/transport-segments/transport-segments.ts");
const { setMoodResponse } = await import("../src/lib/mood-responses/mood-responses.ts");
const { parseListen } = await import("../src/lib/listenbrainz/to-listening-event.ts");
const { findOrCreateTrack } = await import("../src/lib/tracks/tracks.ts");
const { createListeningEvents } = await import("../src/lib/listening-events/listening-events.ts");
// journeys.ts は "@/" の別名で import しているため Node から直接読めない。createJourney と同じ値で挿入する。
const { DEFAULT_JOURNEY_ALGORITHM_VERSION } = await import("../src/lib/journeys/types.ts");

const DEV_HOST = new URL(env.NEXT_PUBLIC_SUPABASE_URL).host;
const devOnlyFetch: typeof fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.host !== DEV_HOST) throw new Error("blocked: request to a host other than the dev Supabase project");
  return fetch(input, init);
};
const db = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
  global: { fetch: devOnlyFetch },
});

export const E2E_EMAIL = "e2e-saved@example.com";
const E2E_PASSWORD = `${env.SEED_USER_PASSWORD}-e2e`;
const E2E_LB_USER = "mwm-e2e-user";

// --- ユーザー（無ければ作る）と、v2 の同意 ---
const { data: list, error: listError } = await db.auth.admin.listUsers({ perPage: 200 });
if (listError) throw listError;
let userId = list.users.find((user) => user.email === E2E_EMAIL)?.id;
if (!userId) {
  const { data: created, error } = await db.auth.admin.createUser({ email: E2E_EMAIL, password: E2E_PASSWORD, email_confirm: true });
  if (error) throw error;
  userId = created.user.id;
  // v2 → v3 の順に記録する（consent_events は追記のみ。最新が v3 なのでガードを通る）。
  const { error: v2Error } = await db.from("consent_events").insert({ user_id: userId, event_type: "granted", version: "v2" });
  if (v2Error) throw v2Error;
  await recordResearchConsent(db, userId);
  await upsertListenBrainzUsername(db, userId, E2E_LB_USER);
}
const { data: v2Event, error: v2LookupError } = await db.from("consent_events")
  .select("id").eq("user_id", userId).eq("event_type", "granted").eq("version", "v2").limit(1).single();
if (v2LookupError) throw v2LookupError;

// --- セッション（v2 の同意、15 分、1 分前に終了） ---
const SEC = 1_000;
const MIN = 60 * SEC;
const T_END = Date.now() - 1 * MIN;
const T0 = T_END - 15 * MIN;
const iso = (ms: number) => new Date(ms).toISOString();

const { data: session, error: sessionError } = await db.from("recording_sessions").insert({
  user_id: userId,
  started_at: iso(T0),
  status: "recording",
  consent_event_id: v2Event.id,
  client_started_at: iso(T0 + 300),
}).select().single();
if (sessionError) throw sessionError;

await switchTransportMode(db, { sessionId: session.id, mode: "walk", at: iso(T0 + 300), clientEventId: randomUUID() });
await setMoodResponse(db, session.id, { timing: "start", listeningEventId: null, mood: "happy", note: null, answeredAt: iso(T0 + 10 * SEC) });
await switchTransportMode(db, { sessionId: session.id, mode: "train", at: iso(T0 + 8 * MIN), clientEventId: randomUUID() });

type Sample = Parameters<typeof createLocationSamples>[2][number];
const samples: Sample[] = [];
for (let t = T0 + 2 * SEC, i = 0; t < T_END; t += 10 * SEC, i++) {
  samples.push({
    sampleId: randomUUID(),
    recordedAt: iso(t + 40),
    geolocationRecordedAt: iso(t),
    positionAgeAtReceiptMs: 40,
    latitude: 35.6812 + 0.0001 * i,
    longitude: 139.7671 + 0.0002 * i,
    accuracyM: 8,
    speedMps: 1.3,
    headingDeg: 45,
    altitudeM: 20,
    visibilityState: "visible",
    intervalFromPrevMs: 10_000,
  });
}
for (let i = 0; i < samples.length; i += 50) await createLocationSamples(db, session.id, samples.slice(i, i + 50));

const { error: endError } = await db.from("recording_sessions")
  .update({ status: "completed", ended_at: iso(T_END), client_ended_at: iso(T_END - 200) })
  .eq("id", session.id);
if (endError) throw endError;
await closeOpenTransportSegment(db, session.id, iso(T_END - 200));

// --- 曲 4 件（3 分ずつ。終了時刻＝listened_at、再生時間あり） ---
const listens = [0, 1, 2, 3].map((n) => ({
  listened_at: Math.floor((T0 + (2 + 3 * (n + 1)) * MIN) / SEC),
  track_metadata: {
    track_name: `E2E Track ${n + 1}`,
    artist_name: "E2E Artist",
    release_name: "E2E Album",
    additional_info: { music_service: "spotify.com", submission_client: "listenbrainz", duration_ms: 3 * MIN },
  },
}));
const parsed = listens.map((listen) => parseListen(listen, E2E_LB_USER)).filter((p) => p !== null);
const tracks = await Promise.all(parsed.map((p) => findOrCreateTrack(db, {
  title: p.trackName, artistName: p.artistName, albumName: p.albumName, durationMs: p.durationMs,
})));
await createListeningEvents(db, parsed.map((p, i) => ({
  sessionId: session.id,
  trackId: tracks[i].id,
  externalEventKey: p.externalEventKey,
  startedAt: iso(p.startedAtMs),
  endedAt: p.endedAtMs === null ? null : iso(p.endedAtMs),
  startTimeMethod: p.startTimeMethod,
  source: "listenbrainz_listen",
  rawPayload: p.raw as Record<string, unknown>,
})));

// --- Journey（POST /api/journeys の createJourney と同じ値。結合はまだしない） ---
const { data: journey, error: journeyError } = await db.from("journeys").insert({
  session_id: session.id,
  user_id: userId,
  started_at: session.started_at,
  algorithm_version: DEFAULT_JOURNEY_ALGORITHM_VERSION,
  title: null,
}).select("id").single();
if (journeyError) throw journeyError;

writeFileSync(outPath, `${JSON.stringify({ email: E2E_EMAIL, journeyId: journey.id, sessionId: session.id }, null, 2)}\n`);
console.log(`fixture: Journey 1 件（位置 ${samples.length} 件、曲 ${parsed.length} 件、v2 の同意、未結合）→ ${outPath}`);
