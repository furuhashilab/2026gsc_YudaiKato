import { requireJourneyReadyUser } from "@/lib/route-guards";

import { TransportEditor } from "./transport-editor.tsx";

export default async function JourneyTransportPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireJourneyReadyUser();
  const { id } = await params;

  return (
    <main className="journey-transport">
      <h1>移動手段の確認・修正</h1>
      <TransportEditor journeyId={id} />
    </main>
  );
}
