import type { SupabaseClient } from "@supabase/supabase-js";

import type { CreateLocationSampleInput, LocationSample } from "./types.ts";

type LocationSampleRow = {
  id: string;
  client_sample_id: string | null;
  session_id: string;
  recorded_at: string;
  geolocation_recorded_at: string | null;
  position_age_at_receipt_ms: number | null;
  latitude: number;
  longitude: number;
  accuracy_m: number | null;
  speed_mps: number | null;
  heading_deg: number | null;
  altitude_m: number | null;
  visibility_state: LocationSample["visibilityState"];
  interval_from_prev_ms: number | null;
  created_at: string;
};

function mapRow(row: LocationSampleRow): LocationSample {
  return {
    id: row.id,
    sampleId: row.client_sample_id,
    sessionId: row.session_id,
    recordedAt: row.recorded_at,
    geolocationRecordedAt: row.geolocation_recorded_at,
    positionAgeAtReceiptMs: row.position_age_at_receipt_ms,
    latitude: row.latitude,
    longitude: row.longitude,
    accuracyM: row.accuracy_m,
    speedMps: row.speed_mps,
    headingDeg: row.heading_deg,
    altitudeM: row.altitude_m,
    visibilityState: row.visibility_state,
    intervalFromPrevMs: row.interval_from_prev_ms,
    createdAt: row.created_at,
  };
}

/** 1 回に読む件数。Supabase の API は 1 回の応答の行数に上限（Max rows、既定 1000）があるため、ページに分けて読む。 */
export const LOCATION_SAMPLES_PAGE_SIZE = 1000;

/**
 * セッションの位置サンプルを**全件**読む（recorded_at → id の順）。
 *
 * 2026-12-15 修正：以前は 1 回の select で読んでいたため、Supabase の API の行数の上限（既定 1000）で切れ、
 * 1000 件を超える記録（1 秒ごとの測位で約 17 分以上）では、時刻結合・地図・GPS の状況・終了時の天気が
 * 最初の 1000 件だけを使っていた。range でページに分け、空のページが返るまで読む
 * （上限が 1000 より小さく設定されていても全件を読めるよう、ページの件数ではなく「空かどうか」で止める）。
 * 並び順に id を加え、ページの境目で行が抜けたり重複したりしないようにする（念のため id で重複も除く）。
 * 結合・地図は読んだあとで自分で並べ直す（時刻 → id）ため、並び順の変更は結果に影響しない。
 */
export async function listLocationSamplesBySession(
  client: SupabaseClient,
  sessionId: string,
): Promise<LocationSample[]> {
  const rows: LocationSampleRow[] = [];
  const seen = new Set<string>();
  for (let from = 0; ; ) {
    const { data, error } = await client
      .from("location_samples")
      .select()
      .eq("session_id", sessionId)
      .order("recorded_at", { ascending: true })
      .order("id", { ascending: true })
      .range(from, from + LOCATION_SAMPLES_PAGE_SIZE - 1);
    if (error) throw error;
    const page = (data ?? []) as LocationSampleRow[];
    if (page.length === 0) break;
    for (const row of page) {
      if (seen.has(row.id)) continue;
      seen.add(row.id);
      rows.push(row);
    }
    from += page.length;
  }
  return rows.map(mapRow);
}

/** 一覧表示など件数だけ必要な場合向け。行本体を取得しないため大量サンプルでも軽量。 */
export async function countLocationSamplesBySession(
  client: SupabaseClient,
  sessionId: string,
): Promise<number> {
  const { count, error } = await client
    .from("location_samples")
    .select("id", { count: "exact", head: true })
    .eq("session_id", sessionId);
  if (error) throw error;
  return count ?? 0;
}

export async function createLocationSamples(
  client: SupabaseClient,
  sessionId: string,
  inputs: CreateLocationSampleInput[],
): Promise<LocationSample[]> {
  // The RPC supplies the predicate required by the partial unique index.
  // It returns newly inserted rows only; a fully duplicated batch returns [].
  const { data, error } = await client.rpc("insert_location_samples", {
    p_session_id: sessionId,
    p_samples: inputs.map((input) => ({
      client_sample_id: input.sampleId ?? null,
      recorded_at: input.recordedAt,
      geolocation_recorded_at: input.geolocationRecordedAt ?? null,
      position_age_at_receipt_ms: input.positionAgeAtReceiptMs ?? null,
      latitude: input.latitude,
      longitude: input.longitude,
      accuracy_m: input.accuracyM ?? null,
      speed_mps: input.speedMps ?? null,
      heading_deg: input.headingDeg ?? null,
      altitude_m: input.altitudeM ?? null,
      visibility_state: input.visibilityState ?? null,
      interval_from_prev_ms: input.intervalFromPrevMs ?? null,
    })),
  });
  if (error) throw error;
  return (data ?? []).map(mapRow);
}
