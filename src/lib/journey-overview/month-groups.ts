/**
 * Library の月ごとのグループ（仕様書 §5.3）。月は日本時間（JST）で判定する（サーバーのタイムゾーンに依存させない）。
 * グループも、グループの中も新しい順。開始時刻を読めない行は最後の「日付不明」に入れる。
 */

const JST_OFFSET_MS = 9 * 60 * 60 * 1_000;

export const UNKNOWN_MONTH_KEY = "unknown";
export const UNKNOWN_MONTH_LABEL = "日付不明";

export type MonthGroup<T> = { key: string; label: string; rows: T[] };

export function jstMonth(startedAt: string): { key: string; label: string } | null {
  const ms = Date.parse(startedAt);
  if (Number.isNaN(ms)) return null;
  const jst = new Date(ms + JST_OFFSET_MS);
  const year = jst.getUTCFullYear();
  const month = jst.getUTCMonth() + 1;
  return { key: `${year}-${String(month).padStart(2, "0")}`, label: `${year}年${month}月` };
}

export function groupByJstMonth<T extends { startedAt: string }>(rows: T[]): MonthGroup<T>[] {
  const sorted = [...rows].sort((a, b) => {
    const left = Date.parse(a.startedAt);
    const right = Date.parse(b.startedAt);
    if (Number.isNaN(left)) return Number.isNaN(right) ? 0 : 1;
    if (Number.isNaN(right)) return -1;
    return right - left;
  });

  const groups: MonthGroup<T>[] = [];
  for (const row of sorted) {
    const month = jstMonth(row.startedAt) ?? { key: UNKNOWN_MONTH_KEY, label: UNKNOWN_MONTH_LABEL };
    const last = groups[groups.length - 1];
    if (last && last.key === month.key) last.rows.push(row);
    else groups.push({ ...month, rows: [row] });
  }
  return groups;
}
