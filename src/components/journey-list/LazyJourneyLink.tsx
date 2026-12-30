"use client";

import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { MetricBand, type MetricItem } from "@/components/ui/Metric.tsx";
import type { RouteSummary } from "@/lib/journey-overview/route-summary.ts";

import { RouteThumbnail } from "./RouteThumbnail.tsx";
import { distanceMetric } from "./metrics.ts";
import styles from "./journey-list.module.css";

/** ブラウザから同時に要求する経路の数の上限（見えている行が多いとき、DB に一度に負荷をかけないため）。 */
const MAX_CONCURRENT_REQUESTS = 4;
let activeRequests = 0;
const waiting: (() => void)[] = [];

async function withRequestSlot<T>(run: () => Promise<T>): Promise<T> {
  if (activeRequests >= MAX_CONCURRENT_REQUESTS) await new Promise<void>((resolve) => waiting.push(resolve));
  activeRequests++;
  try {
    return await run();
  } finally {
    activeRequests--;
    waiting.shift()?.();
  }
}

type RouteState = { kind: "waiting" } | { kind: "loaded"; route: RouteSummary } | { kind: "failed" };

/**
 * 行が画面に見えたときに、その Journey の経路の図と距離を 1 回だけ読む（GET /api/journeys/[id]/route-summary）。
 * 見えていない行の位置サンプルは読まない。IntersectionObserver が無いブラウザでは、すぐに読む。
 */
function useRouteWhenVisible(journeyId: string) {
  const ref = useRef<HTMLAnchorElement>(null);
  const [state, setState] = useState<RouteState>({ kind: "waiting" });

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const controller = new AbortController();
    let started = false;

    const load = () => {
      if (started) return;
      started = true;
      void withRequestSlot(async () => {
        if (controller.signal.aborted) return;
        const response = await fetch(`/api/journeys/${encodeURIComponent(journeyId)}/route-summary`, {
          signal: controller.signal,
          cache: "no-store",
        });
        if (!response.ok) throw new Error(`route-summary ${response.status}`);
        const route = (await response.json()) as RouteSummary;
        if (!controller.signal.aborted) setState({ kind: "loaded", route });
      }).catch(() => {
        if (!controller.signal.aborted) setState({ kind: "failed" });
      });
    };

    if (typeof IntersectionObserver === "undefined") {
      load();
      return () => controller.abort();
    }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        observer.disconnect();
        load();
      }
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
      controller.abort();
    };
  }, [journeyId]);

  return { ref, state };
}

type Props = {
  journeyId: string;
  href: string;
  title: string;
  /** サーバーで書式を整えた文字（日本時間）。ブラウザで書式を変えないよう、そのまま出す。 */
  dateTime: string;
  /** 案B：時間・曲数の数字（サーバーで作る）。距離は経路を読み込んでから埋める。 */
  durationMetric: MetricItem;
  trackMetric: MetricItem;
};

/**
 * Library の 1 行のリンク部分（仕様書 §5.3）。名称・日時・時間・曲数はサーバーで描いた値をすぐに出し、
 * 経路の図と距離は行が見えてから読み込んで埋める。読み込み中・失敗時は枠だけを出し、距離は出さない。
 */
export function LazyJourneyLink({ journeyId, href, title, dateTime, durationMetric, trackMetric }: Props) {
  const { ref, state } = useRouteWhenVisible(journeyId);
  // 読み込み中・失敗時は距離を「—」にする（0 km と誤って見せない）。
  const distance = distanceMetric(state.kind === "loaded" ? state.route : null);
  return (
    <Link ref={ref} href={href} className={styles.itemLink}>
      <span className={styles.cardHead}>
        <RouteThumbnail thumbnail={state.kind === "loaded" ? state.route.thumbnail : "pending"} />
        <span className={styles.itemBody}>
          <span className={styles.itemTitle}>{title}</span>
          <span className={styles.itemMeta}>{dateTime}</span>
        </span>
        <ChevronRight className={styles.chevron} size={20} aria-hidden="true" />
      </span>
      <MetricBand size="medium" items={[durationMetric, distance, trackMetric]} />
    </Link>
  );
}
