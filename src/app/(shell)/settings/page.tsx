import { notFound } from "next/navigation";

import { SettingsScreen } from "@/components/screens/SettingsScreen.tsx";
import { getListenBrainzAccount } from "@/lib/music-accounts";
import { getResearchConsentStatus } from "@/lib/research-consents";
import { requireConsentedUser } from "@/lib/route-guards";
import { createSupabaseServiceRoleClient } from "@/lib/supabase/server-client.ts";
import { UI_FLAGS } from "@/lib/ui-flags.ts";

/**
 * Settings（仕様書 §5.8。A1 の枠）。ガードは /settings/music と同じ段階（ログイン・同意まで）。
 * 撤回 UI とテーマ切替は【収集後】。
 */
export default async function SettingsPage() {
  // 新しい画面を止めたときは、刷新前と同じく /settings は存在しない。
  if (!UI_FLAGS.shell) notFound();

  const user = await requireConsentedUser();

  const db = createSupabaseServiceRoleClient();
  const [consentStatus, listenbrainz] = await Promise.all([
    getResearchConsentStatus(db, user.id),
    getListenBrainzAccount(db, user.id),
  ]);

  return (
    <SettingsScreen
      consent={consentStatus.latestEvent
        ? { version: consentStatus.latestEvent.version, grantedAt: consentStatus.latestEvent.createdAt }
        : null}
      listenBrainzUsername={listenbrainz?.listenbrainzUsername ?? null}
    />
  );
}
