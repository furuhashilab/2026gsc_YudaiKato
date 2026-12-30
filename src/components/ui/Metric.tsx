import styles from "./Metric.module.css";

/**
 * 大きな数字と、小さな英字のラベル（案B）。表示だけの部品。
 * ラベル（KM・MIN など）は見た目用。読み上げには日本語の名前（name）を使う。
 */
export type MetricItem = {
  /** 数字（例："18"、"0.4"、"1:05"）。値が無いときは "—" */
  value: string;
  /** 見た目のラベル（英字。CSS で大文字・字間を広げる） */
  unit: string;
  /** 読み上げ用の日本語の名前（例："時間"） */
  name: string;
  /** 「約」を付けるとき（距離） */
  approx?: boolean;
  /** 数字の下に添える短い注記（例："未結合"） */
  note?: string;
};

export function MetricBand({ items, size = "large", lead = false }: { items: MetricItem[]; size?: "medium" | "large"; lead?: boolean }) {
  return (
    <dl className={`${styles.band} ${size === "medium" ? styles.medium : ""} ${lead ? styles.lead : ""}`}>
      {items.map((item) => (
        <div key={item.name} className={styles.metric}>
          <dt className={styles.unit}>
            <span aria-hidden="true">{item.unit}</span>
            <span className={styles.srOnly}>{item.name}</span>
          </dt>
          <dd className={styles.value}>
            {item.approx && <span className={styles.approx}>約</span>}
            {item.value}
            {item.note && <span className={styles.note}>{item.note}</span>}
          </dd>
        </div>
      ))}
    </dl>
  );
}
