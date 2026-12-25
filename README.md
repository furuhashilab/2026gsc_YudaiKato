# 移動と音楽聴取の関係を可視化する地図アプリ「Music Walk Map」の開発

2026年度 卒業論文  

## 構想発表時点の概要

2025年度のゼミ論では、Spotifyの再生履歴に位置情報・気分・天気を付与し、個人の音楽体験を地図上で振り返るWebアプリケーション「音楽散歩地図」を開発した。

卒業論文ではこのシステムを発展させ、音楽の再生履歴と連続的な位置情報を組み合わせることで、**移動中に場所や移動状況が変化する過程と、聴かれる音楽の変化との関係**を記録・可視化・分析する「Music Walk Map」を開発する。

本研究では、1回の記録セッションから得られる移動経路と複数の楽曲の流れを **Journey** と呼び、研究・可視化の基本単位として扱う。

一方、Journeyほど長時間の記録を行わなくても参加できるように、1曲と1地点を組み合わせた **Spot** も用意する。Spotは、その場で現在の曲と現在地から作成する方法と、Journeyの中から1曲を切り出して作成する方法の2通りを想定する。

本研究における基本構造は、以下のとおりである。

```text
Recording Session
位置ログ＋Last.fmの再生履歴
        ↓
Journey
1回の移動と音楽の流れを表す研究・可視化単位
        ↓
Spot
Journey内の1曲を代表地点と結びつけた比較・共有単位
```

また、Journeyを記録しない場合でも、現在再生中の曲と現在地からSpotを直接作成できるようにする。

```text
現在再生中の曲＋現在地
        ↓
Spot
```

Journeyが研究の深さを担い、Spotが参加しやすさ、比較しやすさ、公開しやすさを担う構成を目指す。

---

# 1. Introduction

## 1.1 背景

音楽は、人の気分や記憶だけでなく、その音楽を聴いた場所や移動体験とも結びついていると考えられる。

しかし、Spotify、Apple Music、Last.fmなどの一般的な音楽サービスでは、再生履歴は主に曲名と再生時刻の一覧として表示される。そのため、「どこを移動しながら聴いたのか」「場所が変化する中で選曲がどのように変わったのか」といった空間的・連続的な文脈は残りにくい。

一方、位置情報を利用する地図サービスやSNSでは、ユーザーが場所に関する情報を自発的に投稿したり、端末のセンサーを通じて移動情報を記録したりすることで、地理情報が蓄積されていく。このようなユーザー参加型の地理情報は、VGI（Volunteered Geographic Information）や参加型センシングの考え方と関係している。

音楽視聴履歴と位置情報を組み合わせることで、音楽を単なる時系列の再生履歴としてではなく、移動に伴って変化する時空間的な体験として扱える可能性がある。

そこで本研究では、音楽視聴履歴と連続的な位置情報を組み合わせ、移動と音楽の関係を記録・可視化・分析できる地図アプリケーション「Music Walk Map」を開発する。

## 1.2 2025年度ゼミ論

2025年度のゼミ論では、以下の機能を持つ「音楽散歩地図」のプロトタイプを開発した。

- Spotify OAuthによるユーザー認証
- Spotify APIからの再生履歴取得
- 再生中の曲の15秒間隔での監視
- Geolocation APIによる現在地取得
- OpenWeatherMap APIによる天気取得
- moodの手動登録
- Supabaseへの音楽・位置・天気情報の保存
- MapLibreによる地図上のマーカー表示
- mood、天気、時間帯による簡易集計

ゼミ論版は、個人の音楽体験を地図上で振り返ることを主な目的としていた。

2025年度ゼミ論リポジトリ：

