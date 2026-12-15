/**
 * 画面ごとの新旧の切替（フロントエンド刷新仕様書 v0.4 §8.5 切る基準）。
 *
 * 12/22 の判断で刷新が間に合わない画面は、ここを false にした PR を1つ出して今の画面に戻す。
 * 環境変数や URL のパラメータでは切り替えない（設定漏れや、参加者による切替を防ぐため）。
 *
 * - shell：AppShell（タブ）・Welcome・Home・Settings。false にすると、/ は今の技術検証ページ、
 *   /journey と /settings/music はタブなしの今の画面に戻り、/settings は 404 になる。
 */
export const UI_FLAGS = {
  shell: true,
} as const;
