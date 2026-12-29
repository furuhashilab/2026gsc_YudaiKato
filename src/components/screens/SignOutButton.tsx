"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { LogOut } from "lucide-react";

import { createSupabaseBrowserClient } from "@/lib/supabase/browser-client.ts";

import styles from "./screens.module.css";

/** ログアウト（/auth の「サインアウト」と同じ supabase.auth.signOut）。終わったら / （Welcome）へ。 */
export function SignOutButton() {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleClick() {
    setPending(true);
    setError(null);
    const { error: signOutError } = await createSupabaseBrowserClient().auth.signOut();
    if (signOutError) {
      setError("ログアウトできませんでした。通信状態を確認して、もう一度お試しください。");
      setPending(false);
      return;
    }
    router.replace("/");
    router.refresh();
  }

  return (
    <>
      <button type="button" className={styles.secondaryButton} onClick={() => void handleClick()} disabled={pending}>
        <LogOut size={18} aria-hidden="true" />
        {pending ? "ログアウト中…" : "ログアウト"}
      </button>
      {error && <p className={styles.inlineError} role="alert">{error}</p>}
    </>
  );
}
