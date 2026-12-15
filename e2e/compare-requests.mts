/**
 * record-flow.mts の出力 2 つ（刷新前・刷新後）を比べる。違いがあれば終了コード 1。
 *
 * 比べるもの：
 *   - 位置の送信以外の要求（メソッド・パス・本文・応答の状態コード・順番）
 *   - 送った位置サンプル（項目と値・順番。時刻と実行時間に依存する数値は置き換え済み）
 *   - 値の関係（開始前に選んだ移動手段の区間開始＝開始時の端末時刻、など）
 * 何件ずつ送ったか（sampleBatchSizes）はタイミングに左右されるため、表示だけして比較には含めない。
 *
 * 使い方：node --experimental-strip-types e2e/compare-requests.mts <old.json> <new.json>
 */
import { isDeepStrictEqual } from "node:util";
import { readFileSync } from "node:fs";

const [leftPath, rightPath] = process.argv.slice(2);
if (!leftPath || !rightPath) {
  console.error("使い方：node --experimental-strip-types e2e/compare-requests.mts <old.json> <new.json>");
  process.exit(2);
}
/** 端末が 1 件ごとに作る ID（sampleId・clientEventId）は比べない（lib.mts の Normalizer.CLIENT_ID_KEYS と同じ）。 */
const CLIENT_ID_KEYS = new Set(["sampleId", "clientEventId"]);
const stripClientIds = (value: unknown): unknown =>
  Array.isArray(value) ? value.map(stripClientIds)
    : value && typeof value === "object"
      ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, CLIENT_ID_KEYS.has(k) ? "<client-id>" : stripClientIds(v)]))
      : value;
const load = (path: string) => stripClientIds(JSON.parse(readFileSync(path, "utf8"))) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const left = load(leftPath);
const right = load(rightPath);

let differences = 0;
function check(label: string, a: unknown, b: unknown) {
  const same = isDeepStrictEqual(a, b);
  if (!same) differences++;
  console.log(`${same ? "一致" : "違い"}：${label}`);
  if (!same) {
    console.log(`  ${left.variant}: ${JSON.stringify(a).slice(0, 2_000)}`);
    console.log(`  ${right.variant}: ${JSON.stringify(b).slice(0, 2_000)}`);
  }
}

/**
 * 要求を送り先の種類（チャネル）に分け、チャネルの中の順番だけを比べる。
 * 天気（開始時）は位置の送信のあとに、気分・移動手段とは別に非同期で送られるため、
 * チャネルをまたいだ順番は同じコードでも実行ごとに入れ替わる（2026-12-15 に同じコードを 2 回動かして確認）。
 * 守られるべきチャネル間の順番は orderRules で別に確かめる。
 */
type Req = { method: string; path: string; status: number | null; body: unknown };
const channelOf = (r: Req) =>
  r.path.endsWith("/weather") ? "天気"
    : r.path.endsWith("/transport-segments/switch") || r.path.endsWith("/moods") ? "移動手段・気分（同じ送信待ちキュー）"
      : r.path === "/api/journeys" ? "Journey の作成"
        : "記録の開始・終了";
// 終了時の天気は応答を待たずに結果画面へ移るため、状態コードが取れないことがある（null）。null は比べない。
const describe = (r: Req, other?: Req) =>
  `${r.method} ${r.path}${r.status !== null && other?.status !== null && other !== undefined ? ` → ${r.status}` : ""}`;

const channels = [...new Set([...left.nonSampleRequests, ...right.nonSampleRequests].map(channelOf))];
for (const channel of channels) {
  const a: Req[] = left.nonSampleRequests.filter((r: Req) => channelOf(r) === channel);
  const b: Req[] = right.nonSampleRequests.filter((r: Req) => channelOf(r) === channel);
  check(`[${channel}] 要求の並び`, a.map((r, i) => describe(r, b[i])), b.map((r, i) => describe(r, a[i])));
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    check(`[${channel}]   本文 ${i + 1}：${a[i] ? describe(a[i]) : "（なし）"}`, a[i]?.body, b[i]?.body);
  }
}

/** チャネルをまたいで守られるべき順番。 */
function orderRules(requests: Req[]) {
  const index = (predicate: (r: Req) => boolean) => requests.findIndex(predicate);
  const lastIndex = (predicate: (r: Req) => boolean) => requests.map(predicate).lastIndexOf(true);
  const patch = index((r) => r.method === "PATCH");
  const journey = index((r) => r.path === "/api/journeys");
  return {
    "開始（POST recording-sessions）が最初": index((r) => r.path === "/api/recording-sessions") === 0,
    "移動手段・気分はすべて終了（PATCH）より前": lastIndex((r) => channelOf(r).startsWith("移動手段")) < patch,
    "終了（PATCH）は Journey の作成より前": patch >= 0 && patch < journey,
    "Journey の作成が最後": journey === requests.length - 1,
  };
}
if (left.kind === "saved") {
  // Saved・Detail の比較（saved-flow.mts）。記録の開始・終了の順番の規則は当てはまらない。
  // Detail を開いただけでは書き込みをしないこと（new のみ記録される）を確かめる。
  for (const side of [left, right]) {
    if (side.invariants.detailLoadWrites !== null) {
      const ok = side.invariants.detailLoadWrites === 0;
      if (!ok) differences++;
      console.log(`${ok ? "一致" : "違い"}：${side.variant} で Detail を開いただけの書き込み ${side.invariants.detailLoadWrites} 件（0 件であること）`);
      console.log(`  Detail を開いたときの要求：${(side.detailLoadRequests ?? []).join(", ")}`);
    }
  }
  const { detailLoadWrites: _l, ...leftRest } = left.invariants; // eslint-disable-line @typescript-eslint/no-unused-vars
  const { detailLoadWrites: _r, ...rightRest } = right.invariants; // eslint-disable-line @typescript-eslint/no-unused-vars
  left.invariants = leftRest;
  right.invariants = rightRest;
} else {
  check("チャネルをまたぐ順番", orderRules(left.nonSampleRequests), orderRules(right.nonSampleRequests));
}
check(`位置サンプル（${left.samples.length} 件 / ${right.samples.length} 件）`, left.samples, right.samples);
check("値の関係", left.invariants, right.invariants);
check("結果画面への遷移", left.resultPath, right.resultPath);
console.log(`参考：送信の区切り ${left.variant}=${JSON.stringify(left.sampleBatchSizes)} ${right.variant}=${JSON.stringify(right.sampleBatchSizes)}`);

console.log(differences === 0 ? "\n結果：違いなし" : `\n結果：${differences} 件の違い`);
process.exit(differences === 0 ? 0 : 1);
