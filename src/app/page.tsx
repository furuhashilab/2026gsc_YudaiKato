import { HomeScreen } from "@/components/screens/HomeScreen.tsx";
import type { HomeData } from "@/components/screens/HomeScreen.tsx";
import { LegacyTechPage } from "@/components/screens/LegacyTechPage.tsx";
import { WelcomeScreen } from "@/components/screens/WelcomeScreen.tsx";
import { errorForLog } from "@/lib/error-log";
import { loadJourneyOverviews, loadRouteSummary } from "@/lib/journey-overview";
import { requireJourneyReadyUser } from "@/lib/route-guards";
import { createSupabaseServiceRoleClient, getAuthenticatedUser } from "@/lib/supabase/server-client.ts";
import { UI_FLAGS } from "@/lib/ui-flags.ts";

/**
 * / ：ログイン前は Welcome、ログイン後は Home（仕様書 §4.2）。刷新前の技術検証ページは /dev へ移した。
 *
 * ログイン後は Journey の画面と同じガード（requireJourneyReadyUser）を通す。
 * 未同意なら /consent、音楽連携が未登録なら /settings/music へ進み、オンボーディングの順（§6）と一致する。
 * UI_FLAGS.shell が false なら、刷新前の技術検証ページ（ガードなし）をそのまま出す。
 * UI_FLAGS.homeLibrary が true なら、直近の Journey 1 件と、その経路の図・距離を読む（A2。読み取りだけ）。
 */
export default async function RootPage() {
  if (!UI_FLAGS.shell) return <LegacyTechPage />;

  const user = await getAuthenticatedUser();
  if (!user) return <WelcomeScreen />;

  const readyUser = await requireJourneyReadyUser();
  if (!UI_FLAGS.homeLibrary) return <HomeScreen />;
  return <HomeScreen data={await loadHomeData(readyUser.id)} />;
}

async function loadHomeData(userId: string): Promise<HomeData> {
  try {
    const db = createSupabaseServiceRoleClient();
    const overviews = await loadJourneyOverviews(db, userId, { limit: 1 });
    const journey = overviews.journeys[0];
    // 直近 1 件の経路の図と距離（6 列だけ・残りのページは並行に読む。route-summary.ts）。
    const latest = journey ? { journey, route: await loadRouteSummary(db, journey.sessionId) } : null;
    return { kind: "loaded", latest, recordingSessionId: overviews.recordingSessionIds[0] ?? null };
  } catch (cause) {
    console.error("Failed to load home", errorForLog(cause));
    return { kind: "error" };
  }
}
