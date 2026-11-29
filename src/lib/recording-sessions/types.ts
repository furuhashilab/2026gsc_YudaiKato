export type RecordingSessionStatus = "recording" | "completed" | "cancelled";

export type RecordingSession = {
  id: string;
  userId: string;
  startedAt: string;
  endedAt: string | null;
  status: RecordingSessionStatus;
  deviceInfo: Record<string, unknown> | null;
  /**
   * このセッション作成時点で有効だった同意イベント(consent_events.id)への不変スナップショット。
   * このMigration以前に作成された既存セッションはNULL。分析対象Journeyの判定
   * (analysis_eligible_journeys)はこれを起点にしており、NULLのセッションは分析対象外になる。
   */
  consentEventId: string | null;
  createdAt: string;
};

export type CreateRecordingSessionInput = {
  userId: string;
  deviceInfo?: Record<string, unknown> | null;
  /** 作成時点の有効な同意イベントID。呼び出し側(APIルート)が同意チェック後に渡す。 */
  consentEventId: string;
};
