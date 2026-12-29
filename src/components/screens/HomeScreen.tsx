import Link from "next/link";
import { ChevronRight, Play, Settings } from "lucide-react";

import { ResumeSessionButton } from "@/app/journey/resume-session-button.tsx";
import {
  formatJourneyDateTime,
  formatJourneyDistance,
  formatJourneyDuration,
  formatTrackCount,
  journeyDetailHref,
  journeySavedHref,
} from "@/components/journey-list/format.ts";
import { RouteThumbnail } from "@/components/journey-list/RouteThumbnail.tsx";
import listStyles from "@/components/journey-list/journey-list.module.css";
import { AppShell } from "@/components/shell/AppShell.tsx";
import { EmptyState } from "@/components/ui/EmptyState.tsx";
import { ErrorState } from "@/components/ui/ErrorState.tsx";
import { PrimaryButton } from "@/components/ui/PrimaryButton.tsx";
import type { JourneyOverview, RouteSummary } from "@/lib/journey-overview";

import styles from "./screens.module.css";

/** Home に出すデータ。A2 を止めているとき（UI_FLAGS.homeLibrary が false）は渡さない。 */
export type HomeData =
  | { kind: "loaded"; latest: { journey: JourneyOverview; route: RouteSummary } | null; recordingSessionId: string | null }
  | { kind: "error" };

function todayLabel(): string {
  return new Date().toLocaleDateString("ja-JP", { timeZone: "Asia/Tokyo", month: "long", day: "numeric", weekday: "short" });
}

function LatestJourney({ journey, route }: { journey: JourneyOverview; route: RouteSummary }) {
  const duration = formatJourneyDuration(journey.startedAt, journey.endedAt);
  const distance = formatJourneyDistance(route);
  return (
    <article className={listStyles.latest}>
      <Link href={journeyDetailHref(journey.id)} className={listStyles.latestLink}>
        <RouteThumbnail thumbnail={route.thumbnail} size="large" />
        <div>
          <h3 className={listStyles.latestTitle}>{journey.name}</h3>
          <p className={listStyles.itemMeta}>{formatJourneyDateTime(journey.startedAt)}</p>
          <dl className={listStyles.stats}>
            {duration && <div><dt>時間</dt><dd>{duration}</dd></div>}
            {distance && <div><dt>距離</dt><dd>{distance}</dd></div>}
            <div><dt>取得した曲</dt><dd>{formatTrackCount(journey)}</dd></div>
          </dl>
        </div>
      </Link>
      {!journey.joined && (
        <div>
          <Link href={journeySavedHref(journey.id)} className={listStyles.textLink}>保存の処理を仕上げる</Link>
        </div>
      )}
    </article>
  );
}

/**
 * Home（ログイン後の /。仕様書 §5.1）。直近の Journey 1 件と、記録開始のボタン。
 * 記録開始のボタンは、スマホではタブバーの上、PC ではサイドバーの下部に置く（§4.1）。
 * 記録中（status = recording）のセッションがあれば、新しい記録を促さず「終了していない記録があります」を出す（§4.3）。
 */
export function HomeScreen({ data }: { data?: HomeData }) {
  const recordingSessionId = data?.kind === "loaded" ? data.recordingSessionId : null;
  const action = recordingSessionId
    ? undefined
    : <PrimaryButton href="/journey/record" icon={<Play size={20} />} fullWidth>Journeyをはじめる</PrimaryButton>;

  return (
    <AppShell action={action}>
      <main className={styles.page}>
        <header className={`${styles.header} ${styles.hideOnWide}`}>
          <p className={styles.logo}>Music Walk Map</p>
          <Link href="/settings" className={styles.iconLink} aria-label="Settings">
            <Settings size={22} aria-hidden="true" />
          </Link>
        </header>
        {data && <p className={listStyles.itemMeta}>{todayLabel()}</p>}
        <h1 className={styles.title}>Home</h1>
        {data && <p className={styles.lead}>日常の移動に、サウンドトラックを。</p>}

        {!data && (
          <EmptyState
            title="これまでの Journey"
            description={<>記録した Journey は <Link href="/journey">Library</Link> で見られます。</>}
          />
        )}

        {data?.kind === "error" && (
          <ErrorState
            title="Journey を読み込めませんでした"
            description={<>時間をおいて開き直してください。<Link href="/journey">Library</Link> からも見られます。</>}
          />
        )}

        {recordingSessionId && (
          <section className={listStyles.notice} aria-labelledby="unfinished-recording">
            <h2 id="unfinished-recording" className={listStyles.noticeTitle}>終了していない記録があります</h2>
            <p className={listStyles.noticeText}>
              前回の記録が終了していません。記録を再開することはできません。
              終了して保存すると、曲の取り込みと結合を行い、新しい Journey をはじめられます。
              別のタブや端末でまだ記録している場合は、そちらで記録を終了してください。
            </p>
            <div><ResumeSessionButton sessionId={recordingSessionId} className={listStyles.secondaryButton} /></div>
          </section>
        )}

        {data?.kind === "loaded" && (
          data.latest ? (
            <section aria-labelledby="latest-journey">
              <div className={listStyles.sectionHeader}>
                <h2 id="latest-journey" className={listStyles.sectionTitle}>直近の Journey</h2>
                <Link href="/journey" className={listStyles.textLink}>
                  すべて見る<ChevronRight size={18} aria-hidden="true" />
                </Link>
              </div>
              <LatestJourney journey={data.latest.journey} route={data.latest.route} />
            </section>
          ) : (
            <EmptyState
              title="まだ Journey がありません"
              description={recordingSessionId
                ? "上の記録を終了して保存すると、ここに表示されます。"
                : "「Journeyをはじめる」から、最初の移動を記録しましょう。移動の経路と、その間に聴いた曲がここに表示されます。"}
            />
          )
        )}
      </main>
    </AppShell>
  );
}
