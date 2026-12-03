import type { ListenBrainzListen, ListenBrainzListensResponse } from "./types.ts";

const API_ROOT = "https://api.listenbrainz.org";
/** 1回の取得件数の上限（ListenBrainzのMAX_ITEMS_PER_GET）。 */
export const LISTENS_PAGE_SIZE = 1_000;
/** 1セッション分の取得で辿るページ数の上限（暴走防止）。 */
const MAX_PAGES = 20;
const REQUEST_TIMEOUT_MS = 10_000;
const MAX_RETRIES = 2;
const MAX_RETRY_WAIT_MS = 10_000;
/** 個人を特定する情報は入れない。 */
const USER_AGENT = "MusicWalkMap/0.3 (research prototype)";

export type ListenBrainzErrorCode = "user_not_found" | "rate_limited" | "http_error" | "network_error" | "invalid_response";

/**
 * ListenBrainzの取得エラー。メッセージ・プロパティにユーザー名やURLを含めない
 * （サーバーログに参加者の識別子を残さないため）。
 */
export class ListenBrainzError extends Error {
  readonly code: ListenBrainzErrorCode;
  readonly status: number | null;

  constructor(code: ListenBrainzErrorCode, status: number | null) {
    super(`ListenBrainz request failed: ${code}${status === null ? "" : ` (HTTP ${status})`}`);
    this.name = "ListenBrainzError";
    this.code = code;
    this.status = status;
  }
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;
type Sleep = (ms: number) => Promise<void>;

export type ListenBrainzClientOptions = {
  fetchImpl?: FetchLike;
  sleep?: Sleep;
};

const defaultSleep: Sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function retryWaitMs(response: Response, attempt: number): number {
  const header = response.headers.get("X-RateLimit-Reset-In") ?? response.headers.get("Retry-After");
  const seconds = header === null ? Number.NaN : Number(header);
  const waitMs = Number.isFinite(seconds) && seconds >= 0 ? seconds * 1_000 : 1_000 * 2 ** attempt;
  return Math.min(waitMs, MAX_RETRY_WAIT_MS);
}

async function getJson(url: string, options: Required<ListenBrainzClientOptions>): Promise<unknown> {
  for (let attempt = 0; ; attempt += 1) {
    let response: Response;
    try {
      response = await options.fetchImpl(url, {
        headers: { Accept: "application/json", "User-Agent": USER_AGENT },
        cache: "no-store",
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch {
      if (attempt < MAX_RETRIES) {
        await options.sleep(1_000 * 2 ** attempt);
        continue;
      }
      throw new ListenBrainzError("network_error", null);
    }

    if (response.ok) {
      try {
        return await response.json();
      } catch {
        throw new ListenBrainzError("invalid_response", response.status);
      }
    }
    if (response.status === 404) throw new ListenBrainzError("user_not_found", 404);
    const retryable = response.status === 429 || response.status >= 500;
    if (retryable && attempt < MAX_RETRIES) {
      await options.sleep(retryWaitMs(response, attempt));
      continue;
    }
    throw new ListenBrainzError(response.status === 429 ? "rate_limited" : "http_error", response.status);
  }
}

function listensUrl(username: string, maxTsExclusive: number, count: number): string {
  const params = new URLSearchParams({ max_ts: String(maxTsExclusive), count: String(count) });
  return `${API_ROOT}/1/user/${encodeURIComponent(username)}/listens?${params.toString()}`;
}

function readListens(body: unknown): ListenBrainzListen[] {
  const listens = (body as ListenBrainzListensResponse | null)?.payload?.listens;
  if (!Array.isArray(listens)) throw new ListenBrainzError("invalid_response", 200);
  return listens;
}

function listenIdentity(listen: ListenBrainzListen): string {
  return [
    listen.listened_at,
    listen.recording_msid ?? "",
    listen.track_metadata?.artist_name ?? "",
    listen.track_metadata?.track_name ?? "",
  ].join("\u0000");
}

/**
 * listened_atが (minTsExclusive, maxTsExclusive) の範囲の再生を取得する（公開API・トークン不要）。
 *
 * ListenBrainzは min_ts と max_ts を同時に指定できず、結果は新しい順に返る。そのため
 * max_ts を上限にして新しい方から過去へ辿り、範囲より古い再生が出たところで止める
 * （下限はこちらで判定する）。max_tsは境界を含まないので、次のページの max_ts は
 * 「前のページで一番古い listened_at + 1」とし、同じ秒の再生の取りこぼしを防ぐ。
 * その結果重複して返る分は除く。
 */
export async function fetchListensInRange(
  input: { username: string; minTsExclusive: number; maxTsExclusive: number },
  options: ListenBrainzClientOptions = {},
): Promise<ListenBrainzListen[]> {
  const resolved = { fetchImpl: options.fetchImpl ?? fetch, sleep: options.sleep ?? defaultSleep };
  const collected = new Map<string, ListenBrainzListen>();
  let cursor = input.maxTsExclusive;

  for (let page = 0; page < MAX_PAGES; page += 1) {
    const listens = readListens(await getJson(listensUrl(input.username, cursor, LISTENS_PAGE_SIZE), resolved));
    let oldest = Number.POSITIVE_INFINITY;
    for (const listen of listens) {
      const listenedAt = listen.listened_at;
      if (typeof listenedAt !== "number") continue;
      oldest = Math.min(oldest, listenedAt);
      if (listenedAt > input.minTsExclusive && listenedAt < input.maxTsExclusive) {
        collected.set(listenIdentity(listen), listen);
      }
    }

    if (listens.length < LISTENS_PAGE_SIZE || !Number.isFinite(oldest) || oldest <= input.minTsExclusive) break;
    // 同じ秒の再生がページをまたいでも取りこぼさないよう+1する。進まない場合だけそのまま進める。
    const next = oldest + 1 < cursor ? oldest + 1 : oldest;
    if (next >= cursor) break;
    cursor = next;
  }

  return [...collected.values()];
}

/** ユーザー名が存在するか（登録時の確認用）。存在しなければfalse。 */
export async function listenBrainzUserExists(
  username: string,
  options: ListenBrainzClientOptions = {},
): Promise<boolean> {
  const resolved = { fetchImpl: options.fetchImpl ?? fetch, sleep: options.sleep ?? defaultSleep };
  const params = new URLSearchParams({ count: "1" });
  try {
    await getJson(`${API_ROOT}/1/user/${encodeURIComponent(username)}/listens?${params.toString()}`, resolved);
    return true;
  } catch (cause) {
    if (cause instanceof ListenBrainzError && cause.code === "user_not_found") return false;
    throw cause;
  }
}
