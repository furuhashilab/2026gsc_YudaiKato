/**
 * サーバーのログ（Vercel のログ）に出すエラーを、コードとメッセージだけにする（プライバシー調査 2026-12-15）。
 *
 * Supabase（PostgREST）のエラーは details・hint に行の値（例：制約違反の「Failing row contains (…)」に座標）を
 * 含むことがあり、console.error(cause) とそのまま出すと、それらとスタックがログに残る。
 * ここでは code と message の文字列だけを取り出し、details・hint・stack・cause などの項目は出さない。
 */
export type LoggableError = { code?: string; message?: string };

export function errorForLog(cause: unknown): LoggableError {
  if (cause && typeof cause === "object") {
    const { code, message } = cause as { code?: unknown; message?: unknown };
    const result: LoggableError = {};
    if (typeof code === "string" || typeof code === "number") result.code = String(code);
    if (typeof message === "string") result.message = message;
    return result;
  }
  if (typeof cause === "string") return { message: cause };
  return { message: `non-error value (${typeof cause})` };
}
