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
 * - savedScreen：/journey/[id]/result の Saved（A3）と、Library の「記録を終了して保存する」（確認画面つき）。
 *   false にすると今の結果画面・「結果画面へ」ボタンに戻る。保存後の処理（runPendingSteps）はどちらでも同じ。
 * - detailScreen：/journey/[id] の Journey Detail（A3）。false にすると /journey/[id] は 404、
 *   /journey/[id]/map は今の地図ページに戻る（true のときは Detail へ転送する）。
 * - onboarding：Welcome の中身、/auth、/consent の見た目と同意後の移動先、/settings/music の連携の案内（A5）。
 *   false にすると、/auth・/consent・/settings/music は今の画面（同意後は /journey/record へ）、Welcome は A1 の枠に戻る。
 *   同意を記録する処理と同意文の内容はどちらでも同じ。
 * - homeLibrary：Home の直近の Journey と、Library（/journey）の SVG サムネイル・月ごとの一覧（A2）。
 *   false にすると、Home は A1 の枠、/journey は今の表の一覧（ライト固定）に戻る。読み取りだけで、記録の処理には関わらない。
 */
export const UI_FLAGS = {
  shell: false,
  recordingScreen: false,
  savedScreen: false,
  detailScreen: false,
  onboarding: false,
  homeLibrary: false,
} as const;
