"use client";
import { useEffect, useMemo, useState } from "react";
import {
  PREFERRED_PAYMENT_LABELS, TAKE_METHOD_LABELS, allocateOldestFirst, formatMoney, methodKindFor, pickMethod, prepayDiscountFor, takeMethodFor,
  type PreferredPayment, type TakeMethod,
} from "@crewdesk/shared";
import { api } from "@/lib/api";
import { useApi, useNewForm } from "@/lib/hooks";
import { ErrorBox } from "./ui";
import { useStripeSetup } from "./payment-methods";

/**
 * The Add Payment box (Billing → Payments, and the customer, property and invoice pages): find who's paying, then
 * the date, amount, payment method (their preferred one to start) and memo. A regular payment pays their open
 * invoices oldest first (each share can be changed), and what's left stays on their account. Ticked as a
 * prepayment, it's for the services and packages ticked, with a discount ($ or %).
 */

type Found = { kind: "customer" | "property" | "invoice"; customerId: string; propertyId?: string | null; invoiceId?: string; label: string; sub: string };
type Ctx = {
  customer: { id: string; name: string; preferredPayment: PreferredPayment; autopay: boolean };
  properties: { id: string; address: string; preferredPayment: PreferredPayment | null; effectivePreferred: PreferredPayment; paymentMethodId: string | null }[];
  methods: { id: string; label: string; type: string; isDefault: boolean; expired: boolean; propertyIds: string[] }[];
  openInvoices: { id: string; number: number | null; propertyId: string | null; address: string | null; issueDate: string; dueDate: string; balanceCents: number; pastDue: boolean }[];
  prepay: {
    packages: { propertyId: string; propertyPackageId: string; packageId: string | null; name: string; valueCents: number; serviceTypeIds: string[] }[];
    services: { propertyId: string | null; serviceTypeId: string; name: string; valueCents: number; scheduled: boolean }[];
  };
  online: { mode: string; publishableKey: string } | null;
  picked: { propertyId: string | null; invoiceId: string | null };
  today: string;
};
type Start = { customerId?: string | null; propertyId?: string | null; invoiceId?: string | null };

const dollars = (c: number) => (c / 100).toFixed(2);
const toCents = (s: string) => Math.round((Number(s.replace(/[$,\s]/g, "")) || 0) * 100);

export function AddPaymentButton({ start = {}, className = "btn", label = "Add payment", onDone, fromNewMenu }: {
  start?: Start; className?: string; label?: string; onDone?: (message: string) => void;
  /** The Payments page's own button: "+ New → Payment" opens it. */
  fromNewMenu?: boolean;
}) {
  const [open, setOpen] = useState(false);
  useNewForm(() => { if (fromNewMenu) setOpen(true); });
  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)}>{label}</button>
      {open && <AddPaymentModal start={start} onClose={() => setOpen(false)} onDone={(m) => { setOpen(false); onDone?.(m); }} />}
    </>
  );
}

export function AddPaymentModal({ start, onClose, onDone }: { start: Start; onClose: () => void; onDone: (message: string) => void }) {
  const [who, setWho] = useState<{ customerId: string; propertyId?: string | null; invoiceId?: string | null } | null>(start.customerId ? { customerId: start.customerId, propertyId: start.propertyId, invoiceId: start.invoiceId } : null);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);
  return (
    <div className="cal-modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="cal-modal card stack pay-modal" role="dialog" aria-label="Add payment">
        <div className="row" style={{ justifyContent: "space-between" }}>
          <h2 style={{ margin: 0 }}>Add Payment</h2>
          <button type="button" className="btn" onClick={onClose} aria-label="Close">✕</button>
        </div>
        {who ? <PaymentForm key={`${who.customerId}-${who.propertyId ?? ""}-${who.invoiceId ?? ""}`} who={who} onChange={() => setWho(null)} canChange={!start.customerId} onDone={onDone} onClose={onClose} />
          : <Finder onPick={(f) => setWho({ customerId: f.customerId, propertyId: f.propertyId ?? null, invoiceId: f.invoiceId ?? null })} />}
      </div>
    </div>
  );
}

