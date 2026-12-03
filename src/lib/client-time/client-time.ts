/**
 * 端末時刻（クライアントが送ってくるISO文字列）を検証して正規化する。
 *
 * 移動手段の区間・気分の回答時刻・セッションの開始/終了タップ時刻は、位置サンプルの
 * geolocation_recorded_at（端末時計）と同じ時間軸で揃えるため、サーバー時刻で置き換えずに
 * 端末時刻をそのまま保存する。ただし壊れた値や極端にずれた値（端末の時計設定ミスなど）が
 * 混入しないよう、サーバー時刻からの許容ずれ幅で上限・下限を設ける。
 */

/** 端末時計とサーバー時計の許容ずれ幅。これを超える値は不正な入力として扱う。 */
export const MAX_CLIENT_CLOCK_SKEW_MS = 24 * 60 * 60 * 1_000;

/**
 * ISO 8601文字列をパースし、正規化したISO文字列を返す。パースできない・
 * serverNowMsからmaxSkewMs以上ずれている場合はnull。
 */
export function parseClientTimestamp(
  value: unknown,
  serverNowMs: number,
  maxSkewMs: number = MAX_CLIENT_CLOCK_SKEW_MS,
): string | null {
  if (typeof value !== "string" || value.trim() === "") return null;
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return null;
  if (Math.abs(ms - serverNowMs) > maxSkewMs) return null;
  return new Date(ms).toISOString();
}
