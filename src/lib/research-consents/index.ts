export {
  getLatestConsentEvent,
  getResearchConsentStatus,
  recordResearchConsent,
  withdrawResearchConsent,
} from "./research-consents.ts";
export type {
  ConsentEvent,
  ConsentEventType,
  ConsentVersion,
  ResearchConsentStatus,
} from "./types.ts";
export {
  ALLOWED_CONSENT_VERSIONS,
  assertAllowedConsentVersion,
  CURRENT_RESEARCH_CONSENT_VERSION,
  isAllowedConsentVersion,
} from "./types.ts";
