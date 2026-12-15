import { requireJourneyReadyUser } from "@/lib/route-guards";
import { UI_FLAGS } from "@/lib/ui-flags.ts";

import { JourneyResultView } from "./journey-result-view.tsx";

export default async function JourneyResultPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireJourneyReadyUser();
  const { id } = await params;

  // 刷新後（A3 Saved）：画面全体を JourneyResultView（SavedScreenView）が描く。ガードは同じ。
  if (UI_FLAGS.savedScreen) {
    return <JourneyResultView journeyId={id} />;
  }

  return (
    <main className="journey-result">
      <h1>記録結果</h1>
      <JourneyResultView journeyId={id} />
    </main>
  );
}
