import type {
  TimelineEndMethod,
  TimelineJoinStatus,
  TimelineJoinWarning,
} from "@/lib/timeline-join";

/**
 * join_results.end_method。結合アルゴリズムが返す値に加え、開始時刻が不明で結合の対象外にした曲は
 * "unknown"（estimated_ended_atはnull）として保存する（DBのCHECK制約と同じ組み合わせ）。
 */
export type JoinResultEndMethod = TimelineEndMethod | "unknown";

export type JoinResult = {
  id: string;
  sessionId: string;
  joinRunId: string;
  listeningEventId: string;
  representativeLocationId: string | null;
  /** end_method = "unknown" の場合のみnull。 */
  estimatedEndedAt: string | null;
  endMethod: JoinResultEndMethod;
  matchStatus: TimelineJoinStatus;
  locationSampleCount: number;
  warnings: TimelineJoinWarning[];
  createdAt: string;
};

export type CreateJoinResultInput = {
  sessionId: string;
  joinRunId: string;
  listeningEventId: string;
  representativeLocationId?: string | null;
  estimatedEndedAt: string | null;
  endMethod: JoinResultEndMethod;
  matchStatus: TimelineJoinStatus;
  locationSampleCount: number;
  warnings: TimelineJoinWarning[];
};
