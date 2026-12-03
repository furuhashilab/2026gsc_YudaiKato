import { redirect } from "next/navigation";

import {
  ALLOWED_CONSENT_VERSIONS,
  CURRENT_RESEARCH_CONSENT_VERSION,
  getResearchConsentStatus,
  isAllowedConsentVersion,
} from "@/lib/research-consents";
import type { ConsentVersion } from "@/lib/research-consents";
import { requireAuthenticatedUser } from "@/lib/route-guards";
import { createSupabaseServiceRoleClient } from "@/lib/supabase/server-client.ts";

import { ConsentForm } from "./consent-form.tsx";

function ConsentTextV1() {
  return (
    <>
      <section>
        <h2>調査の目的</h2>
        <p>
          本調査は、移動中の位置情報の変化と、Last.fmに記録される音楽視聴履歴の関係を明らかにすることを目的とした卒業研究の一環です。
        </p>
      </section>

      <section>
        <h2>収集するデータ</h2>
        <ul>
          <li>記録中に取得する位置情報（緯度・経度、測位時刻、精度など）</li>
          <li>Last.fmに記録された確定済みの再生履歴（曲名、アーティスト名、再生開始時刻など）</li>
          <li>上記を時刻で結合した、移動と音楽聴取の記録（Journey）</li>
        </ul>
      </section>

      <section>
        <h2>データの取り扱い</h2>
        <ul>
          <li>収集したデータは本研究の分析目的以外には使用しません。</li>
          <li>個人を特定できる形で結果を公開することはありません。</li>
          <li>記録の開始・終了はご自身の操作で制御でき、参加はいつでも中断できます。</li>
          <li>同意の撤回・データ削除を希望する場合は研究担当者までご連絡ください。</li>
        </ul>
      </section>

      <section>
        <h2>任意参加について</h2>
        <p>
          本調査への参加は任意です。同意しない場合でもいかなる不利益も生じません。同意いただいた場合のみ、記録機能をご利用いただけます。
        </p>
      </section>
    </>
  );
}

function ConsentTextV2() {
  return (
    <>
      <section>
        <h2>研究の概要</h2>
        <p>
          本研究は、青山学院大学 地球社会共生学部 古橋研究室における卒業研究「Music Walk
          Map」の一環として、移動中の位置情報と、Last.fmに記録される音楽聴取履歴の関係を明らかにすることを目的としています。
        </p>
        <p>
          研究実施者：加藤祐大（青山学院大学 地球社会共生学部4年）
          <br />
          指導教員：古橋大地 教授
          <br />
          連絡先：aa123052@gs.gsc.aoyama.ac.jp
        </p>
      </section>

      <section>
        <h2>収集するデータ</h2>
        <ul>
          <li>位置情報：記録中に取得する緯度・経度、測位時刻、精度、速度など</li>
          <li>
            音楽聴取履歴：Last.fmに記録された確定済みの再生履歴（曲名、アーティスト名、再生開始時刻）と、連携のために登録いただいたLast.fmのユーザー名
          </li>
          <li>移動手段：記録中または記録後に、ご自身で選択する移動手段（徒歩・自転車・電車など）</li>
          <li>気分：記録の開始時・終了時、および記録後に曲ごとに、ご自身で選択する気分（任意回答）</li>
          <li>
            天気：記録の開始時・終了時の天気情報。取得のため、約1km単位に丸めた位置情報を外部の天気情報サービス（OpenWeather）へ送信します。正確な位置情報や氏名は送信しません。
          </li>
        </ul>
      </section>

      <section>
        <h2>リスクについて</h2>
        <p>
          位置情報の記録には、自宅や日常の行動パターンが推測されうるというリスクがあります。記録の開始・終了はご自身の操作で行えますので、記録したくない場所や時間帯では記録を行わないでください。
        </p>
      </section>

      <section>
        <h2>データの取り扱いと公開</h2>
        <ul>
          <li>収集したデータは本研究の目的以外には使用しません。</li>
          <li>データは研究実施者のみが扱い、他の参加者や第三者に公開することはありません。</li>
          <li>
            研究成果は卒業論文および学内外の発表で、統計的な集計や地図として示すことがあります。移動の軌跡を地図で示す場合は、出発地・到着地の周辺を除くなど、個人や居住地が特定されないよう加工します。
          </li>
          <li>データは保存期間：2027年3月31日まで保管し、その後削除します。</li>
        </ul>
      </section>

      <section>
        <h2>同意の撤回とデータの削除</h2>
        <p>
          同意はいつでも撤回できます。撤回すると、以降は新しい記録を開始できなくなります。撤回以前に記録されたデータは、撤回だけでは削除されません。データの削除を希望する場合は、上記の連絡先までご連絡ください。
        </p>
      </section>

      <section>
        <h2>任意参加について</h2>
        <p>
          本研究への参加は任意です。同意しない場合や撤回した場合でも、いかなる不利益も生じません。同意いただいた場合のみ、記録機能をご利用いただけます。
        </p>
      </section>
    </>
  );
}

