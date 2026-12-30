import { MapPinOff } from "lucide-react";

// クライアントの部品（LazyJourneyLink）からも使うため、サーバー側の読み込み処理を含む index ではなく、計算のファイルから読む。
import { THUMBNAIL_SIZE } from "@/lib/journey-overview/route-thumbnail.ts";
import type { RouteThumbnail as RouteThumbnailData } from "@/lib/journey-overview/route-thumbnail.ts";

import styles from "./journey-list.module.css";

/** pending：経路をまだ読み込んでいない（または読み込めなかった）。枠だけを出す（「位置なし」と誤って見せない）。 */
type Props = { thumbnail: RouteThumbnailData | "pending"; size?: "small" | "large" | "hero" };

/**
 * 経路のサムネイル（仕様書 §5.3）。座標から作った SVG だけで描き、地図タイルや MapLibre は使わない。
 * 経路の色は統一（--color-route）。点だけ・空のときは代替の表示にする。
 * 装飾なので読み上げない（名称・日付などは隣の文字で伝える）。
 */
export function RouteThumbnail({ thumbnail, size = "small" }: Props) {
  const className = `${styles.thumbnail} ${size === "large" ? styles.thumbnailLarge : ""} ${size === "hero" ? styles.thumbnailHero : ""}`;
  if (thumbnail === "pending") return <span className={className} aria-hidden="true" />;
  if (thumbnail.kind === "empty") {
    return (
      <span className={`${className} ${styles.thumbnailEmpty}`} aria-hidden="true">
        <MapPinOff size={size === "small" ? 20 : 28} strokeWidth={1.5} />
      </span>
    );
  }
  return (
    <svg className={className} viewBox={`0 0 ${THUMBNAIL_SIZE} ${THUMBNAIL_SIZE}`} aria-hidden="true" focusable="false">
      {thumbnail.kind === "point" ? (
        <circle cx={thumbnail.point.x} cy={thumbnail.point.y} r={3} className={styles.routePoint} />
      ) : (
        <>
          <path d={thumbnail.d} className={styles.routeLine} vectorEffect="non-scaling-stroke" pathLength={1} />
          <circle cx={thumbnail.start.x} cy={thumbnail.start.y} r={2.5} className={styles.routeStart} />
          <circle cx={thumbnail.end.x} cy={thumbnail.end.y} r={2.5} className={styles.routePoint} />
        </>
      )}
    </svg>
  );
}
