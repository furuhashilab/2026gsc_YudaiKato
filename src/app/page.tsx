import Link from "next/link";

export default function Home() {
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
        <Link href="/dev/lastfm-test">Last.fm取得検証</Link>
        <Link href="/dev/location-test">位置情報取得検証</Link>
        <Link href="/dev/timeline-join-test">Scrobble・位置ログ結合検証</Link>
        <Link href="/dev/journey-recorder">Journey記録</Link>
        <Link href="/auth">Supabase認証</Link>
      </nav>
    </main>
  );
}
