/**
 * 開発用 Supabase にだけ書き込むシード（架空のデータ）。本番の DB には絶対に実行しない。
 *
 * 安全装置：
 *   1. 実行前に scripts/check-supabase-target.mts を実行し、.env.local が本番と別のプロジェクトであることを確かめる。
 *   2. Supabase クライアントの通信先を .env.local のホストだけに制限する（他のホストへのリクエストは送信前に止める）。
 *   3. --apply を付けない限り、書き込まずに内容（件数と時刻）だけを表示する。
 *
 * 作るもの（すべて架空。座標は東京駅付近を中心とした計算上の経路で、実在の移動ではない）：
 *   - テストユーザー 1 人（Auth 管理 API で作成。メール確認済み扱い）
 *     メールアドレスとパスワードは .env.local の SEED_USER_EMAIL / SEED_USER_PASSWORD（本人が入力。出力しない）
 *   - 同意 v3（アプリと同じ recordResearchConsent で記録）
 *   - ListenBrainz のユーザー名（架空：mwm-seed-user）
 *   - Recording Session 1 件（30 分、同意 v3 のスナップショット付き）
 *   - 位置サンプル 約 330 件（5 秒間隔、測位時刻あり。うち 3 件は測位時刻なし、1 件は受信が 1.5 秒遅れて曲の境界をまたぐ、
 *     電車区間で 3 分の欠測）
 *   - 移動手段（live）：開始時に徒歩、15 分後に電車へ乗換
 *   - 気分：開始時 happy、終了時 soso、曲ごと（1 曲目）other＋メモ
 *   - 再生履歴（ListenBrainz 形式の架空データを、アプリと同じ parseListen で変換）：
 *       Spotify 経由で再生時間あり 5 曲（end_minus_duration）、Spotify 経由で再生時間なし 1 曲（unknown_start）、
 *       Spotify 以外 1 曲（source_start）
 *   - 天気：開始時 ok（架空の値）、終了時 failed（timeout）
 *   - Journey と結合（アプリと同じ buildJoinResultDrafts・create_join_run_with_results。結合 v0.3）
 *
 * 使い方：
 *   node --experimental-strip-types scripts/seed-dev.mts          # 内容の表示だけ（書き込まない）
 *   node --experimental-strip-types scripts/seed-dev.mts --apply  # 開発用 DB に書き込む
 */
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { createClient } from "@supabase/supabase-js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const APPLY = process.argv.includes("--apply");

// --- 1. 接続先の確認（本番と同じなら check-supabase-target が終了コード 1 で止まり、ここで例外になる） ---
execFileSync(process.execPath, ["--experimental-strip-types", resolve(ROOT, "scripts/check-supabase-target.mts")], {
  stdio: "inherit",
});

function readEnvFile(path: string): Record<string, string> {
  if (!existsSync(path)) throw new Error(`${path} がありません。`);
  return Object.fromEntries(
    readFileSync(path, "utf8").split("\n")
      .map((line) => line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/))
      .filter((match): match is RegExpMatchArray => match !== null)
      .map((match) => [match[1], match[2].replace(/^["']|["']$/g, "")]),
  );
}
const env = readEnvFile(resolve(ROOT, ".env.local"));
for (const key of ["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "SEED_USER_EMAIL", "SEED_USER_PASSWORD"]) {
  if (!env[key]) throw new Error(`.env.local に ${key} がありません。`);
}

// アプリのコードと同じ判定（同意 v3）で動かすため、ライブラリを読み込む前に設定する。
process.env.RESEARCH_CONSENT_VERSION = "v3";
const { recordResearchConsent } = await import("../src/lib/research-consents/research-consents.ts");
const { upsertListenBrainzUsername } = await import("../src/lib/music-accounts/music-accounts.ts");
const { createLocationSamples, listLocationSamplesBySession } = await import("../src/lib/location-samples/location-samples.ts");
const { switchTransportMode, closeOpenTransportSegment } = await import("../src/lib/transport-segments/transport-segments.ts");
const { setMoodResponse } = await import("../src/lib/mood-responses/mood-responses.ts");
const { parseListen } = await import("../src/lib/listenbrainz/to-listening-event.ts");
const { findOrCreateTrack } = await import("../src/lib/tracks/tracks.ts");
const { createListeningEvents, listConfirmedListeningEventsWithTrack } = await import("../src/lib/listening-events/listening-events.ts");
const { saveWeatherObservation } = await import("../src/lib/weather/weather-observations.ts");
const { roundCoordinate } = await import("../src/lib/weather/weather-rules.ts");
const { buildJoinResultDrafts } = await import("../src/lib/journey-join/build-join-results.ts");
const { createJoinRunWithResults } = await import("../src/lib/join-runs/join-runs.ts");
const { DEFAULT_JOIN_ALGORITHM_CONFIG, DEFAULT_JOIN_ALGORITHM_VERSION } = await import("../src/lib/join-runs/types.ts");
const { DEFAULT_JOURNEY_ALGORITHM_VERSION } = await import("../src/lib/journeys/types.ts");

// --- 2. 通信先を開発用のホストだけに制限 ---
const DEV_HOST = new URL(env.NEXT_PUBLIC_SUPABASE_URL).host;
const devOnlyFetch: typeof fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.host !== DEV_HOST) throw new Error("blocked: request to a host other than the dev Supabase project");
  if (!APPLY) {
    const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    if (method !== "GET" && method !== "HEAD") throw new Error("blocked: write without --apply");
  }
  return fetch(input, init);
};
const db = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
  global: { fetch: devOnlyFetch },
});

