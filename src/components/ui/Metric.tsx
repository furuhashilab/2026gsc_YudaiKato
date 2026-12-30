import type { CSSProperties } from "react";

import styles from "./Metric.module.css";

/**
 * 大きな数字と、小さな英字のラベル（案B）。表示だけの部品。
 * ラベル（KM・MIN など）は見た目用。読み上げには日本語の名前（name）を使う。
 */
export type MetricItem = {
  /** 数字（例："18"、"0.4"）。値が無いときは "—" */
  value: string;
  /** 見た目のラベル（英字。CSS で大文字・字間を広げる） */
  unit: string;
  /** 読み上げ用の日本語の名前（例："時間（分）"） */
  name: string;
  /** 「約」を付けるとき（距離） */
  approx?: boolean;
  /** 数字の横に添える短い注記（例："未結合"） */
  note?: string;
  /** 数字の後ろに小さく単位を添えて並べる（経過時間：18 MIN 51 SEC）。指定したときは value の代わりに出す */
  parts?: { n: string; u: string }[];
};

function Value({ item }: { item: MetricItem }) {
  return (
    <dd className={styles.value}>
      {item.approx && <span className={styles.approx}>約</span>}
      {item.parts
        ? item.parts.map((part) => (
          <span key={part.u} className={styles.part}>
            {part.n}
            <span className={styles.partUnit} aria-hidden="true">{part.u}</span>
          </span>
        ))
        : item.value}
      {item.note && <span className={styles.note}>{item.note}</span>}
    </dd>
  );
}

/** 数字の帯。同じ幅の列に並べ、列の間に細い縦線を入れる。 */
export function MetricBand({ items, size = "large" }: { items: MetricItem[]; size?: "medium" | "large" }) {
  return (
    <dl className={`${styles.band} ${size === "medium" ? styles.medium : ""}`} style={{ "--cols": items.length } as CSSProperties}>
      {items.map((item) => (
        <div key={item.name} className={styles.metric}>
          <dt className={styles.unit}>
            <span aria-hidden="true">{item.unit}</span>
            <span className={styles.srOnly}>{item.name}</span>
          </dt>
          <Value item={item} />
        </div>
      ))}
    </dl>
  );
}

/** 1 つの数字を特に大きく（Saved の経過時間）。 */
export function MetricHero({ item }: { item: MetricItem }) {
  return (
    <dl className={styles.hero}>
      <div className={styles.metric}>
        <dt className={styles.unit}>
          <span aria-hidden="true">{item.unit}</span>
          <span className={styles.srOnly}>{item.name}</span>
        </dt>
        <Value item={item} />
      </div>
    </dl>
  );
}
