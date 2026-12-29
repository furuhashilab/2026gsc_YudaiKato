import type { ReactNode } from "react";

import styles from "./onboarding.module.css";

type Props = {
  /** 以前の版に同意している人への、再同意のお願い（文面は src/app/consent/page.tsx で作る。刷新前と同じ）。 */
  outdatedNotice: string | null;
  /** 同意文（CurrentConsentText）と同意のボタン（ConsentForm）。中身は刷新前と同じものを渡す。 */
  children: ReactNode;
};

/**
 * Research Consent（仕様書 §6、A5）。見た目だけの枠。
 * 同意文の全文を表示し、要約で置き換えない。同意文の文面・同意の処理はここでは持たない。
 */
export function ConsentScreen({ outdatedNotice, children }: Props) {
  return (
    <div className={styles.screen}>
      <header className={styles.header}>
        <p className={styles.logo}>Music Walk Map</p>
      </header>
      <main className={styles.page}>
        <h1 className={styles.title}>研究参加への同意</h1>
        <p className={styles.lead}>
          Music Walk Mapのパイロット調査にご協力いただく前に、以下の内容をご確認のうえ同意してください。
        </p>
        {outdatedNotice && <p className={styles.note} role="status">{outdatedNotice}</p>}
        <div className={`${styles.consentText} ${styles.legacyForm}`}>{children}</div>
      </main>
    </div>
  );
}
