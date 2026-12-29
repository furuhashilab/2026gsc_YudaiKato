"use client";

import { useState } from "react";

import { ConfirmDialog } from "@/components/ui/ConfirmDialog.tsx";

type Props = {
  /** 刷新前の ResumeSessionButton の handleClick（POST /api/journeys → 結果画面へ）。処理は変えない。 */
  onConfirm: () => Promise<void>;
  pending: boolean;
  error: string | null;
  /** ボタンの見た目。省略時は刷新前の secondary-button（ライト固定の Library 用）。 */
  className?: string;
};

/**
 * Library の、終了していない記録の「記録を終了して保存する」（仕様書 §4.3、A3）。
 * 記録を再開するものではなく、Journey を作って Saved へ進み、Saved がセッションを終了させる。
 * 押す前に確認画面を出し、別のタブや端末でまだ記録中ならその記録が終了することを示す。
 */
export function ResumeSessionConfirm({ onConfirm, pending, error, className = "secondary-button" }: Props) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)} disabled={pending}>
        記録を終了して保存する
      </button>
      <ConfirmDialog
        open={open}
        title="この記録を終了して保存しますか？"
        description={(
          <>
            <p>記録を終了して保存し、曲の取り込みと結合を行います。記録を再開することはできません。</p>
            <p>別のタブや端末でまだこの記録を続けている場合、その記録は終了します。</p>
          </>
        )}
        confirmLabel="終了して保存する"
        cancelLabel="キャンセル"
        pending={pending}
        pendingLabel="保存しています…"
        error={error}
        onConfirm={onConfirm}
        onCancel={() => setOpen(false)}
      />
    </>
  );
}
