import { isExtendedDataCollectionEnabled } from "@/lib/research-consents";
import { requireJourneyReadyUser } from "@/lib/route-guards";
import { UI_FLAGS } from "@/lib/ui-flags.ts";

import { JourneyRecorder } from "./journey-recorder.tsx";

export default async function JourneyRecordPage() {
  await requireJourneyReadyUser();

  // 刷新後（A6）：画面全体を JourneyRecorder（RecordingScreenView）が描く。ガードと extendedCollection の渡し方は同じ。
  if (UI_FLAGS.recordingScreen) {
    return <JourneyRecorder extendedCollection={isExtendedDataCollectionEnabled()} />;
  }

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
