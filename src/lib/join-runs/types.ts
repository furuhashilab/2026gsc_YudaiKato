export type JoinAlgorithmConfig = {
  maxGapMs: number;
  representativeMethod: string;
  intervalRule: string;
};

/**
 * v0.1 -> v0.2: 位置サンプルの結合時刻を geolocation_recorded_at（端末測位時刻）優先、
 * NULLの場合のみ recorded_at（ブラウザが位置を受け取った時刻、端末時計）にフォールバックするよう変更。
 * 既存Journeyの再結合は新しいjoin_runとして追加され、旧runは削除されない。
 */
export const DEFAULT_JOIN_ALGORITHM_VERSION = "v0.2";

/**
 * joinScrobblesWithLocations()への実引数(DEFAULT_TIMELINE_JOIN_CONFIG)とは別物。
 * アルゴリズムの挙動を研究記録として要約した、保存専用のメタデータ。
 */
export const DEFAULT_JOIN_ALGORITHM_CONFIG: JoinAlgorithmConfig = {
  maxGapMs: 30_000,
  representativeMethod: "nearest_midpoint",
  intervalRule: "half-open",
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
