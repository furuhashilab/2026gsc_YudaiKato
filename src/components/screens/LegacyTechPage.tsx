import Link from "next/link";

/**
 * 刷新前の / （技術検証ページ）の内容。A1 で /dev に移した。
 * UI_FLAGS.shell を false にしたときは / でもこれを出す（今の画面に戻す）。
 */
export function LegacyTechPage() {
  return (
    <main>
      <h1>Music Walk Map</h1>
      <p>卒業論文版の技術検証ページです。</p>
      <nav className="primary-links" aria-label="Journey記録">
        <Link href="/journey/record">Journeyを記録する</Link>
        <Link href="/journey">Journey一覧</Link>
        <Link href="/settings/music">音楽サービス連携（ListenBrainz）</Link>
      </nav>
      <nav className="dev-links" aria-label="技術検証ページ">
        <Link href="/dev/location-test">位置情報取得検証</Link>
        <Link href="/dev/journey-recorder">Journey記録</Link>
        <Link href="/auth">Supabase認証</Link>
      </nav>
    </main>
  );
}
