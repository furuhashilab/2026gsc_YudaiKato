import { formatDistanceKm } from "@/lib/journey-display";
import type { JourneyOverview } from "@/lib/journey-overview";
import { UI_FLAGS } from "@/lib/ui-flags.ts";

/** Home・Library の表示用の書式。サーバーで描くため、タイムゾーンは日本時間に固定する。 */

export function formatJourneyDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "日時不明";
  return date.toLocaleString("ja-JP", {
    timeZone: "Asia/Tokyo",
    month: "long",
    day: "numeric",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function formatJourneyDuration(startedAt: string, endedAt: string | null): string | null {
  if (!endedAt) return null;
  const milliseconds = Date.parse(endedAt) - Date.parse(startedAt);
  if (Number.isNaN(milliseconds) || milliseconds < 0) return null;
  const totalMinutes = Math.floor(milliseconds / 60_000);
  const hours = Math.floor(totalMinutes / 60);
  return hours > 0 ? `${hours}時間${totalMinutes % 60}分` : `${totalMinutes}分`;
}

/** 曲数。未結合なら 0 曲と誤って見せないよう「未結合」と出す（仕様書 §5.1）。 */
export function formatTrackCount(journey: Pick<JourneyOverview, "joined" | "trackCount">): string {
  return journey.joined ? `${journey.trackCount}曲` : "未結合";
}

export function formatJourneyDistance(journey: Pick<JourneyOverview, "distanceM" | "thumbnail">): string | null {
  // 位置サンプルが無い Journey は距離を出さない（0 km と誤って見せない）。
  return journey.thumbnail.kind === "empty" ? null : formatDistanceKm(journey.distanceM);
}

/** Journey の詳細へのリンク。Detail を止めているときは刷新前の地図ページ。 */
export function journeyDetailHref(journeyId: string): string {
  return UI_FLAGS.detailScreen ? `/journey/${journeyId}` : `/journey/${journeyId}/map`;
}

/** 保存後の処理を仕上げる Saved（結果画面）へのリンク。 */
export function journeySavedHref(journeyId: string): string {
  return `/journey/${journeyId}/result`;
}
