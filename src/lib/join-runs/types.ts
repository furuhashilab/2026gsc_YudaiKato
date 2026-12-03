export type JoinAlgorithmConfig = {
  maxGapMs: number;
  representativeMethod: string;
  intervalRule: string;
  /** v0.3で追加。v0.2以前のrunには無い。 */
  endRule?: string;
};

/**
 * v0.1 -> v0.2: 位置サンプルの結合時刻を geolocation_recorded_at（端末測位時刻）優先、
 * NULLの場合のみ recorded_at（ブラウザが位置を受け取った時刻、端末時計）にフォールバックするよう変更。
 * 既存Journeyの再結合は新しいjoin_runとして追加され、旧runは削除されない。
 *
 * v0.2 -> v0.3: 取得元の再生終了時刻（ListenBrainz）がある曲は、区間を
 * [開始, min(終了, 次の曲の開始)) とする。終了時刻がない曲（Last.fm）はv0.2の規則のまま。
 * 開始時刻が不明な曲（unknown_start）は結合の対象から外し、warning付きのunmatchedとして残す。
 */
export const DEFAULT_JOIN_ALGORITHM_VERSION = "v0.3";

/**
 * joinScrobblesWithLocations()への実引数(DEFAULT_TIMELINE_JOIN_CONFIG)とは別物。
 * アルゴリズムの挙動を研究記録として要約した、保存専用のメタデータ。
 */
export const DEFAULT_JOIN_ALGORITHM_CONFIG: JoinAlgorithmConfig = {
  maxGapMs: 30_000,
  representativeMethod: "nearest_midpoint",
  intervalRule: "half-open",
  endRule: "source_end_then_next_track_else_v0.2",
};

export type JoinRun = {
  id: string;
  journeyId: string;
  algorithmVersion: string;
  algorithmConfig: JoinAlgorithmConfig;
  createdAt: string;
};

export type CreateJoinRunInput = {
  journeyId: string;
  algorithmVersion?: string;
  algorithmConfig?: JoinAlgorithmConfig;
};
