"use client";

import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { User } from "@supabase/supabase-js";

import styles from "./onboarding.module.css";

type Mode = "sign-in" | "sign-up";

type Props = {
  mode: Mode;
  onModeChange: (mode: Mode) => void;
  email: string;
  onEmailChange: (value: string) => void;
  password: string;
  onPasswordChange: (value: string) => void;
  user: User | null;
  loading: boolean;
  error: string | null;
  message: string | null;
  /** 刷新前の /auth の handleSubmit（Supabase Auth の signInWithPassword / signUp）。処理は変えない。 */
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onSignOut: () => void;
};

/**
 * Sign in（仕様書 §6、A5）。/auth の状態と処理（src/app/auth/page.tsx）はそのまま使い、表示だけを担う。
 * - ログインできたら / へ進む。/ のガードが、同意 → 音楽連携 → Home の順に、まだ済んでいない段階へ送る。
 * - すでにログインしているときは、「続ける」（/ へ）とログアウトを出す（自動では移らない）。
 * - Welcome の「はじめる」からは ?mode=sign-up で開き、新規登録の表示にする。
 */
export function AuthScreenView(props: Props) {
  const router = useRouter();
  const [submitted, setSubmitted] = useState(false);
  const signedInBeforeSubmit = useRef(false);

  // Welcome の「はじめる」から来たときは新規登録の表示にする（最初の1回だけ）。
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("mode") === "sign-up") props.onModeChange("sign-up");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // フォームを送ってログイン状態になったら、/ へ進む（メールの確認が必要な場合は user が null のまま＝移らない）。
  useEffect(() => {
    if (submitted && props.user && !signedInBeforeSubmit.current) router.replace("/");
  }, [submitted, props.user, router]);

  const signUp = props.mode === "sign-up";

  return (
    <div className={styles.screen}>
      <header className={styles.header}>
        <Link href="/" className={styles.logo}>Music Walk Map</Link>
      </header>
      <main className={styles.page}>
        {props.user ? (
          <>
            <h1 className={styles.title}>ログインしています</h1>
            <p className={styles.lead}>{props.user.email} でログインしています。</p>
            <div className={styles.actions}>
              <Link href="/" className={styles.primaryLink}>
                続ける
              </Link>
              <button type="button" className={styles.secondary} onClick={props.onSignOut}>ログアウト</button>
            </div>
          </>
        ) : (
          <>
            <h1 className={styles.title}>{signUp ? "新規登録" : "ログイン"}</h1>
            <div className={styles.tabs} role="group" aria-label="ログインか新規登録かを選ぶ">
              <button type="button" className={styles.tab} aria-pressed={!signUp} onClick={() => props.onModeChange("sign-in")}>ログイン</button>
              <button type="button" className={styles.tab} aria-pressed={signUp} onClick={() => props.onModeChange("sign-up")}>新規登録</button>
            </div>
            <form
              className={styles.form}
              onSubmit={(event) => {
                signedInBeforeSubmit.current = props.user !== null;
                setSubmitted(true);
                props.onSubmit(event);
              }}
            >
              <label className={styles.field}>
                メールアドレス
                <input
                  className={styles.input}
                  type="email"
                  autoComplete="email"
                  value={props.email}
                  onChange={(event) => props.onEmailChange(event.target.value)}
                  required
                />
              </label>
              <label className={styles.field}>
                パスワード
                <input
                  className={styles.input}
                  type="password"
                  autoComplete={signUp ? "new-password" : "current-password"}
                  value={props.password}
                  onChange={(event) => props.onPasswordChange(event.target.value)}
                  minLength={6}
                  required
                />
                <span className={styles.hint}>6文字以上</span>
              </label>
              {signUp && (
                // メール確認がオフで、パスワードを再設定する画面も無いため、打ち間違えると参加者が自分では直せない。
                <p className={styles.note}>
                  {"登録したメールアドレスとパスワードを控えてください。パスワードを再設定する画面はありません。"
                    + "忘れたときは、研究の担当者に連絡してください。"}
                </p>
              )}
              <button type="submit" className={styles.primary} disabled={props.loading}>
                {props.loading ? "送信しています…" : signUp ? "登録する" : "ログイン"}
              </button>
            </form>
          </>
        )}
        {props.error && <p className={styles.error} role="alert">{props.error}</p>}
        {props.message && <p className={styles.note} role="status">{props.message}</p>}
      </main>
    </div>
  );
}
