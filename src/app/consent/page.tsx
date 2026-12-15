import { redirect } from "next/navigation";

import { ConsentScreen } from "@/components/onboarding/ConsentScreen.tsx";
import { CURRENT_RESEARCH_CONSENT_VERSION, getResearchConsentStatus } from "@/lib/research-consents";
import { requireAuthenticatedUser } from "@/lib/route-guards";
import { createSupabaseServiceRoleClient } from "@/lib/supabase/server-client.ts";
import { UI_FLAGS } from "@/lib/ui-flags.ts";

import { ConsentForm } from "./consent-form.tsx";
import { changesSince, CurrentConsentText } from "./consent-texts.tsx";

export default async function ConsentPage() {
  const user = await requireAuthenticatedUser();

  const db = createSupabaseServiceRoleClient();
  const consentStatus = await getResearchConsentStatus(db, user.id);
  // 刷新後（A5）：同意済みなら / へ（ガードが音楽連携の有無で /settings/music か Home へ進める）。
  if (consentStatus.consented && UI_FLAGS.onboarding) {
    redirect("/");
  }
  if (consentStatus.consented) {
    redirect("/journey/record");
  }

  const hasOutdatedConsent =
    consentStatus.latestEvent?.eventType === "granted"
    && consentStatus.latestEvent.version !== CURRENT_RESEARCH_CONSENT_VERSION;
  const outdatedNotice = hasOutdatedConsent
    ? `以前のバージョン（${consentStatus.latestEvent?.version}）の同意文にご同意いただいていますが、同意文を${CURRENT_RESEARCH_CONSENT_VERSION}に更新しました（${changesSince(consentStatus.latestEvent?.version).join("。")}）。引き続きご利用いただくには、内容をご確認のうえ再度同意してください。`
    : null;

  // 刷新後（A5）：見た目だけを変える。同意文（CurrentConsentText）と同意の処理（ConsentForm）は同じものを使い、
  // 同意のあとの移動先だけを / にする。
  if (UI_FLAGS.onboarding) {
    return (
      <ConsentScreen outdatedNotice={outdatedNotice}>
        <CurrentConsentText />
        <ConsentForm redirectTo="/" />
      </ConsentScreen>
    );
  }

  return (
    <main className="consent-page">
      <h1>研究参加への同意</h1>
      <p className="notice">
        Music Walk Mapのパイロット調査にご協力いただく前に、以下の内容をご確認のうえ同意してください。
      </p>

      {hasOutdatedConsent && (
        <p className="notice" role="status">
          以前のバージョン（{consentStatus.latestEvent?.version}）の同意文にご同意いただいていますが、同意文を{CURRENT_RESEARCH_CONSENT_VERSION}に更新しました（{changesSince(consentStatus.latestEvent?.version).join("。")}）。引き続きご利用いただくには、内容をご確認のうえ再度同意してください。
        </p>
      )}

      <CurrentConsentText />

      <ConsentForm />
    </main>
  );
}
