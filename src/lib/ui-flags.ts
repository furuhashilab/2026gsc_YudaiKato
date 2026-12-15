/**
 * 画面ごとの新旧の切替（フロントエンド刷新仕様書 v0.4 §8.5 切る基準）。
 *
 * 12/22 の判断で刷新が間に合わない画面は、ここを false にした PR を1つ出して今の画面に戻す。
 * 環境変数や URL のパラメータでは切り替えない（設定漏れや、参加者による切替を防ぐため）。
 *
 * - shell：AppShell（タブ）・Welcome・Home・Settings。false にすると、/ は今の技術検証ページ、
 *   /journey と /settings/music はタブなしの今の画面に戻り、/settings は 404 になる。
 * - recordingScreen：/journey/record の New Journey・Recording（A6）。false にすると今の記録画面に戻る。
 *   記録処理（JourneyRecorder の状態・送信・Wake Lock）はどちらでも同じで、表示だけが切り替わる。
 */
export const UI_FLAGS = {
  shell: true,
  recordingScreen: true,
} as const;
