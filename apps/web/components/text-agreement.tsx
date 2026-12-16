"use client";
import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Asking before a text goes to someone whose Agreed to texts is switched off, so it isn't overlooked: every place a
 * person sends a text uses these. For one person: switch it on (when they've said yes) and send, send without it, or
 * go back. For several: who hasn't agreed, then send to everyone, only to those who did, or go back.
 */
export type TextAgreement = { agreed: boolean; name: string; contact?: boolean } | null | undefined;
/** "agreed": record that they agreed, then send. "send": send as it is. null: go back. */
export type AgreementChoice = "agreed" | "send" | null;
/** "all": send to everyone. "only": leave out those who haven't agreed. null: go back. */
export type ManyChoice = "all" | "only" | null;

function Dialog({ title, children, buttons, onBack }: { title: string; children: React.ReactNode; buttons: React.ReactNode; onBack: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") onBack(); };
    window.addEventListener("keydown", key);
    box.current?.querySelector<HTMLButtonElement>("button.primary")?.focus();
    return () => window.removeEventListener("keydown", key);
  }, [onBack]);
  return (
    <div className="hw-dialog-backdrop" onClick={(e) => { if (e.target === e.currentTarget) onBack(); }}>
      <div ref={box} className="hw-dialog" style={{ width: "min(540px, 100%)" }} role="alertdialog" aria-modal="true" aria-label={title} data-text-agreement>
        <div className="hw-dialog-head"><span>{title}</span><button type="button" className="hw-dialog-x" aria-label="Close" onClick={onBack}>×</button></div>
        <div className="hw-dialog-body stack" style={{ gap: 8 }}>{children}</div>
        <div className="hw-dialog-foot" style={{ flexWrap: "wrap" }}>{buttons}</div>
      </div>
    </div>
  );
}

/**
 * The question for one person. `canRecord` is false for a typed number nobody on file has: there's no switch to turn
 * on. `held`: the company texts invoices and estimates only to people who agreed, so without it this one can't go.
 */
export function useAgreementAsk() {
  const [pending, setPending] = useState<{ who: { name: string; contact?: boolean }; held: boolean; canRecord: boolean; resolve: (c: AgreementChoice) => void } | null>(null);
  const ask = useCallback((who: TextAgreement, o: { held?: boolean; canRecord?: boolean } = {}): Promise<AgreementChoice> => {
    if (!who || who.agreed) return Promise.resolve("send");
    return new Promise((resolve) => setPending({ who, held: !!o.held, canRecord: o.canRecord !== false, resolve }));
  }, []);
  const close = useCallback((c: AgreementChoice) => setPending((p) => { p?.resolve(c); return null; }), []);
  const back = useCallback(() => close(null), [close]);
  const dialog = pending ? (
    <Dialog title={pending.canRecord ? `Has ${pending.who.name} agreed to texts?` : "No agreement to texts on file"} onBack={back} buttons={<>
      <button type="button" className="btn" onClick={back}>Go back</button>
      {!pending.held && <button type="button" className="btn" onClick={() => close("send")}>Send without it</button>}
      {pending.canRecord && <button type="button" className="btn primary" onClick={() => close("agreed")}>They agreed: switch it on and send</button>}
    </>}>
      {pending.canRecord ? (
        <p style={{ margin: 0 }}><strong>Agreed to texts</strong> is switched off for {pending.who.name}{pending.who.contact ? ", a contact on this account" : ""}. Switch it on only if they&apos;ve told you yes: your name and the time go on their record.</p>
      ) : (
        <p style={{ margin: 0 }}>There&apos;s no record that {pending.who.name} agreed to texts, and nobody on file has this number.</p>
      )}
      {pending.held && <p className="warn-text" style={{ margin: 0 }}>Your settings send invoices and estimates by text only to people who agreed, so without it this won&apos;t go by text.</p>}
    </Dialog>
  ) : null;
  return { ask, dialog };
}

/** The question for a text to several people: `notAgreed` from the send's check, `total` everyone it would go to. */
export function useManyAsk() {
  const [pending, setPending] = useState<{ notAgreed: { name: string; typed?: boolean }[]; total: number; leaveOut: string; resolve: (c: ManyChoice) => void } | null>(null);
  const ask = useCallback((notAgreed: { name: string; typed?: boolean }[], total: number, o: { leaveOut?: string } = {}): Promise<ManyChoice> => {
    if (!notAgreed.length) return Promise.resolve("all");
    return new Promise((resolve) => setPending({ notAgreed, total, leaveOut: o.leaveOut ?? "Send only to those who agreed", resolve }));
  }, []);
  const close = useCallback((c: ManyChoice) => setPending((p) => { p?.resolve(c); return null; }), []);
  const back = useCallback(() => close(null), [close]);
  if (!pending) return { ask, dialog: null };
  const n = pending.notAgreed.length, rest = pending.total - n;
  const typed = pending.notAgreed.filter((x) => x.typed).length;
  const shown = pending.notAgreed.slice(0, 10);
  const dialog = (
    <Dialog title={n === pending.total ? `${n === 1 ? "They haven't" : `None of the ${n} have`} agreed to texts` : `${n} of ${pending.total} haven't agreed to texts`} onBack={back} buttons={<>
      <button type="button" className="btn" onClick={back}>Go back</button>
      {rest > 0 && <button type="button" className="btn" onClick={() => close("only")}>{pending.leaveOut} ({rest})</button>}
      <button type="button" className="btn primary" onClick={() => close("all")}>Send to {n === 1 && pending.total === 1 ? "them" : `all ${pending.total}`} anyway</button>
    </>}>
      <p style={{ margin: 0 }}><strong>Agreed to texts</strong> is switched off for {n === 1 ? "this one" : "these"}{typed ? ` (a typed number has no record at all)` : ""}:</p>
      <ul style={{ margin: 0, paddingLeft: 20 }}>
        {shown.map((x, i) => <li key={i}>{x.name}{x.typed ? <span className="muted"> · typed number</span> : null}</li>)}
        {n > shown.length && <li className="muted">and {n - shown.length} more</li>}
      </ul>
      <p className="muted" style={{ margin: 0, fontSize: 13 }}>For anyone who has told you yes, switch on Agreed to texts in the Texts box on their page, so they aren&apos;t asked about again.</p>
    </Dialog>
  );
  return { ask, dialog };
}