function ConsentTextV3() {
  return (
    <>
      <section>
        <h2>研究の概要</h2>
        <p>
          本研究は、青山学院大学 地球社会共生学部 古橋研究室における卒業研究「Music Walk
          Map」の一環として、移動中の位置情報と、ListenBrainzに記録される音楽聴取履歴の関係を明らかにすることを目的としています。
        </p>
        <p>
          研究実施者：加藤祐大（青山学院大学 地球社会共生学部4年）
          <br />
          指導教員：古橋大地 教授
          <br />
          連絡先：aa123052@gs.gsc.aoyama.ac.jp
        </p>
      </section>

      <section>
        <h2>収集するデータ</h2>
        <ul>
          <li>位置情報：記録中に取得する緯度・経度、測位時刻、精度、速度など</li>
          <li>
            音楽聴取履歴：SpotifyをListenBrainzに連携していただき、ListenBrainzに記録された再生履歴のうち、記録の時間帯に再生した曲の情報（曲名、アーティスト名、アルバム名、再生時刻、曲の長さ、楽曲の識別子など）と、連携のために登録いただいたListenBrainzのユーザー名。再生履歴はListenBrainzの公開APIから取得します。
          </li>
          <li>移動手段：記録中または記録後に、ご自身で選択する移動手段（徒歩・自転車・電車など）</li>
          <li>気分：記録の開始時・終了時、および記録後に曲ごとに、ご自身で選択する気分（任意回答）</li>
          <li>
            天気：記録の開始時・終了時の天気情報。取得のため、約1km単位に丸めた位置情報を外部の天気情報サービス（OpenWeather）へ送信します。正確な位置情報や氏名は送信しません。
          </li>
        </ul>
      </section>

      <section>
        <h2>ListenBrainzの再生履歴の公開について</h2>
        <p>
          <strong>ListenBrainzに記録された再生履歴は、ListenBrainz上で誰でも閲覧できる状態で公開されます。</strong>
          これはListenBrainzというサービスの仕様であり、本研究が公開するものではありません。SpotifyをListenBrainzに連携すると、連携している間にSpotifyで再生した曲が、記録の時間帯に限らずListenBrainzのプロフィールに公開されます。公開されることを望まない場合は、本研究への参加を見送ってください。
        </p>
        <p>
          ListenBrainzとSpotifyの連携の解除や、ListenBrainz上の再生履歴の扱いは、ListenBrainzの設定・規約に従います。本研究の同意の撤回とは別の操作です。
        </p>
      </section>

      <section>
        <h2>リスクについて</h2>
        <p>
          位置情報の記録には、自宅や日常の行動パターンが推測されうるというリスクがあります。記録の開始・終了はご自身の操作で行えますので、記録したくない場所や時間帯では記録を行わないでください。また、ListenBrainzで公開される再生履歴（再生時刻を含む）と組み合わせることで、生活の時間帯などが推測されうる点にもご注意ください。
        </p>
      </section>

      <section>
        <h2>データの取り扱いと公開</h2>
        <ul>
          <li>収集したデータは本研究の目的以外には使用しません。</li>
          <li>
            本研究が収集・保存したデータ（位置情報、移動手段、気分、天気、および位置情報と結びつけた音楽聴取の記録）は研究実施者のみが扱い、他の参加者や第三者に公開することはありません。
          </li>
          <li>
            研究成果は卒業論文および学内外の発表で、統計的な集計や地図として示すことがあります。移動の軌跡を地図で示す場合は、出発地・到着地の周辺を除くなど、個人や居住地が特定されないよう加工します。
          </li>
          <li>データは保存期間：2027年3月31日まで保管し、その後削除します。</li>
        </ul>
      </section>

      <section>
        <h2>同意の撤回とデータの削除</h2>
        <p>
          同意はいつでも撤回できます。撤回すると、以降は新しい記録を開始できなくなります。撤回以前に記録されたデータは、撤回だけでは削除されません。データの削除を希望する場合は、上記の連絡先までご連絡ください。本研究のデータを削除しても、ListenBrainz上の再生履歴は削除されません。
        </p>
      </section>

      <section>
        <h2>任意参加について</h2>
        <p>
          本研究への参加は任意です。同意しない場合や撤回した場合でも、いかなる不利益も生じません。同意いただいた場合のみ、記録機能をご利用いただけます。
        </p>
      </section>
    </>
  );
}

