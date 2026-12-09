"use client";
import { useId, type ReactNode } from "react";

/**
 * "Pay automatically" as a switch that says On or Off beside it, so it's plain at a glance which it is (a tick box
 * wasn't). Used on the portal, the invoice pay page and the online estimate's card step.
 */
export function AutopaySwitch({ on, onChange, disabled, title = "Pay automatically", children }: { on: boolean; onChange: (on: boolean) => void; disabled?: boolean; title?: string; children: ReactNode }) {
  const label = useId();
  return (
    <div className="pt-autopay" data-autopay-switch>
      <div className="pt-autopay-head">
        <strong id={label}>{title}</strong>
        <button type="button" role="switch" aria-checked={on} aria-labelledby={label} disabled={disabled} className={`pt-toggle${on ? " on" : ""}`} onClick={() => onChange(!on)}>
          <span className="pt-toggle-track" aria-hidden="true"><span className="pt-toggle-knob" /></span>
          <span className="pt-toggle-text">{on ? "On" : "Off"}</span>
        </button>
      </div>
      <p className="pt-autopay-text">{children}</p>
    </div>
  );
}
