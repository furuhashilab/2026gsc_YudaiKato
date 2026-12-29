"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { ReactNode } from "react";

import styles from "./ConfirmDialog.module.css";

type Props = {
  open: boolean;
  title: string;
  description?: ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  /** 確定の操作。押した時点でボタンを無効にし、二重に送らない（open が false に戻ると解除）。 */
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
  /** 親が処理中を管理する場合（例：Library の「記録を終了して保存する」で API の応答を待つ間）。 */
  pending?: boolean;
  pendingLabel?: string;
  /** 処理に失敗したときの説明。表示すると確定ボタンをもう一度押せるようにする。 */
  error?: string | null;
};

/**
 * 確認画面（仕様書 §5.5 の記録の終了、§4.3 の Library の「記録を終了して保存する」で共通）。
 * ネイティブの <dialog>（showModal）を使う：フォーカスを閉じ込め、Esc で閉じ、背景を操作できなくする。
 * 初期フォーカスは取り消し側（誤操作で確定しないように）。スマホでは画面下から出す。
 */
export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel = "キャンセル",
  onConfirm,
  onCancel,
  pending = false,
  pendingLabel,
  error = null,
}: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  /**
   * 確定を押したときの「開いた回」と error。開き直したとき、または error が変わった（失敗した）ときは、
   * もう一度押せるようにする（状態を effect で戻さず、比較で求める）。
   */
  const [openCount, setOpenCount] = useState(0);
  const [previousOpen, setPreviousOpen] = useState(open);
  if (open !== previousOpen) {
    setPreviousOpen(open);
    if (open) setOpenCount((count) => count + 1);
  }
  const [confirmedAt, setConfirmedAt] = useState<{ openCount: number; error: string | null } | null>(null);
  const confirmed = open && confirmedAt !== null && confirmedAt.openCount === openCount && confirmedAt.error === error;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  const locked = pending || confirmed;

  return (
    <dialog
      ref={dialogRef}
      className={styles.dialog}
      aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined}
      onCancel={(event) => {
        // Esc。処理中は閉じない。
        event.preventDefault();
        if (!locked) onCancel();
      }}
    >
      <h2 id={titleId} className={styles.title}>{title}</h2>
      {description && <div id={descriptionId} className={styles.description}>{description}</div>}
      {error && <p className={styles.error} role="alert">{error}</p>}
      <div className={styles.actions}>
        <button
          type="button"
          className={styles.confirm}
          disabled={locked}
          onClick={() => {
            if (locked) return;
            setConfirmedAt({ openCount, error });
            void onConfirm();
          }}
        >
          {locked && pendingLabel ? pendingLabel : confirmLabel}
        </button>
        {/* 誤操作で確定しないよう、取り消し側に初期フォーカスを置く */}
        <button type="button" className={styles.cancel} onClick={onCancel} disabled={locked} autoFocus>
          {cancelLabel}
        </button>
      </div>
    </dialog>
  );
}