/** Search by customer, property address or invoice number. */
function Finder({ onPick }: { onPick: (f: Found) => void }) {
  const [q, setQ] = useState("");
  const [found, setFound] = useState<Found[]>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const t = setTimeout(async () => {
      if (q.trim().length < 2 && !/^\d+$/.test(q.trim())) { setFound([]); return; }
      setBusy(true);
      try { setFound(await api<Found[]>(`/payments/search?q=${encodeURIComponent(q.trim())}`)); } catch { setFound([]); } finally { setBusy(false); }
    }, 250);
    return () => clearTimeout(t);
  }, [q]);
  const icon = { customer: "Customer", property: "Property", invoice: "Invoice" } as const;
  return (
    <div className="stack" style={{ gap: 8 }}>
      <label>Customer, property address or invoice #
        <input type="search" autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="e.g. Smith, 1 Oak St or 1042" />
      </label>
      {busy && <span className="muted">Searching…</span>}
      {found.length > 0 && (
        <ul className="pay-found" role="listbox" aria-label="Matches">
          {found.map((f, i) => (
            <li key={`${f.kind}-${f.invoiceId ?? f.propertyId ?? f.customerId}-${i}`}>
              <button type="button" onClick={() => onPick(f)}>
                <span className="badge">{icon[f.kind]}</span> <strong>{f.label}</strong> <span className="muted">{f.sub}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {!busy && q.trim().length >= 2 && !found.length && <p className="muted" style={{ margin: 0 }}>Nothing matches.</p>}
    </div>
  );
}

function PaymentForm({ who, canChange, onChange, onDone, onClose }: {
  who: { customerId: string; propertyId?: string | null; invoiceId?: string | null }; canChange: boolean; onChange: () => void; onDone: (m: string) => void; onClose: () => void;
}) {
  const q = new URLSearchParams({ customerId: who.customerId, ...(who.propertyId ? { propertyId: who.propertyId } : {}), ...(who.invoiceId ? { invoiceId: who.invoiceId } : {}) });
  const ctx = useApi<Ctx>(`/payments/context?${q}`);
  const c = ctx.data;
  if (ctx.error) return <ErrorBox error={ctx.error} />;
  if (!c) return <p className="muted">Loading…</p>;
  return <PaymentFields c={c} canChange={canChange} onChange={onChange} onDone={onDone} onClose={onClose} />;
}

function PaymentFields({ c, canChange, onChange, onDone, onClose }: { c: Ctx; canChange: boolean; onChange: () => void; onDone: (m: string) => void; onClose: () => void }) {
  const multi = c.properties.length > 1;
  // The properties it's for: the one it was opened from, else all (empty).
  const [propIds, setPropIds] = useState<string[]>(c.picked.propertyId ? [c.picked.propertyId] : []);
  const scope = (pid: string | null) => !propIds.length || (pid != null && propIds.includes(pid));
  const one = propIds.length === 1 ? c.properties.find((p) => p.id === propIds[0]) ?? null : c.properties.length === 1 ? c.properties[0] : null;
  const preferred: PreferredPayment = one?.effectivePreferred ?? c.customer.preferredPayment;
  const usable = c.methods.filter((m) => !m.expired);
  // The saved method of the kind they pay with (card or ACH): the property's own, else the default of that kind; else any.
  const cardFor = () => pickMethod(usable, { kind: methodKindFor(preferred), propertyMethodId: one?.paymentMethodId }) ?? pickMethod(usable, { kind: null, propertyMethodId: one?.paymentMethodId });
  const kinds = { cards: usable.filter((m) => m.type === "card").length, banks: usable.filter((m) => m.type === "ach").length };
  const invoices = c.openInvoices.filter((i) => scope(i.propertyId));
  const startAmount = c.picked.invoiceId ? invoices.find((i) => i.id === c.picked.invoiceId)?.balanceCents ?? 0 : invoices.reduce((s, i) => s + i.balanceCents, 0);

  const [date, setDate] = useState(c.today);
  const [amount, setAmount] = useState(startAmount > 0 ? dollars(startAmount) : "");
  const [method, setMethod] = useState<TakeMethod>(takeMethodFor(preferred, { ...kinds, online: !!c.online }));
  const [cardId, setCardId] = useState<string>(cardFor()?.id ?? "");
  const [reference, setReference] = useState("");
  const [memo, setMemo] = useState("");
  const [prepay, setPrepay] = useState(false);
  const [ticks, setTicks] = useState<Set<string>>(new Set());
  const [extra, setExtra] = useState<string[]>([]);
  const [discountKind, setDiscountKind] = useState<"none" | "percent" | "amount">("none");
  const [discountValue, setDiscountValue] = useState("");
  const [manual, setManual] = useState<Record<string, string> | null>(null);
  const [save, setSave] = useState<"save" | "once">("save");
  const [makeDefault, setMakeDefault] = useState(!usable.some((m) => m.isDefault));
  const [saveFor, setSaveFor] = useState<string[]>(propIds.length ? propIds : c.properties.map((p) => p.id));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // A different property: its own preferred payment and card.
  useEffect(() => {
    setMethod(takeMethodFor(preferred, { ...kinds, online: !!c.online }));
    setCardId(cardFor()?.id ?? "");
    setManual(null);
  }, [propIds.join(",")]); // eslint-disable-line react-hooks/exhaustive-deps

  const amountCents = toCents(amount);
  const auto = useMemo(() => allocateOldestFirst(amountCents, invoices.map((i) => ({ id: i.id, balanceCents: i.balanceCents })), c.picked.invoiceId), [amountCents, invoices.map((i) => i.id).join(","), c.picked.invoiceId]); // eslint-disable-line react-hooks/exhaustive-deps
  const shares = manual ?? Object.fromEntries(auto.allocations.map((a) => [a.invoiceId, dollars(a.amountCents)]));
  const allocated = invoices.reduce((s, i) => s + toCents(shares[i.id] ?? ""), 0);
  const left = amountCents - allocated;

  // What a prepayment could be for, at the properties picked: packages, scheduled services, then anything on the price list.
  const pkgs = useMemo(() => {
    const m = new Map<string, { id: string; name: string; valueCents: number }>();
    for (const p of c.prepay.packages.filter((x) => scope(x.propertyId) && x.packageId)) {
      const k = p.packageId!;
      m.set(k, { id: k, name: p.name, valueCents: (m.get(k)?.valueCents ?? 0) + p.valueCents });
    }
    return [...m.values()];
  }, [c.prepay.packages, propIds.join(",")]); // eslint-disable-line react-hooks/exhaustive-deps
  const svcs = useMemo(() => {
    const m = new Map<string, { id: string; name: string; valueCents: number; scheduled: boolean }>();
    for (const s of c.prepay.services.filter((x) => x.propertyId == null || scope(x.propertyId))) {
      const had = m.get(s.serviceTypeId);
      m.set(s.serviceTypeId, { id: s.serviceTypeId, name: s.name, valueCents: (had?.valueCents ?? 0) + s.valueCents, scheduled: !!had?.scheduled || s.scheduled });
    }
    return [...m.values()];
  }, [c.prepay.services, propIds.join(",")]); // eslint-disable-line react-hooks/exhaustive-deps
  const shownSvcs = svcs.filter((s) => s.scheduled || extra.includes(s.id));
  const addable = svcs.filter((s) => !s.scheduled && !extra.includes(s.id));
  const valueCents = [...ticks].reduce((s, k) => {
    const [kind, id] = k.split(":");
    return s + (kind === "pkg" ? pkgs.find((p) => p.id === id)?.valueCents ?? 0 : svcs.find((x) => x.id === id)?.valueCents ?? 0);
  }, 0);
  const discountCents = prepayDiscountFor(discountKind, Number(discountValue) || 0, valueCents);
  const tick = (k: string, on: boolean) => setTicks((t) => { const n = new Set(t); if (on) n.add(k); else n.delete(k); return n; });

  const body = (newCard?: { setupIntentId: string }) => ({
    customerId: c.customer.id, propertyIds: propIds, receivedOn: date, amountCents, method,
    ...(method === "onfile" ? { paymentMethodId: cardId || null } : {}),
    ...(newCard ? { newCard: { setupIntentId: newCard.setupIntentId, save: save === "save", makeDefault: save === "save" && makeDefault, propertyIds: save === "save" && multi ? saveFor : [] } } : {}),
    ...(method === "check" && reference.trim() ? { reference: reference.trim() } : {}),
    ...(memo.trim() ? { memo: memo.trim() } : {}),
    ...(prepay
      ? { prepayment: {
        serviceTypeIds: [...ticks].filter((k) => k.startsWith("svc:")).map((k) => k.slice(4)), packageIds: [...ticks].filter((k) => k.startsWith("pkg:")).map((k) => k.slice(4)),
        discountKind: discountKind === "none" || !(Number(discountValue) > 0) ? "none" : discountKind, discountValue: Number(discountValue) || 0,
      } }
      : { allocations: invoices.map((i) => ({ invoiceId: i.id, amountCents: toCents(shares[i.id] ?? "") })).filter((a) => a.amountCents > 0) }),
  });
  const said = (r: { warning?: string | null; status?: string; method?: string }) =>
    r.warning ?? `${formatMoney(amountCents)} ${r.status === "pending" ? "is on its way from the bank (about 4 business days)" : "received"} from ${c.customer.name}${r.method ? ` (${r.method})` : ""}.`;
  const card = useStripeSetup({
    start: () => api(`/payments/new-card`, { body: { customerId: c.customer.id } }),
    finish: async (setupIntentId) => { const r = await api<{ warning?: string | null; status?: string; method?: string }>("/payments", { body: body({ setupIntentId }) }); onDone(said(r)); },
    onSaved: () => {},
  });

  const problem = (): string | null => {
    if (!(amountCents > 0)) return "Enter the amount";
    if (method === "onfile" && !cardId) return "Pick the card or bank account";
    if (prepay && !ticks.size) return "Tick the services or packages it's for";
    if (!prepay && left < 0) return "The invoices add up to more than the payment";
    return null;
  };
  const submit = async () => {
    const p = problem();
    if (p) { setError(p); return; }
    setError(null);
    if (method === "newcard") {
      if (card.phase === "idle") { await card.begin(); return; }
      await card.submit();
      return;
    }
    setBusy(true);
    try {
      const r = await api<{ warning?: string | null; status?: string; method?: string }>("/payments", { body: body() });
      onDone(said(r));
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };

  const methods: TakeMethod[] = [...(c.online && usable.length ? ["onfile" as const] : []), ...(c.online ? ["newcard" as const] : []), "check", "cash", "other"];
  return (
    <div className="stack" style={{ gap: 12 }}>
      <div className="pay-who">
        <div>
          <strong>{c.customer.name}</strong>
          <span className="muted"> · prefers: {PREFERRED_PAYMENT_LABELS[preferred]}{one && one.preferredPayment ? ` (${one.address})` : ""}</span>
        </div>
        {canChange && <button type="button" className="linkbtn" onClick={onChange}>Change</button>}
      </div>

      {multi && (
        <fieldset className="pay-props">
          <legend>Apply to</legend>
          <label className="check"><input type="checkbox" checked={!propIds.length} onChange={() => setPropIds([])} /> All their properties</label>
          {c.properties.map((p) => (
            <label key={p.id} className="check">
              <input type="checkbox" checked={propIds.includes(p.id)} onChange={(e) => setPropIds((ids) => (e.target.checked ? [...ids, p.id] : ids.filter((x) => x !== p.id)))} /> {p.address}
            </label>
          ))}
        </fieldset>
      )}

      <div className="formgrid">
        <label>Date<input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
        <label>Amount ($)<input inputMode="decimal" value={amount} onChange={(e) => { setAmount(e.target.value); setManual(null); }} placeholder="0.00" /></label>
        <label>Payment method
          <select value={method} onChange={(e) => setMethod(e.target.value as TakeMethod)}>
            {methods.map((m) => <option key={m} value={m}>{TAKE_METHOD_LABELS[m]}</option>)}
          </select>
        </label>
        {method === "onfile" && (
          <label>Card or bank account
            <select value={cardId} onChange={(e) => setCardId(e.target.value)}>
              {usable.map((m) => <option key={m.id} value={m.id}>{m.label}{m.isDefault ? " (default)" : ""}{m.propertyIds.length ? ` · ${c.properties.filter((p) => m.propertyIds.includes(p.id)).map((p) => p.address.split(",")[0]).join(", ")}` : ""}</option>)}
            </select>
          </label>
        )}
        {method === "check" && <label>Check number<input value={reference} onChange={(e) => setReference(e.target.value)} maxLength={60} /></label>}
        <label className="span2">Memo<input value={memo} onChange={(e) => setMemo(e.target.value)} maxLength={500} placeholder="Optional" /></label>
      </div>

      {method === "newcard" && (
        <div className="card inset stack" style={{ gap: 8 }}>
          <div className="row" style={{ gap: 16 }}>
            <label className="check"><input type="radio" name="card-save" checked={save === "save"} onChange={() => setSave("save")} /> Update the card on file</label>
            <label className="check"><input type="radio" name="card-save" checked={save === "once"} onChange={() => setSave("once")} /> Use it this once</label>
          </div>
          {save === "save" && (
            <>
              <label className="check"><input type="checkbox" checked={makeDefault} onChange={(e) => setMakeDefault(e.target.checked)} /> Make it their default card</label>
              {multi && (
                <fieldset className="pay-props">
                  <legend>Save it for these properties</legend>
                  {c.properties.map((p) => (
                    <label key={p.id} className="check"><input type="checkbox" checked={saveFor.includes(p.id)} onChange={(e) => setSaveFor((ids) => (e.target.checked ? [...ids, p.id] : ids.filter((x) => x !== p.id)))} /> {p.address}</label>
                  ))}
                </fieldset>
              )}
            </>
          )}
          {card.phase === "idle" ? <p className="muted" style={{ margin: 0 }}>Press Enter card to type in the card the customer reads to you. The number goes straight to Stripe.</p>
            : card.phase === "loading" ? <p className="muted" style={{ margin: 0 }}>Loading Stripe&apos;s form…</p> : <div ref={card.box} />}
          {c.online?.mode === "test" && <p className="muted" style={{ margin: 0, fontSize: 13 }}>Stripe test mode: use card 4242 4242 4242 4242, any future date and CVC.</p>}
        </div>
      )}

      <label className="check"><input type="checkbox" checked={prepay} onChange={(e) => setPrepay(e.target.checked)} /> This is a prepayment (for some services ahead of time)</label>

      {prepay ? (
        <div className="card inset stack" style={{ gap: 8 }}>
          <strong>What it&apos;s for</strong>
          {!pkgs.length && !shownSvcs.length && <p className="muted" style={{ margin: 0 }}>Nothing is scheduled{propIds.length ? " at the properties picked" : ""}. Add a service below.</p>}
          <div className="pay-ticks">
            {pkgs.map((p) => (
              <label key={p.id} className="check"><input type="checkbox" checked={ticks.has(`pkg:${p.id}`)} onChange={(e) => tick(`pkg:${p.id}`, e.target.checked)} /> <span className="badge">Package</span> {p.name} <span className="muted">{p.valueCents ? formatMoney(p.valueCents) : ""}</span></label>
            ))}
            {shownSvcs.map((s) => (
              <label key={s.id} className="check"><input type="checkbox" checked={ticks.has(`svc:${s.id}`)} onChange={(e) => tick(`svc:${s.id}`, e.target.checked)} /> {s.name} <span className="muted">{s.valueCents ? formatMoney(s.valueCents) : ""}{s.scheduled ? " scheduled" : ""}</span></label>
            ))}
          </div>
          {addable.length > 0 && (
            <select value="" aria-label="Add a service" onChange={(e) => { if (e.target.value) { setExtra((x) => [...x, e.target.value]); tick(`svc:${e.target.value}`, true); } }}>
              <option value="">+ Add a service</option>
              {addable.map((s) => <option key={s.id} value={s.id}>{s.name}{s.valueCents ? ` (${formatMoney(s.valueCents)})` : ""}</option>)}
            </select>
          )}
          <div className="formgrid">
            <label>Discount
              <span className="row nowrap" style={{ gap: 6 }}>
                <select value={discountKind} onChange={(e) => setDiscountKind(e.target.value as typeof discountKind)} aria-label="Discount kind">
                  <option value="none">None</option><option value="amount">$</option><option value="percent">%</option>
                </select>
                {discountKind !== "none" && <input inputMode="decimal" style={{ width: 90 }} value={discountValue} onChange={(e) => setDiscountValue(e.target.value)} aria-label="Discount" placeholder={discountKind === "percent" ? "e.g. 5" : "0.00"} />}
              </span>
            </label>
          </div>
          {ticks.size > 0 && (
            <p className="muted" style={{ margin: 0 }}>
              Ticked: {formatMoney(valueCents)}{discountCents > 0 ? `, less ${formatMoney(discountCents)} discount = ${formatMoney(Math.max(0, valueCents - discountCents))}` : ""}.
              {valueCents > 0 && Math.max(0, valueCents - discountCents) !== amountCents && <> <button type="button" className="linkbtn" onClick={() => setAmount(dollars(Math.max(0, valueCents - discountCents)))}>Use {formatMoney(Math.max(0, valueCents - discountCents))}</button></>}
            </p>
          )}
          <p className="muted" style={{ margin: 0, fontSize: 13 }}>It only pays invoices for what&apos;s ticked{propIds.length ? " at the properties picked" : ""}, open ones now and the rest as they&apos;re sent. The discount is spread over those invoices and runs out with the prepaid money.</p>
        </div>
      ) : invoices.length ? (
        <div className="stack" style={{ gap: 6 }}>
          <strong>Open invoices</strong>
          <table className="pay-alloc">
            <thead><tr><th>Invoice</th>{multi && <th>Property</th>}<th>Due</th><th className="num">Owed</th><th className="num">Apply</th></tr></thead>
            <tbody>
              {invoices.map((i) => (
                <tr key={i.id}>
                  <td>{i.number}{i.pastDue && <span className="badge bad" style={{ marginLeft: 6 }}>past due</span>}</td>
                  {multi && <td className="muted">{i.address ?? ""}</td>}
                  <td>{i.dueDate}</td>
                  <td className="num">{formatMoney(i.balanceCents)}</td>
                  <td className="num"><input inputMode="decimal" aria-label={`Apply to invoice ${i.number}`} value={shares[i.id] ?? ""} onChange={(e) => setManual({ ...shares, [i.id]: e.target.value })} placeholder="0.00" /></td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className={left < 0 ? "bad-text" : "muted"} style={{ margin: 0 }}>
            {left < 0 ? `The invoices add up to ${formatMoney(-left)} more than the payment.` : left > 0 ? `${formatMoney(left)} left over stays on their account and pays their next invoices.` : "All of it goes on these invoices."}
          </p>
        </div>
      ) : <p className="muted" style={{ margin: 0 }}>No open invoices{propIds.length ? " for the properties picked" : ""}: it stays on their account and pays their next invoices.</p>}

      <ErrorBox error={error ?? card.error} />
      <div className="row">
        <button type="button" className="btn primary" disabled={busy || card.phase === "loading" || card.phase === "saving"} onClick={submit}>
          {busy || card.phase === "saving" ? "Saving…" : method === "newcard" && card.phase === "idle" ? "Enter card" : method === "onfile" || method === "newcard" ? `Charge ${amountCents > 0 ? formatMoney(amountCents) : ""}` : `Record ${amountCents > 0 ? formatMoney(amountCents) : "payment"}`}
        </button>
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
      </div>
    </div>
  );
}
