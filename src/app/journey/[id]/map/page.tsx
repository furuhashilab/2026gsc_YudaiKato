import { redirect } from "next/navigation";

import { requireJourneyReadyUser } from "@/lib/route-guards";
import { UI_FLAGS } from "@/lib/ui-flags.ts";

import { JourneyMapView } from "./journey-map-view.tsx";

export default async function JourneyMapPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireJourneyReadyUser();
  const { id } = await params;

  // Detail（A3）を使うときは、ガードを通したあとで /journey/[id] へ転送する。false なら今の地図ページのまま。
  if (UI_FLAGS.detailScreen) {
    redirect(`/journey/${id}`);
  }

  return (
    <main className="journey-map">
      <h1>Journey地図</h1>
      <JourneyMapView journeyId={id} />
    </main>
  );
}
