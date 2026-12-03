/**
 * 許可されている同意バージョン。DBのconsent_events.versionにはCHECK(非空)しか
 * 課していない（将来のバージョン追加にMigrationを要さないため）ので、挿入前の
 * 検証はアプリ側のこの許可リストで行う。
 */
export const ALLOWED_CONSENT_VERSIONS = ["v1", "v2", "v3"] as const;
export type ConsentVersion = (typeof ALLOWED_CONSENT_VERSIONS)[number];

export function isAllowedConsentVersion(value: string): value is ConsentVersion {
  return (ALLOWED_CONSENT_VERSIONS as readonly string[]).includes(value);
}

export function assertAllowedConsentVersion(value: string): asserts value is ConsentVersion {
  if (!isAllowedConsentVersion(value)) {
    throw new Error(`許可されていない同意バージョンです: ${value}`);
  }
}

const DEFAULT_RESEARCH_CONSENT_VERSION: ConsentVersion = "v1";

/**
 * 本番で要求する同意バージョン。P0では気分・天気・移動手段の収集自体は未実装のため、
 * RESEARCH_CONSENT_VERSION未設定時は既定でv1のまま据え置く（P0マージ時点の挙動を変えない）。
 * P1/P2でこれらの機能をリリースするタイミングで、環境変数をv2に切り替える。
 */
function resolveCurrentConsentVersion(): ConsentVersion {
  const raw = process.env.RESEARCH_CONSENT_VERSION?.trim();
  if (!raw) return DEFAULT_RESEARCH_CONSENT_VERSION;
  assertAllowedConsentVersion(raw);
  return raw;
}

export const CURRENT_RESEARCH_CONSENT_VERSION: ConsentVersion = resolveCurrentConsentVersion();

/**
 * 同意バージョンの新旧比較。後の版は前の版の説明内容をすべて含む前提
 * （v2 = v1 + 気分・移動手段・天気、v3 = v2 + 音楽履歴の取得元をListenBrainzに変更）。
 */
export function isConsentVersionAtLeast(version: ConsentVersion, minimum: ConsentVersion): boolean {
  return ALLOWED_CONSENT_VERSIONS.indexOf(version) >= ALLOWED_CONSENT_VERSIONS.indexOf(minimum);
}

/** 気分・移動手段（P1）・天気（P2）の収集を説明している最初の同意バージョン。 */
export const EXTENDED_COLLECTION_CONSENT_VERSION: ConsentVersion = "v2";

/**
 * 気分・移動手段などの追加データ収集を有効にするか（v2以降）。
 * セッション単位の判定（そのセッションがv2以降の同意で記録されたか）は別途行う。
 */
export function isExtendedDataCollectionEnabled(
  currentVersion: ConsentVersion = CURRENT_RESEARCH_CONSENT_VERSION,
): boolean {
  return isConsentVersionAtLeast(currentVersion, EXTENDED_COLLECTION_CONSENT_VERSION);
}

/**
 * 音楽履歴の取得元をListenBrainz（公開API・再生履歴は公開される）と説明している最初の同意バージョン。
 * これより前の同意で記録したセッションには、ListenBrainzから再生履歴を取り込まない。
 */
export const LISTENBRAINZ_CONSENT_VERSION: ConsentVersion = "v3";

/** 現行の同意バージョンで、音楽履歴の取得元がListenBrainzか（v3以降）。 */
export function isListenBrainzSourceEnabled(
  currentVersion: ConsentVersion = CURRENT_RESEARCH_CONSENT_VERSION,
): boolean {
  return isConsentVersionAtLeast(currentVersion, LISTENBRAINZ_CONSENT_VERSION);
}

export type ConsentEventType = "granted" | "withdrawn";

/** consent_events の1行。追記専用履歴なので更新・削除は行わない。 */
export type ConsentEvent = {
  id: string;
  userId: string;
  eventType: ConsentEventType;
  version: ConsentVersion;
  createdAt: string;
};

/** ユーザーの「現在の同意状態」。最新1件のconsent_eventsから導出する派生値であり、DBの列ではない。 */
export type ResearchConsentStatus = {
  /** 現行バージョン(CURRENT_RESEARCH_CONSENT_VERSION)への有効なgranted同意があるか。 */
  consented: boolean;
  /** 過去に同意歴はあるが、現行バージョンではない、または撤回済みのため再同意が必要か。 */
  needsReconsent: boolean;
  /** 直近のイベント。一度も同意したことがなければnull。 */
  latestEvent: ConsentEvent | null;
};
