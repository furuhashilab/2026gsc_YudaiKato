"use client";

import { TRANSPORT_MODE_HINT, TRANSPORT_MODE_LABELS, TRANSPORT_MODES } from "@/lib/transport-segments";
import type { TransportMode } from "@/lib/transport-segments";

type Props = {
  legend: string;
  /** null = 未選択。初期値は持たない。 */
  value: TransportMode | null;
  onSelect: (mode: TransportMode) => void;
  disabled?: boolean;
  status?: string | null;
};

/** 記録中の移動手段の選択・切替ボタン。選ぶまでは未回答のまま記録できる。 */
export function TransportPicker({ legend, value, onSelect, disabled = false, status = null }: Props) {
  return (
    <fieldset className="choice-group" disabled={disabled}>
      <legend>{legend}<span className="optional-tag">任意</span></legend>
      <div className="choice-buttons">
        {TRANSPORT_MODES.map((mode) => (
          <button
            key={mode}
            type="button"
            className={value === mode ? "is-selected" : ""}
            aria-pressed={value === mode}
            onClick={() => {
              if (value !== mode) onSelect(mode);
            }}
          >
            {TRANSPORT_MODE_LABELS[mode]}
          </button>
        ))}
      </div>
      <p className="choice-hint">{TRANSPORT_MODE_HINT}</p>
      {status && <p className="choice-status">{status}</p>}
    </fieldset>
  );
}
