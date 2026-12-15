import { notFound } from "next/navigation";

import { JourneyDetailView } from "@/components/journey/JourneyDetailView.tsx";
import { requireJourneyReadyUser } from "@/lib/route-guards";
import { UI_FLAGS } from "@/lib/ui-flags.ts";

/**
 * Journey Detail（仕様書 §5.7 の最小版、A3）。Library の中の画面なのでタブを出す（(detail) グループ。layout.tsx を参照）。
 * ガードは /journey/[id]/map・/result と同じ段階（requireJourneyReadyUser）。本人の Journey でなければ、
 * 各 API が 404 を返し、画面はエラー表示になる（存在は明かさない）。
 */
export default async function JourneyDetailPage({ params }: { params: Promise<{ id: string }> }) {
  // Detail を止めたときは、刷新前と同じく /journey/[id] は存在しない。
  if (!UI_FLAGS.detailScreen) notFound();

  await requireJourneyReadyUser();
  const { id } = await params;
  return <JourneyDetailView journeyId={id} />;
}
