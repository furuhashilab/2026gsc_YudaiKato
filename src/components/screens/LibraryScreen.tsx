import Link from "next/link";

import { JourneyListItem, UnfinishedSessionListItem } from "@/components/journey-list/JourneyListItem.tsx";
import listStyles from "@/components/journey-list/journey-list.module.css";
import { EmptyState } from "@/components/ui/EmptyState.tsx";
import { ErrorState } from "@/components/ui/ErrorState.tsx";
import { groupByJstMonth } from "@/lib/journey-overview";
import type { JourneyOverviews } from "@/lib/journey-overview";

import styles from "./screens.module.css";

export type LibraryData = { kind: "loaded"; overviews: JourneyOverviews } | { kind: "error" };

/**
 * Library（/journey。仕様書 §5.3）。新しい順、月ごとのグループ、SVG のサムネイル付きの一覧。
 * 終了していない記録（journeys に行が無いセッション）も同じ一覧に、状態バッジを付けて並べる。
 * 一覧では MapLibre を起動しない。
 */
export function LibraryScreen({ data }: { data: LibraryData }) {
  return (
    <main className={styles.page}>
      <h1 className={styles.title}>Library</h1>
      <p className={styles.lead}>これまでの Journey を新しい順に表示します。</p>
      {data.kind === "error" ? (
        <ErrorState title="Journey を読み込めませんでした" description="時間をおいて開き直してください。" />
      ) : (
        <LibraryList overviews={data.overviews} />
      )}
    </main>
  );
}

function LibraryList({ overviews }: { overviews: JourneyOverviews }) {
  const rows = [...overviews.journeys, ...overviews.unfinishedSessions];
  if (rows.length === 0) {
    return (
      <EmptyState
        title="まだ Journey がありません"
        description={<><Link href="/">Home</Link> の「Journeyをはじめる」から、最初の移動を記録しましょう。</>}
      />
    );
  }
  return (
    <>
      {groupByJstMonth(rows).map((group) => (
        <section key={group.key} className={listStyles.monthGroup} aria-labelledby={`month-${group.key}`}>
          <h2 id={`month-${group.key}`} className={listStyles.monthTitle}>{group.label}</h2>
          <ul className={listStyles.list}>
            {group.rows.map((row) => row.kind === "journey"
              ? <JourneyListItem key={row.id} journey={row} />
              : <UnfinishedSessionListItem key={row.sessionId} session={row} />)}
          </ul>
        </section>
      ))}
    </>
  );
}
