/**
 * 許可されている同意バージョン。DBのconsent_events.versionにはCHECK(非空)しか
 * 課していない（将来のバージョン追加にMigrationを要さないため）ので、挿入前の
 * 検証はアプリ側のこの許可リストで行う。
 */
export const ALLOWED_CONSENT_VERSIONS = ["v1", "v2"] as const;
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

/** 気分・移動手段（P1）・天気（P2）の収集を説明している最初の同意バージョン。 */
export const EXTENDED_COLLECTION_CONSENT_VERSION: ConsentVersion = "v2";

/**
 * 気分・移動手段などの追加データ収集を有効にするか。P1/P2はv2同意の有効化
 * （RESEARCH_CONSENT_VERSION=v2）と同時にリリースするため、それまではUIもAPIも閉じておく。
 * セッション単位の判定（そのセッションがv2同意で記録されたか）は別途行う。
 */
export function isExtendedDataCollectionEnabled(
  currentVersion: ConsentVersion = CURRENT_RESEARCH_CONSENT_VERSION,
): boolean {
  return currentVersion === EXTENDED_COLLECTION_CONSENT_VERSION;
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
