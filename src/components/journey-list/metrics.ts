import type { MetricItem } from "@/components/ui/Metric.tsx";
import type { JourneyOverview, RouteSummary } from "@/lib/journey-overview";

/** 案B：Home・Library の数字の帯（時間・距離・曲数）。表示の書式だけで、値の計算は今までと同じ。 */
export function journeyMetrics(journey: JourneyOverview, route: RouteSummary | null): MetricItem[] {
  return [durationMetric(journey.startedAt, journey.endedAt), distanceMetric(route), trackMetric(journey)];
}

export function durationMetric(startedAt: string, endedAt: string | null): MetricItem {
  return elapsedMetric(endedAt ? Date.parse(endedAt) - Date.parse(startedAt) : NaN);
}

/** 経過時間（ミリ秒）を「32 MIN」、1 時間を超えたら「1:05 H:MM」で。 */
export function elapsedMetric(ms: number): MetricItem {
  if (Number.isNaN(ms) || ms < 0) return { value: "—", unit: "min", name: "時間" };
  const totalMinutes = Math.floor(ms / 60_000);
  const hours = Math.floor(totalMinutes / 60);
  return hours > 0
    ? { value: `${hours}:${String(totalMinutes % 60).padStart(2, "0")}`, unit: "h:mm", name: "時間" }
    : { value: String(totalMinutes), unit: "min", name: "時間（分）" };
}

export function distanceMetric(route: RouteSummary | null): MetricItem {
  // 位置サンプルが無い Journey は距離を出さない（0 km と誤って見せない）。丸め方は formatDistanceKm と同じ。
  if (!route || route.thumbnail.kind === "empty") return { value: "—", unit: "km", name: "距離" };
  const km = Math.round(Math.max(0, route.distanceM) / 100) / 10;
  return { value: km.toFixed(1), unit: "km", name: "距離（キロメートル）", approx: true };
}

/** 距離（メートル）から。丸め方は formatDistanceKm と同じ。 */
export function distanceKmMetric(distanceM: number): MetricItem {
  const km = Math.round(Math.max(0, distanceM) / 100) / 10;
  return { value: km.toFixed(1), unit: "km", name: "距離（キロメートル）", approx: true };
}

export function trackMetric(journey: Pick<JourneyOverview, "joined" | "trackCount">): MetricItem {
  // 未結合なら 0 曲と誤って見せない（仕様書 §5.1）。
  return journey.joined
    ? { value: String(journey.trackCount), unit: "tracks", name: "取得した曲" }
    : { value: "—", unit: "tracks", name: "取得した曲", note: "未結合" };
}
