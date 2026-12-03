export type MusicAccountProvider = "lastfm" | "listenbrainz";

/**
 * music_accountsの1行。ユーザー名はproviderに対応する列だけが入る。
 * Last.fmの行は2026-12-01のAPI有料化（error 33）以降は新規の取り込みに使わないが、
 * 既存データの来歴として削除せずに残す。
 */
export type MusicAccount = {
  id: string;
  userId: string;
  provider: MusicAccountProvider;
  lastfmUsername: string | null;
  listenbrainzUsername: string | null;
  createdAt: string;
};
