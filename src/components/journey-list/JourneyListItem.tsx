import Link from "next/link";

import { ResumeSessionButton } from "@/app/journey/resume-session-button.tsx";
import type { JourneyOverview, UnfinishedSessionOverview } from "@/lib/journey-overview";

import {
  formatJourneyDateTime,
  journeyDetailHref,
  journeySavedHref,
} from "./format.ts";
import { LazyJourneyLink } from "./LazyJourneyLink.tsx";
import { durationMetric, trackMetric } from "./metrics.ts";
import { RouteThumbnail } from "./RouteThumbnail.tsx";
import styles from "./journey-list.module.css";

/**
 * Library の 1 行（仕様書 §5.3）。左にサムネイル、右に名称・日付・時間・距離・取得した曲数。
 * 名称・日付・時間・曲数・状態の印はサーバーで描いてすぐに出す。経路の図と距離は、行が画面に見えたときに
 * 1 件ずつ読み込む（LazyJourneyLink。一覧の読み込みでは位置サンプルを読まない）。
 * 行全体が Detail へのリンク。未結合なら状態バッジと、Saved（結果画面）への導線を行の下に置く
 * （リンクの中にリンクを入れないため、行のリンクの外に置く）。
 */
export function JourneyListItem({ journey }: { journey: JourneyOverview }) {
  return (
    <li className={styles.item}>
      <LazyJourneyLink
        journeyId={journey.id}
        href={journeyDetailHref(journey.id)}
        title={journey.name}
        dateTime={formatJourneyDateTime(journey.startedAt)}
        durationMetric={durationMetric(journey.startedAt, journey.endedAt)}
        // 未結合は行の下のバッジで伝えるので、数字の横の注記は出さない
        trackMetric={{ ...trackMetric(journey), note: undefined }}
      />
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