// --- 3. 架空データの組み立て ---
const SEC = 1_000;
const MIN = 60 * SEC;
const T0 = Math.floor((Date.now() - 2 * 60 * MIN) / MIN) * MIN; // 2 時間前の分の頭から 30 分間
const T_END = T0 + 30 * MIN;
const TRAIN_AT = T0 + 15 * MIN;
const GAP_FROM = T0 + 20 * MIN; // 電車区間の欠測（3 分）
const GAP_TO = T0 + 23 * MIN;
const iso = (ms: number) => new Date(ms).toISOString();

const CENTER = { lat: 35.6812, lng: 139.7671 };
type SeedSample = Parameters<typeof createLocationSamples>[2][number];
const samples: SeedSample[] = [];
let index = 0;
for (let t = T0 + 2 * SEC; t < T_END; t += 5 * SEC, index++) {
  if (t >= GAP_FROM && t < GAP_TO) continue;
  const progress = (t - T0) / (30 * MIN);
  const noGeo = index === 40 || index === 41 || index === 200;
  // 曲の境界（後述の 2 曲目の開始）をまたいで受信が 1.5 秒遅れるサンプル
  const lateReceipt = index === 50;
  samples.push({
    sampleId: randomUUID(),
    recordedAt: iso(t + (lateReceipt ? 1_500 : 40)),
    geolocationRecordedAt: noGeo ? null : iso(t),
    positionAgeAtReceiptMs: lateReceipt ? 1_500 : 40,
    latitude: CENTER.lat + 0.01 * Math.sin(progress * Math.PI * 2),
    longitude: CENTER.lng - 0.02 + 0.04 * progress,
    accuracyM: index % 17 === 0 ? 45 : 8,
    speedMps: t >= TRAIN_AT ? 12 : 1.3,
    headingDeg: 90,
    altitudeM: 20,
    visibilityState: "visible",
    intervalFromPrevMs: 5_000,
  });
}

const SEED_LB_USER = "mwm-seed-user";
const spotify = (endMs: number, durationMs: number | null, n: number) => ({
  listened_at: Math.floor(endMs / SEC),
  track_metadata: {
    track_name: `Seed Track ${n}`,
    artist_name: "Seed Artist",
    release_name: "Seed Album",
    additional_info: {
      music_service: "spotify.com",
      submission_client: "listenbrainz",
      ...(durationMs === null ? {} : { duration_ms: durationMs }),
    },
  },
});
// 2 曲目の開始 = サンプル index 50 の測位時刻ちょうど＋1 秒（受信が遅れたサンプルが境界をまたぐ）
const SONG2_START = T0 + 2 * SEC + 50 * 5 * SEC + 1 * SEC;
const listens = [
  spotify(SONG2_START, SONG2_START - (T0 + 30 * SEC), 1),
  spotify(SONG2_START + 210 * SEC, 210 * SEC, 2),
  spotify(SONG2_START + 210 * SEC + 185 * SEC, 185 * SEC, 3),
  spotify(TRAIN_AT + 4 * MIN, 240 * SEC, 4), // 電車区間（欠測の前）
  spotify(GAP_TO + 1 * MIN, 200 * SEC, 5), // 欠測をまたぐ
  spotify(T_END - 2 * MIN, null, 6), // 再生時間なし → unknown_start
  { // Spotify 以外 → listened_at を開始時刻として扱う（source_start）
    listened_at: Math.floor((T_END - 90 * SEC) / SEC),
    track_metadata: { track_name: "Seed Track 7", artist_name: "Seed Artist 2", additional_info: { duration_ms: 150_000 } },
  },
];
const parsed = listens.map((listen) => parseListen(listen, SEED_LB_USER)).filter((p) => p !== null);

