import { LoadingState } from "@/components/ui/LoadingState.tsx";
import { UI_FLAGS } from "@/lib/ui-flags.ts";

import styles from "@/components/recording/RecordingScreenView.module.css";

export default function Loading() {
  if (UI_FLAGS.recordingScreen) {
    return (
      <div className={styles.screen}>
        <main className={styles.body}>
          <LoadingState />
        </main>
      </div>
    );
  }

  return (
    <main className="journey-record">
      <h1>Journey記録</h1>
      <p className="summary">読み込み中…</p>
    </main>
  );
}
