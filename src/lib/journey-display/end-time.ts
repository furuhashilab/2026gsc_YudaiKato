/**
 * Journey の終了時刻（表示用）。
 *
 * journeys.ended_at はどこからも書き込まれない（Journey は記録の開始時に開始時刻だけで作られ、終了の操作は
 * recording_sessions だけを更新する）。そのため表示には、終了の操作で入る recording_sessions.ended_at を使う。
 * これはサーバーの時刻で、journeys.started_at（セッションの開始時刻＝サーバーの時刻）と同じ基準なので、
 * 所要時間（終了 − 開始）も同じ基準で計算できる。
 *
 * - 対応するセッションが無い・終了していないときは null（表示は「—」、所要時間は出さない）。
 * - journeys.ended_at の値は見ない（書き込む修正はしない方針。分析でも recording_sessions から取る）。
 */
export type SessionEnd = { id: string; endedAt: string | null };
export type JourneySessionRef = { sessionId: string };

export function journeyEndedAt(journey: JourneySessionRef, session: SessionEnd | null | undefined): string | null {
  if (!session || session.id !== journey.sessionId) return null;
  return session.endedAt;
}

/** 複数のセッションから、Journey ごとの終了時刻を引く関数を作る（一覧用）。 */
export function journeyEndedAtFromSessions(sessions: readonly SessionEnd[]): (journey: JourneySessionRef) => string | null {
  const byId = new Map(sessions.map((session) => [session.id, session]));
  return (journey) => journeyEndedAt(journey, byId.get(journey.sessionId));
}