const summary = {
  apply: APPLY,
  window: `${iso(T0)} 〜 ${iso(T_END)}（30 分）`,
  locationSamples: samples.length,
  samplesWithoutGeolocationTime: samples.filter((s) => s.geolocationRecordedAt === null).length,
  gap: "電車区間で 3 分の欠測",
  transport: ["walk @ 開始", "train @ +15 分"],
  moods: ["start: happy", "end: soso", "retrospective（1 曲目）: other＋メモ"],
  listens: parsed.map((p) => `${p.trackName}: ${p.startTimeMethod}`),
  weather: ["start: ok（架空）", "end: failed（timeout）"],
  join: `${DEFAULT_JOIN_ALGORITHM_VERSION}（アプリと同じ関数）`,
};
console.log(JSON.stringify(summary, null, 2));
if (!APPLY) {
  console.log("\n--apply を付けていないため、書き込みはしていません。");
  process.exit(0);
}

// --- 4. 書き込み（開発用 DB のみ） ---
const { data: created, error: userError } = await db.auth.admin.createUser({
  email: env.SEED_USER_EMAIL,
  password: env.SEED_USER_PASSWORD,
  email_confirm: true,
});
if (userError) throw userError;
const userId = created.user.id;

const consent = await recordResearchConsent(db, userId);
await upsertListenBrainzUsername(db, userId, SEED_LB_USER);

// セッションは過去の時刻で作るため、アプリの createRecordingSession（started_at = now()）ではなく直接挿入する。
const { data: session, error: sessionError } = await db.from("recording_sessions").insert({
  user_id: userId,
  started_at: iso(T0),
  status: "recording",
  consent_event_id: consent.id,
  client_started_at: iso(T0 + 300),
  device_info: { seed: true },
}).select().single();
if (sessionError) throw sessionError;

await switchTransportMode(db, { sessionId: session.id, mode: "walk", at: iso(T0 + 300), clientEventId: randomUUID() });
await setMoodResponse(db, session.id, { timing: "start", listeningEventId: null, mood: "happy", note: null, answeredAt: iso(T0 + 10 * SEC) });
await switchTransportMode(db, { sessionId: session.id, mode: "train", at: iso(TRAIN_AT), clientEventId: randomUUID() });
for (let i = 0; i < samples.length; i += 50) await createLocationSamples(db, session.id, samples.slice(i, i + 50));

const { error: endError } = await db.from("recording_sessions")
  .update({ status: "completed", ended_at: iso(T_END), client_ended_at: iso(T_END - 200) })
  .eq("id", session.id);
if (endError) throw endError;
await closeOpenTransportSegment(db, session.id, iso(T_END - 200));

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

await setMoodResponse(db, session.id, { timing: "end", listeningEventId: null, mood: "soso", note: null, answeredAt: iso(T_END + 1 * MIN) });
const events = await listConfirmedListeningEventsWithTrack(db, session.id);
const firstJoinable = events.find((e) => e.startTimeMethod !== "unknown_start");
if (firstJoinable) {
  await setMoodResponse(db, session.id, {
    timing: "retrospective", listeningEventId: firstJoinable.id, mood: "other", note: "シード用のメモ", answeredAt: iso(T_END + 2 * MIN),
  });
}

const stored = await listLocationSamplesBySession(db, session.id);
const first = stored[0];
await saveWeatherObservation(db, null, {
  sessionId: session.id,
  timing: "start",
  sample: first ? {
    id: first.id,
    sampledAt: first.geolocationRecordedAt ?? first.recordedAt,
    latRounded: roundCoordinate(first.latitude),
    lonRounded: roundCoordinate(first.longitude),
  } : null,
  outcome: { status: "ok", reading: {
    dt: iso(T0 + 1 * MIN), weatherId: 800, weatherMain: "Clear", weatherDescription: "快晴（シード）",
    tempC: 9.5, humidityPct: 45, windSpeedMps: 2.1, cloudsPct: 0, rain1hMm: null,
  } },
});
await saveWeatherObservation(db, null, { sessionId: session.id, timing: "end", sample: null, outcome: { status: "failed", errorCode: "timeout" } });

// Journey（アプリの POST /api/journeys と同じ項目）と結合（アプリの runJourneyJoin と同じ処理）
const { data: journey, error: journeyError } = await db.from("journeys").insert({
  session_id: session.id,
  user_id: userId,
  started_at: session.started_at,
  algorithm_version: DEFAULT_JOURNEY_ALGORITHM_VERSION,
}).select().single();
if (journeyError) throw journeyError;
const drafts = buildJoinResultDrafts(events, stored);
const joinRun = await createJoinRunWithResults(db, {
  journeyId: journey.id,
  algorithmVersion: DEFAULT_JOIN_ALGORITHM_VERSION,
  algorithmConfig: DEFAULT_JOIN_ALGORITHM_CONFIG,
}, drafts);

console.log(JSON.stringify({
  written: true,
  locationSamples: stored.length,
  listeningEvents: events.length,
  joinRun: joinRun.algorithmVersion,
  joinResults: drafts.length,
  matchStatus: Object.fromEntries(["matched", "partial", "unmatched"].map((s) => [s, drafts.filter((d) => d.matchStatus === s).length])),
}, null, 2));
