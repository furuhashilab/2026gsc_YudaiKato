import Link from "next/link";
import { ChevronRight } from "lucide-react";

import { ResumeSessionButton } from "@/app/journey/resume-session-button.tsx";
import type { JourneyOverview, UnfinishedSessionOverview } from "@/lib/journey-overview";

import {
  formatJourneyDateTime,
  formatJourneyDistance,
  formatJourneyDuration,
  formatTrackCount,
  journeyDetailHref,
  journeySavedHref,
} from "./format.ts";
import { RouteThumbnail } from "./RouteThumbnail.tsx";
import styles from "./journey-list.module.css";

/**
 * Library の 1 行（仕様書 §5.3）。左にサムネイル、右に名称・日付・時間・距離・取得した曲数。
 * 行全体が Detail へのリンク。未結合なら状態バッジと、Saved（結果画面）への導線を行の下に置く
 * （リンクの中にリンクを入れないため、行のリンクの外に置く）。
 */
export function JourneyListItem({ journey }: { journey: JourneyOverview }) {
  const duration = formatJourneyDuration(journey.startedAt, journey.endedAt);
  const distance = formatJourneyDistance(journey);
  return (
    <li className={styles.item}>
      <Link href={journeyDetailHref(journey.id)} className={styles.itemLink}>
        <RouteThumbnail thumbnail={journey.thumbnail} />
        <span className={styles.itemBody}>
          <span className={styles.itemTitle}>{journey.name}</span>
          <span className={styles.itemMeta}>{formatJourneyDateTime(journey.startedAt)}</span>
          <span className={styles.itemMeta}>
            {[duration, distance, journey.joined ? formatTrackCount(journey) : null].filter(Boolean).join(" · ")}
          </span>
        </span>
        <ChevronRight className={styles.chevron} size={20} aria-hidden="true" />
      </Link>
      {!journey.joined && (
        <div className={styles.itemActions}>
          <span className={styles.badge}>未結合</span>
          <Link href={journeySavedHref(journey.id)} className={styles.textLink}>保存の処理を仕上げる</Link>
        </div>
      )}
    </li>
  );
}

/**
 * journeys に行が無いセッション（仕様書 §5.3・§4.3）。記録の再開はできないため、
 * 「記録を終了して保存する」（確認画面つき。刷新前と同じ処理）だけを置く。
 */
export function UnfinishedSessionListItem({ session }: { session: UnfinishedSessionOverview }) {
  return (
    <li className={styles.item}>
      <div className={styles.itemStatic}>
        <RouteThumbnail thumbnail={{ kind: "empty" }} />
        <span className={styles.itemBody}>
          <span className={styles.itemTitle}>{formatJourneyDateTime(session.startedAt)} の記録</span>
          <span className={styles.itemMeta}>保存されていません</span>
        </span>
      </div>
      <div className={styles.itemActions}>
        <span className={styles.badge}>終了していない記録</span>
        <ResumeSessionButton sessionId={session.sessionId} className={styles.secondaryButton} />
      </div>
    </li>
  );
}