/** 各版で追加・変更した内容（再同意を求めるときの説明に使う）。 */
const CONSENT_VERSION_CHANGES: Record<ConsentVersion, string | null> = {
  v1: null,
  v2: "気分・天気・移動手段に関する説明を追加しました",
  v3: "音楽聴取履歴の取得元をLast.fmからListenBrainz（Spotify連携）に変更し、ListenBrainzの再生履歴が公開されることを明記しました",
};

function changesSince(previous: string | undefined): string[] {
  const startIndex = previous && isAllowedConsentVersion(previous)
    ? ALLOWED_CONSENT_VERSIONS.indexOf(previous) + 1
    : 0;
  const endIndex = ALLOWED_CONSENT_VERSIONS.indexOf(CURRENT_RESEARCH_CONSENT_VERSION);
  return ALLOWED_CONSENT_VERSIONS.slice(startIndex, endIndex + 1)
    .map((version) => CONSENT_VERSION_CHANGES[version])
    .filter((change): change is string => change !== null);
}

export default async function ConsentPage() {
  const user = await requireAuthenticatedUser();

  const db = createSupabaseServiceRoleClient();
  const consentStatus = await getResearchConsentStatus(db, user.id);
  if (consentStatus.consented) {
    redirect("/journey/record");
  }

  const hasOutdatedConsent =
    consentStatus.latestEvent?.eventType === "granted"
    && consentStatus.latestEvent.version !== CURRENT_RESEARCH_CONSENT_VERSION;

  return (
    <main className="consent-page">
      <h1>研究参加への同意</h1>
      <p className="notice">
        Music Walk Mapのパイロット調査にご協力いただく前に、以下の内容をご確認のうえ同意してください。
      </p>

      {hasOutdatedConsent && (
        <p className="notice" role="status">
          以前のバージョン（{consentStatus.latestEvent?.version}）の同意文にご同意いただいていますが、同意文を{CURRENT_RESEARCH_CONSENT_VERSION}に更新しました（{changesSince(consentStatus.latestEvent?.version).join("。")}）。引き続きご利用いただくには、内容をご確認のうえ再度同意してください。
        </p>
      )}

      {CURRENT_RESEARCH_CONSENT_VERSION === "v3"
        ? <ConsentTextV3 />
        : CURRENT_RESEARCH_CONSENT_VERSION === "v2" ? <ConsentTextV2 /> : <ConsentTextV1 />}

      <ConsentForm />
    </main>
  );
}