[furuhashilab/2025gsc_YudaiKato](https://github.com/furuhashilab/2025gsc_YudaiKato)

## 1.3 ゼミ論からの主な変更点

| 項目 | 2025年度ゼミ論 | 2026年度卒論 |
| --- | --- | --- |
| 主な目的 | 個人の音楽体験の振り返り | 移動・場所の変化と音楽聴取の関係の分析 |
| 利用形態 | 個人用の音楽地図 | 複数ユーザーによる記録・共有・分析 |
| 音楽データ | Spotify API | Last.fmのScrobbleを中心に利用（2026年12月からListenBrainzに変更。2.3節） |
| 位置取得 | 曲を検出した時点で現在地を1回取得 | 記録セッション中に位置を連続取得 |
| データの結合 | 曲と現在地を同時に保存 | 音楽履歴と位置ログを独立保存し、時刻で結合 |
| 研究上の基本単位 | 1曲と1地点 | Journey（移動経路＋複数曲） |
| 比較・共有単位 | 再生曲ごとの地図ピン | Spot（1曲＋代表地点） |
| 移動の扱い | 1地点に単純化 | 移動経路、曲順、場所の変化を保持 |
| 研究対象 | mood・天気・時間帯 | 移動段階、場所カテゴリ、滞在・通過と音楽の変化 |
| プライバシー | 正確な位置を直接利用 | 非公開の正確な経路・位置と公開情報を分離 |
| データ管理 | `tracks`と`listens`を中心とした構成 | セッション、位置ログ、視聴イベント、Journey、Spotを分離 |

ゼミ論では、再生中の曲を検出した時点の現在地を、その曲の再生場所として保存していた。

しかし、曲の再生開始時刻と位置を取得した時刻には差が生じる。また、1曲につき1地点のみを保存するため、移動中の経路、曲を聴いていた区間、前後の曲との関係を記録できなかった。

卒論版では、位置情報と音楽視聴履歴をそれぞれ独立した時系列データとして保存し、後から時刻を用いて結合する。これにより、音楽を1地点へ即座に固定するのではなく、1回の移動全体における音楽の流れとして捉える。

## 1.4 研究目的

本研究の目的は、位置情報と音楽視聴履歴を組み合わせた「Music Walk Map」を開発し、日常的な移動において、場所や移動状況の変化と音楽聴取パターンがどのように関係するかを可視化・分析することである。

また、移動全体を表すJourneyと、1曲と1地点を表すSpotを併用することで、連続的な移動体験の把握と、利用者が参加・共有しやすいデータ表現の両立を目指す。

## 1.5 リサーチクエスチョン（候補）

> **注記**：リサーチクエスチョンは未確定である。以下はいずれも**候補**であり、指導教員との検討およびデータ収集の状況を踏まえて確定する。TODO（加藤確認）：確定時期と確定版の文言。

### 主たる問い（候補）

> 日常的な移動において、場所や移動状況の変化と音楽聴取パターンはどのように関係するのか。

（実装仕様書 `docs/Music_Walk_Map_Claude_Implementation_Brief_2026-11-28.md` の Main RQ と同じ文言）

### 補助的な問い（候補）

- Journeyの開始・途中・終了において、聴かれる音楽の特徴はどのように変化するか。
- 駅、公園、大学、商業地、住宅地などの場所カテゴリによって、聴かれる音楽の特徴は異なるか。
- 移動中と滞在中、または場所を通過しているときと一定時間滞在しているときでは、音楽聴取にどのような違いがあるか。
- Journeyから切り出されたSpotは、元の移動体験をどの程度表現できるか。
- その場で直接作成されたSpotと、Journeyから切り出されたSpotには、どのような違いが生じるか。
- JourneyとSpotを組み合わせることで、参加者の負担と研究データの情報量をどのように両立できるか。

TODO（加藤確認）：
- Spotに関する3つの問いは、Spot機能が未実装のため、卒論の範囲に残すか検討が必要。
- 移動手段・気分・天気（P1・P2で収集を開始する項目）に関する補助的な問いを加えるかどうか。現時点では追加していない。

---

# 2. Method

> **注記**：本章には、2026年12月時点で**実装済み**の内容と、既存データで確認できた事実だけを記載する。構想発表時点の計画（Spot、場所カテゴリの付与、分析方法など、未実装の内容を含む）は「付録A」に移した。TODO（加藤確認）：付録Aの内容のうち、本章へ戻すもの・削除するものの判断。

## 2.1 システム構成

Music Walk Mapは、以下の技術で構成したWebアプリケーションである。

- Next.js 16 / React 19 / TypeScript
- Supabase（PostgreSQL・Auth・Row Level Security）
- ListenBrainz API（Spotifyと連携した再生履歴の取得。2026年12月より前の記録ではLast.fm APIの確定Scrobbleを使用）
- Geolocation API（`watchPosition()`による連続測位）
- Screen Wake Lock API（記録中の画面の自動ロック防止）
- MapLibre GL JS・OpenFreeMap（地図表示）

## 2.2 研究参加への同意と分析対象の判定

### 同意の記録

研究参加への同意は、追記専用の履歴テーブル`consent_events`に「同意（granted）」「撤回（withdrawn）」のイベントとして記録する。行の更新はデータベースのトリガーで禁止し、記録時刻はサーバー側で付与する。現在の同意状態は、ユーザーごとの最新のイベントから判定する。

同意文には版（バージョン）があり、アプリが要求する版は環境変数`RESEARCH_CONSENT_VERSION`で切り替える。

| 版 | 内容 |
| --- | --- |
| v1 | 位置情報とLast.fmの聴取履歴の収集についての同意 |
| v2 | v1に、気分・移動手段・天気の収集と、天気取得のための外部サービス（OpenWeather）への約1km単位に丸めた位置情報の送信についての説明を追加 |
| v3 | v2の音楽聴取履歴の取得元をLast.fmからListenBrainz（Spotify連携）に変更し、ListenBrainzの再生履歴がListenBrainz上で公開されることを明記 |

以前の版に同意していた参加者には、新しい版の内容を確認したうえでの再同意を求める。後の版は前の版の説明内容をすべて含むため、気分・移動手段の記録はv2以降、ListenBrainzからの再生履歴の取り込みはv3以降の同意で記録したセッションに限って行う。

TODO（加藤確認）：本番で`RESEARCH_CONSENT_VERSION=v2`に切り替えた日付（2026年12月、実機テストのため）と、v3に切り替えた日付（ListenBrainz対応とP2〈天気〉の両方のリリース後の予定）。

### 分析対象の判定

Recording Sessionを作成する時点で、そのとき有効な同意イベントのIDをセッションに記録する（`recording_sessions.consent_event_id`）。この値は作成後に変更できない。

分析対象のJourneyは、ビュー`analysis_eligible_journeys`で次のように判定する。

- セッションに記録された同意イベントが「同意（granted）」かつ**版がv2またはv3**であるJourneyだけを分析対象とする。
- v1の同意で記録したJourney（試験記録・テスト記録）と、同意の記録より前に作成したJourneyは分析対象に含めない。
- 記録後に参加者が同意を撤回しても、撤回前に記録したJourneyは分析対象から自動的には除かれない。同意文の「撤回だけでは記録済みのデータは削除されない」という説明に合わせた設計である。

同意を撤回すると、新しい記録を開始できなくなる。参加者からデータ削除の依頼があった場合は、`scripts/delete-user-data.mts`でアカウントと関連データを一括削除する（手順は`docs/user-data-deletion-runbook.md`）。

## 2.3 データ収集（Recording Session）

1. 参加者が記録開始ボタンを押す。
2. `watchPosition()`（高精度モード、キャッシュ不使用、タイムアウト20秒）で位置を連続取得する。位置サンプルは5件ごと、または30秒ごとにまとめてサーバーへ送信し、端末側で採番したIDで重複保存を防ぐ。
3. 記録中はScreen Wake Lock APIで画面の自動ロックを防ぐ。非対応の端末では、画面を開いたままにするよう案内を表示する。タブの切り替えなどでロックが解除された場合は、記録画面に戻ったときに再取得する。
4. 参加者が記録終了ボタンを押す。
5. セッションの時間帯と再生区間が重なる曲を、ListenBrainzから取得して保存する（下記「音楽履歴の取得」）。
6. 位置サンプルと曲を時刻で結合する（2.4節）。

各位置サンプルには、以下の2つの時刻を保存する。

| 列 | 意味 |
| --- | --- |
| `geolocation_recorded_at` | 端末の測位時刻（Geolocation APIが返す`timestamp`） |
| `recorded_at` | ブラウザが位置を受け取った時刻（端末時計）。`watchPosition()`のコールバックが呼ばれた時点で記録する。サーバーの受信時刻ではない |

両者の差は、**測位からブラウザへの受け渡しまでの遅れ**を表す。2026年11月28日時点の実データでは、99.9%のサンプルに測位時刻が記録されていた。差は中央値約0.04秒、p99約1.1秒、最大約50秒であった（`src/lib/timeline-join/to-timeline-location-sample.ts`のコメントに記録された集計値）。

TODO（加藤確認）：上記の集計値は、コード中のコメントから転記したものである。論文に載せる前に、集計に使ったデータの範囲（対象のJourney・サンプル数）と値を再確認すること。

### 音楽履歴の取得（ListenBrainz）

当初はLast.fm APIの確定Scrobbleを使っていたが、Last.fm APIは2026年12月1日からAPIキー所有者のPro加入を必須とし（error 33）、取得できなくなった。そのため、音楽履歴の取得元をListenBrainzに切り替えた。参加者は自身のSpotifyをListenBrainzに連携し、ListenBrainzのユーザー名をアプリに登録する。Last.fmで取得済みのデータと連携情報は削除せずに残している。

- **取得方法**：ListenBrainzの公開API（`GET /1/user/{ユーザー名}/listens`、トークン不要）。このAPIは`min_ts`と`max_ts`を同時に指定できず、結果は新しい順に返る。そのため、`max_ts`を上限として新しい方から過去へ1,000件ずつ辿り、範囲より古い再生が現れたところで止める。
- **取得範囲**：セッションの開始の60分前から終了の60分後までに`listened_at`がある再生を取得し、そのうち再生区間（開始〜終了）がセッション（サーバー時刻の`started_at`〜`ended_at`）と重なる曲を保存する。60分は、長い曲やセッション終了後に終わる曲を取りこぼさないための先読み幅である。
- **開始時刻の求め方**：Spotify連携で取り込まれた曲（`additional_info.music_service = "spotify.com"`かつ`additional_info.submission_client = "listenbrainz"`）では、`listened_at`は**再生終了時刻**である。開始時刻は`listened_at − additional_info.duration_ms`で求める。実データ（2026年12月3日の再生）では、この方法で求めた開始時刻・終了時刻が、実際の再生と1秒以内で一致した。それ以外の曲では`listened_at`を再生開始時刻として扱う。
- **求め方の記録**：開始時刻をどう求めたかを`listening_events.start_time_method`に記録する。

| `start_time_method` | 内容 |
| --- | --- |
| `end_minus_duration` | Spotify連携。開始＝`listened_at`−再生時間、終了＝`listened_at` |
| `source_start` | 取得元の時刻が再生開始（Last.fm、Spotify連携以外のListenBrainz）。再生時間が分かれば終了＝開始＋再生時間 |
| `unknown_start` | Spotify連携だが再生時間が無く、開始時刻を求められない。時刻結合の対象から外す |

- 再生時間は`additional_info.duration_ms`、無ければ`additional_info.duration`（秒）を使う。
- 元の`listened_at`を含む取得結果の1件は、そのまま`raw_payload`に保存する。
- 同じ再生を重複して保存しないため、取得元を先頭に付けたキー（`listenbrainz:ユーザー名:listened_at:アーティスト名:曲名`）を一意キーとする。Last.fmの既存キー（`lastfm:...`）とは衝突しない。
- `mbid_mapping.recording_mbid`が付いている曲は、MusicBrainzの録音IDとして保存する（付かない曲もある）。
- ListenBrainzへの反映は再生から約1.5時間遅れ、複数の曲がまとめて入る。そのため、結果画面に反映に最大2時間程度かかる旨を表示し、「曲を再取得」ボタンで取り込みと再結合をやり直せるようにしている。再取得しても保存済みの曲は重複せず、曲ごとの気分の回答も保たれる。

## 2.4 時刻結合アルゴリズム（v0.3）

曲の再生開始時刻（2.3節）を、曲区間の開始時刻とする。曲区間は、開始時刻を含み終了時刻を含まない半開区間`[startedAt, estimatedEndedAt)`として扱う。

曲区間の終了時刻は、次のように決める（`src/lib/timeline-join/join-timeline.ts`の`estimateEnd`）。

| 条件 | 終了時刻 | `end_method` |
| --- | --- | --- |
| 再生終了時刻が分かり、次の曲の開始がそれより後（または次の曲がない） | 再生終了時刻 | `source_end` |
| 再生終了時刻が分かり、次の曲の開始がそれより前 | 次の曲の再生開始時刻 | `source_end_and_next_track` |
| 再生終了時刻が分からず、次の曲の再生開始までが30分以内 | 次の曲の再生開始時刻 | `next_track` |
| 再生終了時刻が分からず、次の曲までが30分を超える | 再生開始から5分後（暫定値） | `fallback` |
| 再生終了時刻が分からず、次の曲がない（Journeyの最後の曲） | 再生開始から5分後（暫定値） | `fallback` |

つまり、再生終了時刻が分かる曲（ListenBrainzの曲）の区間は`[開始, min(終了, 次の曲の開始))`である。再生終了時刻が分からない曲（Last.fmで取得した曲）は、v0.2の規則のままである。

**再生終了時刻が分からない曲では、最後の曲の区間の終わりはJourney（Recording Session）の終了時刻では決まらず、常に「再生開始から5分後」である。** セッションの終了時刻で区間を打ち切る処理はない。そのため、最後の曲の区間が記録終了の時刻より後まで延びることがある。逆に、実際には5分より長く聴いていても、区間は5分で終わる。データベースの`end_method`には`session_end`という値も定義されているが、現在の結合処理はこの値を使っていない。再生終了時刻が分かる曲では、最後の曲も実際の再生終了で区間が終わる。

開始時刻が分からない曲（`unknown_start`）は結合の入力に含めない（前後の曲の区間にも影響させない）。代わりに、区間を持たない結合結果（`end_method = unknown`、`match_status = unmatched`、警告`start_time_unknown`）として残し、件数を数えられるようにしている。

楽曲の長さ（duration）を使って終了時刻を推定する処理もロジックとしては用意している。しかし、結合処理には楽曲の長さを渡していないため使われていない（ListenBrainzの曲では、楽曲の長さから求めた終了時刻を直接使う。4.5節）。

各曲区間には、位置サンプルの状態に応じて次の結果を記録する。

| 状態 | 判定 | 代表地点 |
| --- | --- | --- |
| `matched` | 曲区間内に位置サンプルがある | 区間の中間時刻に最も近いサンプル |
| `partial` | 区間内にはないが、区間の前後30秒以内にサンプルがある | 区間に最も近いサンプル |
| `unmatched` | 上記のいずれもない | なし |

代表地点には、座標の平均値ではなく、実際に取得されたサンプルの座標を使う。

**v0.1からv0.2への変更**：位置サンプルの時刻として、端末の測位時刻（`geolocation_recorded_at`）を優先して使うように変更した。測位時刻が記録されていない場合だけ`recorded_at`を使う。

**v0.2からv0.3への変更**：再生終了時刻が分かる曲は、区間を`[開始, min(終了, 次の曲の開始))`とした。再生終了時刻が分からない曲の扱いはv0.2と同じであるため、Last.fmで取得した既存のJourneyをv0.3で再結合しても結果は変わらない（自動テストで確認）。

結合を実行するたびに、アルゴリズムのバージョンと設定を`join_runs`に記録する。以前の結合結果は削除せず、新しい結合結果として追加する。

**既存データでの事実**：v0.2への変更後、既存のJourney 10件すべてをv0.2で再結合した。位置サンプル986件のうち、曲区間への割り当てが変化したのは2件であった。

## 2.5 時刻の基準

移動手段の区間、気分の回答時刻、位置サンプルの測位時刻は、いずれも**端末の時計**を基準とする。比較・結合のときに時刻の基準がずれないようにするためである。

記録の開始・終了についても、ボタンを押した時点の端末時刻を保存する（`recording_sessions.client_started_at` / `client_ended_at`）。サーバー側の時刻（`started_at` / `ended_at`）も別に保存している。

## 2.6 気分

- 選択肢は2025年度ゼミ論の4択を継承する：`happy` / `soso` / `sad` / `other`。ゼミ論との比較の前提をそろえるため、画面には英語のラベルをそのまま表示し、日本語訳は付けない。
- `other`を選んだ場合だけ、120字以内の任意のメモを入力できる（プレースホルダ「moodメモ（任意）」）。
- 回答するタイミングは、記録開始時（`start`）、記録終了時（`end`）、記録後に結果画面で曲ごとに振り返る回答（`retrospective`）の3種類である。
- **初期値を設けない**。ゼミ論では初期値が`soso`で、未回答と区別できなかったため、卒論では初期値なしに変更した。回答がない状態を「未回答」として扱い、選択された回答と区別する。
- 回答はいつでも上書き・取り消しができる。上書きのたびに回答時刻（`answered_at`）を端末時刻で更新する。変更の履歴は保存しない。
- 設問の版を`instrument_version`（`2025gsc-4choice-v1`）として回答ごとに保存する。
- 気分は本人の自己申告である。開始時・終了時の回答から分かるのは記録の前後の状態であり、曲ごとのリアルタイムな気分ではない。

## 2.7 移動手段

- 選択肢は`walk`（徒歩）/ `bicycle`（自転車）/ `train`（電車）/ `bus`（バス）/ `car`（車）/ `other`（その他）の6つである。地下鉄は電車に含め、画面にもその旨を表示する。
- 初期値は設けず、選択は必須にしない。区間の記録がない時間帯は「未回答」として扱う。
- 1回のJourneyの中で移動手段は変わりうるため、時間の区間（開始・終了時刻）の列として保存する。区間どうしの重なりはデータベースの制約で禁止する。
- 入力元を`source`で区別する。

| `source` | 入力方法 |
| --- | --- |
| `live` | 記録中に、乗り換えたタイミングでボタンを押して切り替える |
| `post` | 記録後の修正画面で、区間を修正・追加する |

- 修正画面には、Journeyの曲一覧（再生開始時刻つき）と地図の軌跡を並べて表示する。参加者は「どの曲の途中で乗り換えたか」を手がかりに区間の境界を決められる。
- 修正した場合、元の`live`の区間は削除せず「置き換え済み」（`superseded_at`）として残し、修正後の区間を`post`として追加する。これにより、記録中の入力と修正後の値の両方を分析に使える。
- 記録の終了操作をせずに画面を閉じた場合など、終了時刻が分からない区間は終了時刻を空のまま保存し、後から修正できるようにする。
- GPSの速度から移動手段を自動推定することはしていない。

## 2.8 GPS欠測の扱い

| 場面 | しきい値 | 表示 |
| --- | --- | --- |
| 記録中 | 最後に位置サンプルを受け取ってから（1件もなければ記録開始から）30秒 | 画面に警告を表示する。地下鉄などでは届かないことがあり、その場合は記録を続けてよいことも併せて表示する |
| 記録終了後 | 1分あたり2件未満（1分以上の記録が対象）、または5分以上の欠測（記録の開始直後・終了直前を含む） | 「GPSが少なかった区間があります」という事実だけを表示する |

- 記録終了後の画面には、記録時間・GPSサンプル数・1分あたりのサンプル数を表示する。
- 地下鉄の区間などでは長い欠測が正常に起きるため、記録終了後の表示は警告ではなく事実の表示としている。
- しきい値はいずれも仮の値である。TODO（加藤確認）：本番データの欠測の分布を見てから見直すかどうか。

## 2.9 天気

ゼミ論と同じく、記録時に「現在の天気」を取得する方式（記録時取得）とした。過去の日時の天気を後から取得する方法は使っていない。

- **取得元**：OpenWeatherの現在の天気API（Current Weather Data 2.5）。取得元と製品を`provider`（`openweather-current-2.5`）として保存する。無料プランのデータはODbL（Open Database License）で提供され、出典表示が必須である（「データ出典」を参照）。結果画面の天気の欄に出典（出典の一文、OpenWeatherのサイトへのリンク、OpenWeatherのロゴ）を表示している。
- **取得の時点**
  - 記録開始時：最初の位置サンプルがサーバーに保存された直後に、そのサンプルの座標で取得する。
  - 記録終了時：記録終了の直後に、最後の位置サンプルの座標で取得する。
  - 現在の天気APIで後から取得すると、記録時とは別の時刻の天気になる。そのため、記録終了時の天気は記録終了（サーバー時刻）から10分以内に限って取得する。記録中に開始時の天気を取得できなかった場合も、後から取り直さない。
- **送信する位置**：小数点以下2桁（約1km）に丸めた緯度・経度だけを送る。保存する座標も丸めた値だけで、どの位置サンプルを使ったかは`location_sample_id`で参照する。APIキーと座標はサーバーのログに出さない。
- **保存する値**：観測時刻（`dt`、提供元が返す時刻）、使った位置サンプルの測位時刻（`location_sampled_at`、端末時計）、天気の種類（`weather_id`・`weather_main`・`weather_description`）、気温、湿度、風速、雲量、直近1時間の降水量。降水量は、雨が報告されなかった場合は0ではなく空のまま保存する。
- **状態**：`status`に結果を記録する。

| `status` | 内容 |
| --- | --- |
| `ok` | 取得できた |
| `failed` | 取得できなかった（`error_code`に理由。例：`timeout`、`http_429`、記録中に取得できなかった場合の`not_fetched_during_recording`）。失敗は3回まで再試行する |
| `no_location` | 位置サンプルがなかったため、取得していない |

- 天気の取得に失敗しても、記録の開始・終了やJourneyの作成は止めない。
- 天気の取得は、v2以降の同意で記録したセッションに限って行う。

**観測時刻と測位時刻の差の扱い**：観測時刻（`dt`）と、使った位置サンプルの測位時刻（`location_sampled_at`）の差の分布を記録・報告し、差が60分を超えるものは参考値として扱う。実データを見て最終決定する。

## 2.10 データ管理

- 位置ログ、聴取履歴、Journey、気分、移動手段、天気は、本人だけが閲覧できるように管理する（SupabaseのRow Level Securityと、サーバーAPIでの所有者確認）。
- 気分・移動手段・天気などのデータは、Recording Sessionの削除に連動して削除される（`ON DELETE CASCADE`）。そのため、2.2節の削除スクリプトで漏れなく削除できる。

TODO（加藤確認）：データの保存期間（同意文では2027年3月31日まで）と、Supabaseのバックアップ保持期間に関する記述をここに加えるか。

---

# 3. Results

> **注記**：本番のデータ収集前のため、数値や傾向はまだ記載しない。見出しは仮のものである。TODO（加藤確認）：見出しの構成。

## 3.1 データ収集の概要（参加者数・Journey数・記録期間）

データ収集中。

## 3.2 データの品質（GPSの取得状況・結合結果の内訳・欠測）

データ収集中。

## 3.3 移動手段と音楽聴取

データ収集中。

## 3.4 気分と音楽聴取

データ収集中。

## 3.5 天気と音楽聴取

データ収集中。

---

# 4. Discussion

> **注記**：4章・5章は構想発表時点（2026年10月）の記述のままであり、2章の改稿内容（移動手段・気分の実装、同意v2など）をまだ反映していない。例：4.4節の「移動手段を区別するか決める必要がある」は、移動手段の記録を実装したため更新が必要。TODO（加藤確認）：4章・5章の改稿。

## 4.1 Journeyを研究の中心とする理由

Spotは1曲と1地点を組み合わせるため、場所カテゴリごとの比較や地図上での共有に適している。

一方、実際の音楽体験では、1曲を聴いている間にも利用者は移動し、場所が変化する場合がある。曲を代表地点1つに結びつけると、以下の情報が失われる。

- どこからどこへ移動していたか
- 曲の途中で場所がどのように変化したか
- 前後にどの曲を聴いていたか
- 移動中か滞在中か
- 場所の切り替わりと曲の切り替わりの関係

Journeyでは、位置と音楽の連続性を保持することで、音楽を伴う移動体験を時空間的なデータとして扱える。

そのため本研究では、Journeyを研究・可視化の中心とし、SpotをJourneyから切り出せる比較・共有単位として位置付ける。

## 4.2 Spotの存在意義

SpotはJourneyより情報量が少ないが、単なる簡略版ではない。

Spotには、主に以下の意義がある。

### 1. 参加しやすさ

Journeyでは、記録開始、移動、記録終了、内容確認という操作が必要になる。

Spotをその場で直接作成できれば、長時間の位置記録を行いたくない利用者や、移動ではなく特定の場所で音楽を聴いている利用者も参加できる。

### 2. 比較しやすさ

Journeyは時間、距離、曲数が異なるため、そのまま単純比較することが難しい。

Journey内の楽曲をSpotとして切り出すことで、共通の「1曲＋1地点」という形式で場所カテゴリ別の比較や集計ができる。

### 3. 公開しやすさ

Journeyの経路全体には、自宅、大学、勤務先などを推測できる情報が含まれる可能性がある。

非公開のJourneyから、ユーザーが選んだ曲とぼかした代表地点だけをSpotとして公開することで、移動履歴全体を公開せずに音楽体験を共有できる。

つまり、Journeyが研究の深さを担い、Spotが参加しやすさ、比較しやすさ、公開しやすさを担う。

## 4.3 現時点で得られたこと

Last.fmの確定Scrobbleが持つ再生開始時刻と、独立して記録した位置情報を時刻で結合する方式は、Journeyを生成するための基礎として利用できる見通しが得られた。

ゼミ論版では、再生中の曲を検出した時点で現在地を1回取得していた。そのため、再生開始地点ではなく、検出時点の位置が保存される可能性があった。

卒論版では、音楽と位置を独立した時系列として保持することで、曲が再生されていた区間と、その間の位置変化を後から扱える。

また、結合結果へ `matched`、`partial`、`unmatched`などの状態を残すことで、研究分析時に信頼度の低いデータを識別できる。

## 4.4 現在の課題

現在の主な課題は以下のとおりである。

- スマートフォンのHTTPS環境で連続位置取得を検証できていない。
- モバイルブラウザのバックグラウンド時や画面ロック時の挙動が未確認である。
- Journeyの開始・終了を利用者の操作に任せるか、自動判定を取り入れるか検討が必要である。
- 徒歩、電車、自転車などの移動手段を区別するか決める必要がある。
- 滞在と通過をどのように判定するか検討が必要である。
- MusicBrainzから楽曲時間やタグを安定して取得できるか検証が必要である。
- 結合処理（`joinScrobblesWithLocations`）・`join_results`保存までは実装したが、その結果を用いたJourney本体（経路・曲順）の生成処理が未実装である。
- Last.fmアカウント連携情報（`music_accounts`）の保存処理が未実装である。
- Spot関連テーブルとAPIが未実装であり、正確な経路・位置と公開情報を分離する仕組みも未実装である。
- Journey同士を比較する分析指標を具体化する必要がある。
- 研究で収集するJourney数、参加者数、期間、同意方法を確定する必要がある。
- Journeyを記録する参加者の操作負担を評価する必要がある。

## 4.5 研究上の限界とリスク

Journey中心の研究はSpot中心の研究よりも情報量が多く、移動と音楽の関係を深く扱える可能性がある。

一方で、以下のリスクがある。

- 位置情報の連続取得がモバイルブラウザ上で安定しない可能性
- バッテリー消費や操作負担によって参加者が継続利用しない可能性
- Journeyごとの長さや曲数が異なり、比較方法が複雑になる可能性
- 十分なJourney数を収集できない可能性
- 正確な経路を扱うことによるプライバシー上のリスク
- Last.fmで取得した曲（2026年12月より前の記録）では、曲区間の終了時刻の推定に楽曲の長さ（duration）を使っていないこと（2.4節）。曲区間は「次の曲の再生開始まで」と見なしている。そのため、曲が終わった後の一時停止や無音の時間も前の曲の区間に含まれ、実際の再生時間より長くなる場合がある。
- 同じくLast.fmで取得した曲のうち、次の曲がない曲（Journeyの最後の曲）や、次の曲まで30分を超える曲の区間は、実際の再生時間と関係なく一律に「再生開始から5分」としていること。最後の曲の区間はJourneyの終了時刻で打ち切られないため、記録終了後の時間まで延びる場合がある（記録終了後は位置サンプルがないため、その部分には位置が対応しない）。
- ListenBrainz（Spotify連携）では、30秒程度で飛ばした曲は記録されないこと。そのため、短時間で飛ばした曲は分析に現れず、曲の切り替わりの回数は実際より少なくなる。
- ListenBrainzへの反映が再生から約1.5時間遅れること。記録直後には曲が揃っておらず、参加者が後から「曲を再取得」を行わない場合、曲が欠けたままになりうる。
- Spotify連携の曲で再生時間が取得できない場合、開始時刻が分からず、位置と結びつけられないこと（件数は結果画面と`start_time_method = unknown_start`で把握できる）。
- 開始時刻を「再生終了時刻−曲の長さ」で求めているため、曲の途中で一時停止した場合や、曲の途中から再生した場合には、実際の開始時刻とずれること。TODO（加藤確認）：一時停止を含む再生でのずれを実データで確認するかどうか。
- ListenBrainzの再生履歴はListenBrainz上で公開されるため、参加者の負担・参加しやすさに影響しうること。

そのため、研究の中心はJourneyとしながらも、Spotによる簡易参加と曲単位の分析を最低保証ラインとして残す。

---

# 5. Conclusion

## 5.1 最終ゴール

卒業論文の最終ゴールは、以下の3点である。

### 1. Journeyを記録・可視化できるプロトタイプの開発

最低限、以下の機能を持つWebアプリケーションを完成させる。

- ユーザー認証
- Last.fmアカウント連携
- Recording Sessionの開始・終了
- 位置ログの保存
- Last.fm Scrobbleの取得
- 位置ログとScrobbleの時刻結合
- Journeyの生成
- 移動経路と曲順の地図表示
- Journeyの開始・途中・終了の確認
- Journeyの公開範囲設定
- 正確な経路と公開用情報の分離

### 2. Spotによる参加・比較・共有機能の実装

最低限、以下のSpot機能を実装する。

- 現在再生中の曲と現在地からSpotを作成
- Journey内の曲からSpot候補を生成
- ユーザーによる曲と場所の確認
- 公開位置のぼかし
- 地図上でのSpot表示
- 他ユーザーの公開Spotの閲覧
- Spotの作成方法の記録

いいね、コメント、フォローなどの一般的なSNS機能は、研究上の必要性と開発状況を踏まえて優先度を判断する。

### 3. 移動と音楽の関係の分析

収集したJourneyとSpotを用いて、以下を分析する。

- 場所カテゴリの変化と音楽の変化
- Journeyの開始・途中・終了における音楽の特徴
- 移動中と滞在中の違い
- Spot単位の場所カテゴリ別比較
- その場で作成されたSpotとJourneyから作成されたSpotの違い
- JourneyからSpotへ単純化することで失われる情報

## 5.2 最低保証ライン

Journey中心の研究は、位置情報の連続取得やデータ収集に失敗するリスクがある。

そのため、卒論としての最低保証ラインを以下のように設定する。

1. Last.fmの確定Scrobbleを取得できる。
2. 位置ログとScrobbleを時刻で結合できる。
3. 記録セッションをJourneyとして保存・可視化できる。
4. Journey内の曲からSpotを生成できる。
5. Spot単位で場所カテゴリ別の比較ができる。

Journeyの高度な共有機能、移動手段の自動判定、いいね・コメントなどは必須条件に含めない。

## 5.3 今後の作業

### 2026年8月（完了）

- 曲区間を半開区間に変更
- Last.fmの安定したイベントキーを追加
- 不正時刻・座標などの入力検証を追加
- 自動テストを追加
- Journey中心のREADMEと研究計画を確定
- 卒論用GitHubリポジトリへpush
- JourneyとSpotを含むER図を確定
- Supabaseのデータベース設計を確定

### 2026年9月

- [x] Supabaseプロジェクト作成
- [x] Migration作成
- [x] Supabase Auth実装
- [x] Row Level Security設定
- [x] Recording SessionとJourneyの作成・取得・一覧API実装
- [x] Recording Session終了API（`PATCH /api/recording-sessions/[id]`）実装
- [x] 位置ログ書き込みAPI（`POST /api/location-samples`）実装
- [x] Last.fm Scrobble取得・保存API（`POST /api/recording-sessions/[id]/scrobbles`）実装
- [x] 結合処理・join_results保存API（`POST /api/journeys/[id]/join`、`join_runs`テーブル追加）実装
- [ ] LICENSEと参考文献Issueを整備
- [ ] Last.fmアカウント連携情報（`music_accounts`）の保存

### 2026年10月（次のステップ）

- [x] MapLibreによるJourneyの経路表示（`GET /api/journeys/[id]/map-data`、`/dev/journey-map/[id]`）
- [x] Journey内の曲区間・曲順表示（地図上のPopup・曲区間テーブル）
- [ ] `join_results`を用いたJourney本体（経路・曲順）の生成
- [ ] JourneyからSpotを作成する画面
- [ ] その場でSpotを作成する機能
- [ ] 正確な経路・位置と公開情報の分離
- [ ] HTTPS環境へデプロイ
- [ ] スマートフォンで位置取得を再検証

### 2026年11月

- 実GPSとLast.fmを使ったJourney生成検証
- 中間発表
- UIと時系列結合条件の改善
- 滞在・通過・移動状況の判定方法を検討
- 小規模な試験運用
- 研究同意とデータ管理方法の確定

### 2026年12月

- JourneyとSpotのデータ収集
- 場所カテゴリと移動状況の付与
- 集計・分析
- Advent Calendarで進捗報告
- ResultsとDiscussionの作成

### 2027年1月

- 分析結果の整理
- README本文を最終版へ更新
- 論文・制作物の最終調整
- GitHub Pagesの公開
- 卒業論文の提出

## 5.4 次の作業

時系列結合ロジックの修正、GitHubへのpush、Supabaseによるスキーマ・認証・RLSの実装、位置ログ・Scrobbleの書き込みAPIの実装、結合処理・`join_results`保存API（`POST /api/journeys/[id]/join`）の実装までは完了した。

次に着手するのは、以下の点である（次のステップ）。

1. MapLibreによるJourneyの経路・曲区間表示に着手する。
2. `join_results`を用いてJourney本体（経路・曲順）を生成するサーバー処理を実装する。

---

# 付録

## 付録A 構想発表時点のMethod（計画・未実装の内容を含む）

> 2026年12月の改稿で、本文の2章を実装済みの内容に限定したため、それ以前の2章を節番号に「A-」を付けてそのまま移した。TODO（加藤確認）：本文へ戻す節、削除する節の判断。

### A-2.1 システム概要

Music Walk Mapは、音楽視聴履歴、位置情報、Journey、Spotを組み合わせたWebアプリケーションとして開発する。

想定する主要技術は以下のとおりである。

- Next.js
- React
- TypeScript
- Last.fm API
- MusicBrainz API
- Geolocation API
- Supabase
- PostgreSQL
- MapLibre GL JS
- OpenFreeMap（ベクタータイル）
- OpenStreetMap

開発にはCodexなどのLLMを活用する。ただし、生成されたコードは技術検証、自動テスト、コードレビューを行った上で採用する。

### A-2.2 データ構造の基本方針

本研究では、データを以下の3段階に分けて扱う。

| 概念 | 役割 |
| --- | --- |
| Recording Session | 位置情報と音楽履歴を収集する単位 |
| Journey | 1回の移動全体を表す研究・可視化単位 |
| Spot | 1曲と1地点を表す比較・共有単位 |

Recording Sessionでは、位置ログと音楽視聴履歴を非公開の時系列データとして収集する。

Journeyでは、Recording Sessionから得られた移動経路、曲の再生順序、曲ごとの推定区間をまとめ、1回の移動体験として扱う。

Spotでは、Journey内の1曲と代表地点を切り出すか、現在再生中の曲と現在地から直接作成する。

この構造により、Journeyの連続性を保持しながら、Spot単位での比較・集計・共有も可能にする。

### A-2.3 音楽データの取得

卒論版では、音楽視聴履歴の主要な取得元としてLast.fmを利用する。

SpotifyやApple Musicなどで再生された音楽をLast.fmへScrobbleし、Last.fm APIの `user.getRecentTracks` を通じて視聴履歴を取得する。

Last.fmから取得されるデータは、次の2種類に分けて扱う。

- `nowplaying=true`を持つ再生中の曲
- 再生開始時刻を持つ確定Scrobble

再生中の曲は、Spotをその場で直接作成する際の候補表示に使用する。

Recording Session、Journey、研究用データには、再生開始時刻が確定したScrobbleを使用する。

MusicBrainzは、曲の識別情報、楽曲時間、タグなどのメタデータを補完するために利用する予定である。

### A-2.4 Recording Session

Recording Sessionは、Journeyの元となる生データを収集する単位である。

想定する処理は以下のとおりである。

1. ユーザーが記録を開始する。
2. Geolocation APIを利用して位置情報を継続的に取得する。
3. 記録中の時刻、緯度・経度、測位精度などを位置サンプルとして保存する。
4. ユーザーが記録を終了する。
5. セッション時間帯に対応するLast.fmの確定Scrobbleを取得する。
6. 位置ログとScrobbleを時刻によって結合する。

位置情報と音楽履歴は、取得時点では独立して保存する。

### A-2.5 Journey

Journeyは、1回のRecording Sessionで得られた移動経路と複数の曲を、一連の音楽体験として表す研究・可視化の基本単位である。

Journeyには、以下の情報を含める予定である。

- セッションの開始・終了時刻
- 移動経路
- 位置サンプル
- 聴いた曲の一覧
- 曲の再生順序
- 各曲の推定再生区間
- 各曲に対応する代表地点
- 移動距離
- 記録時間
- 場所カテゴリの変化
- 必要に応じて移動状態や滞在区間

Journeyを利用することで、1曲を1地点に単純化するだけでなく、場所の変化と音楽の変化を連続的に観察できる。

Journeyは研究上の基本単位とするが、正確な経路を常に公開するとは限らない。非公開の研究用Journey、本人だけが閲覧できるJourney、公開範囲を調整したJourneyを分けて扱う予定である。

### A-2.6 Spot

Spotは、1曲と1地点を組み合わせた比較・共有単位である。

Spotの主な役割は以下の3点である。

1. Journeyを記録しない利用者でも手軽に参加できる投稿単位
2. Journey内の楽曲を曲単位で比較・集計する分析単位
3. 非公開の経路や位置ログから、公開可能な情報だけを切り出す共有単位

Spotは地図上では1つのピンとして表示する予定である。

Spotには、以下の2つの作成方法を用意する。

#### A-2.6.1 その場で作成

ユーザーが現在聴いている曲と現在地から、Journeyを記録せずにSpotを作成する。

想定する処理は以下のとおりである。

1. Last.fmから現在再生中の曲を取得する。
2. 投稿操作を行った時点の現在地を取得する。
3. ユーザーが曲と公開場所を確認する。
4. Spotとして地図上へ投稿する。

この方法で記録されるのは、曲の再生開始地点ではなく、ユーザーが「今ここでこの曲を共有したい」と判断した時点の場所である。

このSpotは、VGIにおける能動的な情報提供に近い。

#### A-2.6.2 Journeyから作成

Journey内の曲から、1曲と代表地点を選び、Spotとして切り出す。

想定する処理は以下のとおりである。

1. Recording SessionからJourneyを生成する。
2. Journey内の曲ごとに代表地点の候補を生成する。
3. ユーザーが公開する曲を選ぶ。
4. 正確な位置と公開位置を確認・調整する。
5. Spotとして地図上へ投稿する。

Journey内で聴いたすべての曲を自動公開するのではなく、ユーザーが選択した曲だけをSpotとして公開する。

内部データでは、Spotの作成方法を区別する属性を保持する予定である。

```text
instant
journey
```

### A-2.7 時系列結合アルゴリズム

Last.fmの確定Scrobbleが持つ再生開始時刻を、曲区間の開始時刻として利用する。

曲の終了時刻は、以下を組み合わせて推定する。

- 次の曲の再生開始時刻
- MusicBrainzなどから得られる楽曲時間
- 楽曲時間が取得できない場合の暫定時間

曲区間内に複数の位置サンプルが存在する場合は、区間の中間時刻に最も近い位置サンプルを代表地点として選択する。

位置サンプルは緯度・経度の平均値ではなく、実際に取得された座標を使用する。

曲区間は、開始時刻を含み、終了時刻を含まない半開区間として扱う予定である。

```text
[startedAt, estimatedEndedAt)
```

結合結果は、位置データの状態に応じて以下に分類する。

| 状態 | 内容 |
| --- | --- |
| `matched` | 曲区間内に位置サンプルが存在する |
| `partial` | 曲区間外だが、許容時間内に位置サンプルが存在する |
| `unmatched` | 対応可能な位置サンプルが存在しない |
| `pending` | Last.fmの確定Scrobbleを待っている |

この結合結果は、Journey内の曲区間表示とSpot候補生成の両方に利用する。

### A-2.8 場所・移動状況の付与

位置ログには、OpenStreetMapなどの地理データを用いて場所カテゴリを付与する予定である。

想定するカテゴリは以下のとおりである。

- 駅・公共交通施設
- 大学・学校
- 公園・緑地
- 商業地
- 住宅地
- 道路・歩道
- その他の公共空間

また、位置サンプルの時刻、距離、速度などから、以下のような移動状況の分類も検討する。

- 移動中
- 一時停止
- 一定時間の滞在
- Journeyの開始付近
- Journeyの途中
- Journeyの終了付近

場所カテゴリや移動状況の判定方法は、技術検証と収集データを踏まえて確定する。

### A-2.9 分析方法

Journey単位とSpot単位の2段階で分析を行う予定である。

#### A-2.9.1 Journey単位の分析

Journeyでは、移動の連続性を保持したまま、以下を分析する。

- Journeyの開始・途中・終了における音楽の変化
- 場所カテゴリが切り替わる前後での音楽タグの変化
- 移動中と滞在中の音楽の違い
- 曲の切り替わりと場所・移動状態の切り替わりの関係
- Journeyの時間、距離、曲数の違い
- 同じユーザーにおけるJourney間の違い
- ユーザー間のJourneyの違い

#### A-2.9.2 Spot単位の分析

Spotでは、1曲と1地点という共通形式を用いて、以下を比較する。

- 場所カテゴリごとの曲数
- アーティスト
- 音楽タグ・ジャンル
- 再生時間帯
- Spotの作成方法（`instant` / `journey`）
- その場で作成されたSpotとJourneyから作成されたSpotの違い

Spot単位の分析は比較・集計に適している一方で、元の移動の連続性を失う。そのため、Journey単位の分析と組み合わせて解釈する。

### A-2.10 データベース設計

Supabase上では、音楽、位置、Journey、Spotを単一テーブルにまとめず、役割ごとに分離する。

Migration（`supabase/migrations/20260926000000_initial_schema.sql`）として実装済みのテーブルは以下のとおりである。

- `profiles`
- `music_accounts`
- `tracks`
- `track_external_ids`
- `recording_sessions`
- `location_samples`
- `listening_events`
- `journeys`
- `join_runs`
- `join_results`
- `research_consents`

Spot関連（`spots`、`spot_tracks`、`spot_exact_locations`、`spot_locations`、`places`）と`likes`、`track_tags`は、Spot実装に合わせて後続のMigrationで追加する予定である。

Last.fmの同一Scrobbleを重複保存しないため、`listening_events.external_event_key`として、ユーザーID、音楽サービス、再生開始時刻（UNIX秒）、アーティスト名、曲名の正規化JSON配列からハッシュ生成した安定した外部イベントキーを実装した。

### A-2.11 プライバシー

位置情報や移動経路は、個人の生活圏や行動を推測できる情報である。

特にJourneyは、Spotよりも情報量が多く、自宅、大学、勤務先、日常的な移動経路などを推測される危険が高い。

そのため、以下の方針を採用する予定である。

- 正確な位置ログと経路は非公開データとして保存する。
- Journeyは初期状態では非公開または本人限定とする。
- Journeyを公開する場合は、開始地点・終了地点の削除や経路の単純化を検討する。
- Spot公開時には、座標をぼかす、または「〇〇駅付近」などの場所表現へ変換する。
- Journeyからすべての曲を自動公開せず、ユーザーが選択した曲だけをSpotとして公開する。
- ユーザーが公開前に曲、場所、経路、公開範囲を確認できるようにする。
- SupabaseのRow Level Securityを利用し、ユーザーが自身の非公開データのみを操作できるようにする。
- 研究利用を行う場合は、研究同意、保存期間、利用範囲、削除方法を明示する。

## 付録B 開発記録（2026年10月時点の進捗と技術検証）

> 3章（Results）を研究結果の章とするため、それ以前の3章（開発の進捗と技術検証の記録）を節番号に「B-」を付けてそのまま移した。表中の状態は2026年10月時点のものであり、その後の実装は反映していない。TODO（加藤確認）：最終版での扱い（残す・要約する・削除する）。

### B-3.1 現時点の進捗（2026年10月）

2026年8月の構想発表以降、時系列結合ロジックの残課題を修正し、Supabaseによる永続化・ユーザー認証・位置ログ保存API・Last.fm Scrobble保存APIを実装した。

| 項目 | 状態 | 内容 |
| --- | --- | --- |
| 新規卒論用プロジェクト | 完了 | ゼミ論リポジトリとは分離したNext.jsプロジェクトを作成 |
| Last.fm API取得検証 | 完了 | 再生中の曲と確定Scrobbleを取得・区別 |
| Last.fmログ出力 | 完了 | JSON・CSVで取得結果を保存可能 |
| 連続位置取得ページ | 実装済み | `watchPosition()`による検証ページを作成 |
| スマートフォン実機検証 | 保留 | HTTPS環境の準備後に再検証予定 |
| Scrobble・位置ログ結合 | 完了 | 半開区間化、安定した外部イベントキー、入力検証まで実装 |
| Fixture検証 | 完了 | 正常系、位置不足、同曲連続、日付またぎ、重複位置IDなどを検証 |
| 自動テスト | 成功 | 結合ロジック・Last.fmクライアント・位置ログ冪等性のテストが成功 |
| Supabaseスキーマ・Migration | 完了 | `profiles`〜`research_consents`の10テーブルに加え、`join_results`の`end_method`整合、`location_samples`への`client_sample_id`追加、`join_runs`テーブル追加を実装 |
| ユーザー認証・RLS | 実装済み | Supabase Auth（メール認証、Cookieセッション）と全テーブルのRow Level Securityを実装 |
| Recording Sessionの永続化・終了処理 | 実装済み | 作成・取得・一覧に加え、`PATCH /api/recording-sessions/[id]`によるセッション終了を実装 |
| GPS保存（位置ログ保存API） | 完了 | `POST /api/location-samples`によるバッチ保存・`client_sample_id`での重複排除を実装 |
| Scrobble取得・保存 | 完了 | `POST /api/recording-sessions/[id]/scrobbles`でセッション時間帯の確定Scrobbleを取得し、`tracks`・`listening_events`へ保存 |
| 結合処理・join_results保存 | 完了 | `POST /api/journeys/[id]/join`で`joinScrobblesWithLocations`を実行し、実行条件を`join_runs`、結合結果を`join_results`へ保存 |
| Journey生成（時系列結合→Journey） | 中核ロジック検証中 | 結合処理・join_results保存までは実装済みだが、結合結果を用いたJourney本体（経路・曲順）の生成は未実装 |
| フィールド検証用UI（`/dev/journey-recorder`） | 実装済み | 記録開始・終了のワンタップ操作で、GPS保存・Scrobble取得・Journey作成・結合処理までを連続実行する開発用ページを実装 |
| Journey地図表示 | 実装済み | `GET /api/journeys/[id]/map-data`でGPSトラック・曲区間をGeoJSON化し、`/dev/journey-map/[id]`でMapLibre GL JSによる地図表示・曲区間ごとのPopup表示まで実装 |
| Spot（その場で作成） | 未実装 | 現在再生中の曲と現在地から作成する機能 |
| Spot（Journeyから作成） | 中核ロジック検証中 | 曲ごとの代表地点候補を生成可能、DBテーブルは未実装 |
| Last.fmアカウント連携の保存 | 未実装 | `music_accounts`テーブルは存在するが、保存処理は未実装 |
| 複数ユーザーでの共有 | 未実装 | JourneyとSpotの公開範囲を含めて設計予定 |
| 場所・移動状況の分析 | 未実装 | データ収集後に実施予定 |

### B-3.2 Last.fm取得検証

検証用ページ `/dev/lastfm-test` を実装した。

このページでは、Last.fm APIを15秒間隔で取得し、以下を記録できる。

- API取得時刻
- 現在再生中の曲
- 確定Scrobble
- 再生開始時刻
- ページの表示状態
- APIエラー
- JSON・CSV形式の検証ログ

通常再生、短時間でのスキップ、一定時間再生後のスキップ、同じ曲の連続再生、一時停止と再開について検証を行い、Last.fmを卒論版の音楽履歴取得元として利用できる見通しを得た。

### B-3.3 位置情報取得検証

検証用ページ `/dev/location-test` を実装した。

このページでは、Geolocation APIの `watchPosition()` を利用し、以下を記録できる。

- 緯度・経度
- 測位時刻
- GPS精度
- 速度
- 方角
- 高度
- 取得間隔
- ページの表示状態
- JSON・CSV形式のログ

ただし、スマートフォンからLAN内のHTTP開発サーバへアクセスした場合、ブラウザのセキュリティ制約によって位置情報を取得できなかった。

Cloudflare TunnelによるHTTPS化も試みたが、ネットワーク環境に依存する問題が発生したため、スマートフォン実機での継続取得検証は一時保留している。

### B-3.4 時系列結合検証

検証用ページ `/dev/timeline-join-test` を実装した。

実際のGPSログを待たずに、ダミー位置ログとLast.fmの確定Scrobbleを時刻で結合する純粋関数を作成した。

```ts
joinScrobblesWithLocations(
  scrobbles,
  locationSamples,
  config,
)
```

結合ロジックはReactやブラウザAPIから分離されており、将来、入力を実際のGPSログやSupabaseのデータへ差し替えられる。

現在までに以下のケースを検証している。

- 正常に曲と位置が結合できるケース
- 曲区間内の位置が不足するケース
- 対応する位置が存在しないケース
- 同じ曲を連続再生するケース
- 入力データの順番が乱れているケース
- 曲の長さが不明なケース
- 曲間に長い空白があるケース
- UTC上で日付をまたぐケース

このロジックは、当初は曲ごとのSpot候補を生成する目的で検証したが、Journey内で曲の時間的・空間的な区間を表現する基盤としても利用できる。

構想発表時点で残っていた以下の3点も修正済みである。

- 曲区間を半開区間 `[startedAt, estimatedEndedAt)` とし、境界時刻にある位置サンプルの二重所属を防止した。
- Last.fmの同一Scrobbleを再取得後も識別できる、安定した外部イベントキー（`user_id`・`provider`・`unix時刻`・アーティスト名・曲名から生成）を実装した（`src/lib/timeline-join/lastfm-external-event-key.ts`）。
- 不正な時刻・座標・曲時間・同一開始時刻などを弾く入力検証を追加した（`src/lib/timeline-join/validation.ts`）。

### B-3.5 Supabaseによる永続化・認証

Supabaseプロジェクトを作成し、以下を実装した。

- `supabase/migrations/20260926000000_initial_schema.sql`：`profiles`、`music_accounts`、`tracks`、`track_external_ids`、`recording_sessions`、`location_samples`、`listening_events`、`journeys`、`join_results`、`research_consents`の10テーブルと、全テーブルへのRow Level Security（本人のみアクセス可能）を定義するMigration。
- `supabase/migrations/20260929000000_align_join_results_end_methods.sql`：`join_results`の`end_method`をRecording Sessionの終了方法と整合させるMigration。
- `supabase/migrations/20260929010000_location_samples_client_sample_id.sql`：`location_samples`にクライアント側で採番した`client_sample_id`を追加し、再送時の重複保存を防止するMigration。
- `supabase/migrations/20261022000000_add_join_runs.sql`：`join_runs`テーブルを追加し、`join_results`を1件の結合実行（`join_run_id`）に紐づけ直すMigration。`algorithm_version`・`config_snapshot`は`join_results`から`join_runs`側（`algorithm_version`・`algorithm_config`）へ集約した。
- `/auth`：Supabase Authによるメールアドレス・パスワードでのサインアップ／サインイン、Cookieベースのセッション管理、確認メール経由のコールバック処理（`src/app/auth/callback/route.ts`）。本番はメール確認をオフにしているため、登録するとそのままログインし、確認メールとコールバックは使われない（確認メールをオンにした場合に備えて残している）。
- Recording SessionとJourneyの作成・取得・一覧を行うAPIルート（`src/app/api/recording-sessions`、`src/app/api/journeys`）と、対応するDBアクセス関数（`src/lib/recording-sessions`、`src/lib/journeys`）。
- `PATCH /api/recording-sessions/[id]`：記録中のRecording Sessionを終了状態へ更新するAPI。
- `POST /api/location-samples`：位置ログをバッチ保存するAPI。`client_sample_id`により同一サンプルの重複保存を防止する（`src/lib/location-samples`）。
- `POST /api/recording-sessions/[id]/scrobbles`：終了済みRecording Sessionの時間帯に対応するLast.fmの確定Scrobbleを取得し、`tracks`・`track_external_ids`・`listening_events`へ保存するAPI（`src/lib/lastfm`、`src/lib/tracks`、`src/lib/listening-events`）。
- `POST /api/journeys/[id]/join`：対象Journeyのセッションに紐づく確定Scrobble（`listening_events`）と位置ログ（`location_samples`）を取得し、`joinScrobblesWithLocations`で時刻結合した結果を保存するAPI。1回の実行条件（アルゴリズムバージョン・設定）を`join_runs`へ、曲ごとの結合結果を`join_run_id`で紐づけて`join_results`へ保存する（`src/lib/join-runs`、`src/lib/join-results`）。

現時点では、`join_results`を用いたJourney本体（経路・曲順）の生成、Last.fmアカウント連携（`music_accounts`）の保存は未実装であり、Spot関連のテーブルもMigrationにまだ含めていない。

### B-3.6 Journey地図表示

Journeyの移動経路と曲区間を地図上で確認できる検証ページ`/dev/journey-map/[id]`を実装した。

- `GET /api/journeys/[id]/map-data`：対象Journeyの`location_samples`と最新の`join_run`・`join_results`から、GPSトラックと曲区間をGeoJSONとして生成するAPI。位置サンプルの時刻差が60秒以上空いている箇所でGPSトラックを複数系列に分割し、孤立した単一点の系列は除外する。
- `/dev/journey-map/[id]`：MapLibre GL JSでGPSトラック（線）と曲区間（線・点、`matchStatus`で色分け）を表示するページ。曲区間一覧テーブルも併設する。

実装過程で生じた問題と対応は以下のとおりである。

- maplibre-gl v6はWorkerを`import.meta.url`相対パスで解決するが、Turbopackはこれを正しく配信できず、Worker読み込みエラーが発生した。`maplibre-gl/dist/maplibre-gl-worker.mjs`をpostinstallスクリプトで`public/`へコピーし、静的アセットとして配信することで解決した。
- `tile.openstreetmap.org`のOSMラスタータイルはVercelデプロイ先からのリクエストにCORSヘッダーを返さず、本番環境でタイルが読み込めなかった。CORS対応済みのOpenFreeMapベクタースタイル（`https://tiles.openfreemap.org/styles/liberty`）へ切り替えた。
- MapLibreのレイヤー単位イベントは、実際にフィーチャーが描画されているピクセルでしか発火しない。線幅4px・円半径6pxの表示用レイヤーではヒット領域が実質2px程度しかなくクリックできなかったため、同じソース上に透明な当たり判定用レイヤー（線幅20px・円半径14px）を追加し、クリック・ホバーのイベントハンドラをそちらに付け替えて解決した。

---

# リポジトリ内の技術検証ページ・機能

| URL | 内容 |
| --- | --- |
| `/dev/lastfm-test` | Last.fmの再生中情報・確定Scrobble取得検証。**Last.fm APIのPro必須化（2026年12月1日）により現在は動作しない** |
| `/dev/location-test` | Geolocation APIによる連続位置取得検証 |
| `/dev/timeline-join-test` | Scrobbleと位置ログの時刻結合検証。Fixtureモードは動作する。**Live Last.fmモードは、Last.fm APIのPro必須化（2026年12月1日）により現在は動作しない** |
| `/dev/journey-recorder` | 記録開始・終了のワンタップ操作で、GPS保存・Scrobble取得・Journey作成・結合処理までを一気通貫で実行するフィールド検証用UI |
| `/dev/journey-map/[id]` | MapLibre GL JS（OpenFreeMapベクタータイル）によるGPSトラック・曲区間の地図表示。曲区間はクリック・ホバーでPopup表示、一覧テーブルも併設 |
| `/auth` | Supabase Authによるサインアップ・サインイン |
| `/journey/[id]/transport` | 移動手段の事後修正。曲一覧（再生開始時刻つき）と移動手段で色分けした軌跡を並べ、乗り換えた曲から区間の境界を決める（v2以降の同意で記録したJourneyのみ） |
| `/settings/music` | ListenBrainzのユーザー名の登録（Spotify連携した再生履歴の取得元） |

各検証ページの詳しい手順は`docs/`配下に記載している。

| ドキュメント | 内容 |
| --- | --- |
| [docs/lastfm-validation.md](docs/lastfm-validation.md) | Last.fm視聴履歴検証の準備・手順 |
| [docs/location-validation.md](docs/location-validation.md) | スマートフォン位置情報・バックグラウンド挙動の検証手順 |
| [docs/timeline-join-validation.md](docs/timeline-join-validation.md) | Scrobble・位置ログ結合ロジックの検証手順と結合ルール |
| [docs/Music_Walk_Map_Claude_Implementation_Brief_2026-11-28.md](docs/Music_Walk_Map_Claude_Implementation_Brief_2026-11-28.md) | 卒論中間発表後の改善・実装仕様書（P0〜P4） |
| [docs/user-data-deletion-runbook.md](docs/user-data-deletion-runbook.md) | 同意撤回・データ削除の手順書 |

---

# 開発環境

```bash
pnpm install
cp .env.example .env.local
pnpm dev
```

必要な環境変数：

```env
# 2026年12月以降、新規の取り込みには使わない（Last.fmの既存データ用）
LASTFM_API_KEY=
# 天気（P2）の取得に使うOpenWeatherのAPIキー（サーバー専用）
OPENWEATHER_API_KEY=

NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=

# 同意バージョン。v2で気分・移動手段・天気、v3でListenBrainzからの取り込みを有効にする。未設定時はv1
RESEARCH_CONSENT_VERSION=
```

Supabaseのテーブル・RLSは `supabase/migrations/` 配下のSQLをファイル名順にSupabaseのSQL Editorで適用することで作成できる（migration履歴テーブルは使っていない）。適用後の検証SQLは `supabase/tests/` にある。

利用可能なコマンド：

```bash
pnpm dev
pnpm test
pnpm lint
pnpm typecheck
pnpm build
```

---

# データ出典

- **天気**：Weather data provided by [OpenWeather](https://openweathermap.org/)（https://openweathermap.org/）。OpenWeatherの無料プランのデータは[Open Database License（ODbL）](https://opendatacommons.org/licenses/odbl/)に基づいて提供される。OpenWeatherのFAQ（[Licensing and attribution](https://openweathermap.org/faq)）では、出典の一文、OpenWeatherのサイトへのリンク、OpenWeatherのロゴの表示が求められている。
  - **ライセンス**：データは[Open Database License（ODbL）](https://opendatacommons.org/licenses/odbl/)、APIなど（データ以外）は[Creative Commons Attribution-ShareAlike 4.0（CC BY-SA 4.0）](https://creativecommons.org/licenses/by-sa/4.0/)。
  - **出典表示の方法**：2026年12月3日に、OpenWeatherからメールで、「Weather data provided by OpenWeather」の一文、OpenWeatherのサイトへのリンク、OpenWeatherのロゴの表示で十分との回答を得た。あわせて、ロゴの公式ファイル（画面用RGB、明るい背景用と暗い背景用）の提供を受けた。
  - **ロゴ**：提供を受けたファイルを`public/openweather-logo.png`（明るい背景用）と`public/openweather-logo-negative.png`（暗い背景用）に置き、自サーバーから配信している（外部のURLから読み込むと参加者のIPアドレスが外部に送られるため）。ロゴの色・形・縦横比は変えず、周りの透明な余白も切り取らず、表示サイズだけCSSで調整している。アプリはライトモードのみのため、結果画面では明るい背景用のロゴを使っている。

---

# 参考資料

- [古橋研究室 卒論・ゼミ論ルール](https://github.com/furuhashilab/README/issues/5)
- [2025年度ゼミ論リポジトリ](https://github.com/furuhashilab/2025gsc_YudaiKato)
- [Last.fm API](https://www.last.fm/api)
- [ListenBrainz API](https://listenbrainz.readthedocs.io/en/latest/users/api/core.html)
- [OpenWeather Current Weather Data](https://openweathermap.org/current)
- [MusicBrainz API](https://musicbrainz.org/doc/MusicBrainz_API)
- [OpenStreetMap](https://www.openstreetmap.org/)
- [MapLibre GL JS](https://maplibre.org/maplibre-gl-js/docs/)
- [OpenFreeMap](https://openfreemap.org/)
- [Supabase Docs](https://supabase.com/docs)

参考文献・引用リストは、古橋研究室のルールに従い、本リポジトリの独立したIssueとして管理する予定である。

---

# License

本研究および本リポジトリのコンテンツは、原則としてCC BY 4.0で公開する。


