import { isExtendedDataCollectionEnabled } from "@/lib/research-consents";
import { requireJourneyReadyUser } from "@/lib/route-guards";

import { JourneyRecorder } from "./journey-recorder.tsx";

export default async function JourneyRecordPage() {
  await requireJourneyReadyUser();

  return (
    <main className="journey-record">
      <h1>Journey記録</h1>
      <p className="notice">
        記録にはログインと位置情報の利用許可が必要です。スマートフォンではHTTPS（またはlocalhost）で開いてください。
      </p>
      {/* requireJourneyReadyUserにより現行バージョンへの同意は確認済みなので、
          v2が有効なら、この画面から始める記録はv2同意のセッションになる。 */}
      <JourneyRecorder extendedCollection={isExtendedDataCollectionEnabled()} />
    </main>
  );
}
