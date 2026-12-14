"use client";
import Link from "next/link";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  LEVEL_MAX_INVOICES, LEVEL_SETTLE_KINDS, LEVEL_SETTLE_LABELS, LEVEL_STAGE_LABELS, formatMoney, levelPreview, levelSchedule, levelStandingText,
  type LevelSettleKind, type LevelStage,
} from "@crewdesk/shared";
import { api } from "@/lib/api";
import { useAction, useApi } from "@/lib/hooks";
import { CustomerPicker } from "./customers";
import { ErrorBox } from "./ui";
import { BoxTools } from "@/components/box-tools";
import { currentProperties } from "@/lib/properties";

/**
 * Level billing agreements (Billing → Level Billing): the same amount every month, however many visits happen.
 * The form (new, edit and extend), where one stands, settling up, and the customer page's list.
 */

export type AgreementSummary = {
  id: string; number: number; label: string; reference: string | null; name: string; status: string; stage: LevelStage;
  eachCents: number; totalCents: number; invoiceCount: number; billedCount: number; nextBillDate: string | null; lastBillDate: string; firstBillDate: string;
  autoCreate: boolean; needsSettle: boolean; settled: boolean;
  customer: { id: string; name: string }; property: { id: string; address: string } | null;
  billedCents: number; workCents: number; diffCents: number;
};
export type ServiceRow = { serviceTypeId: string; description: string; visits: number; totalCents: number };
export type AgreementDetail = AgreementSummary & {
  today: string; notes: string | null; propertyId: string | null; discountCents: number; billingDay: number;
  services: (ServiceRow & { done: number; extra: number; workCents: number; billedCents: number })[];
  standing: "ahead" | "behind" | "even";
  invoices: { id: string; number: number | null; status: string; issueDate: string; dueDate: string; totalCents: number; balanceCents: number; levelIndex: number | null }[];
  upcoming: { index: number; on: string; cents: number }[];
  workDone: { id: string; number: number; label: string; title: string; on: string | null; services: string[] }[];
  openWorkOrders: { id: string; number: number; label: string; title: string; date: string | null; status: string; overdue: boolean }[];
  links: { packages: { id: string; name: string; status: string; propertyId: string }[]; series: { id: string; label: string; title: string; stopped: boolean }[] };
  renewedTo: { id: string; label: string } | null; renewedFrom: { id: string; label: string } | null;
  settleUp: { kind: LevelSettleKind; amountCents: number } | null;
  settlement: { kind: LevelSettleKind; amountCents: number; diffCents: number; invoiceId?: string; creditId?: string; note?: string | null } | null;
  settledAt: string | null; cancelledAt: string | null; pausedAt: string | null; canDelete: boolean;
};

export const day = (d: string | null | undefined) => (d ? new Date(`${d.slice(0, 10)}T12:00:00`).toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" }) : "—");
const dollars = (cents: number) => (cents / 100).toFixed(2);
const toCents = (v: string) => Math.round((Number(v.replace(/[$,\s]/g, "")) || 0) * 100);

const STAGE_TONES: Record<LevelStage, string> = { active: "ok", ending_soon: "warn", billed: "warn", paused: "warn", ended: "", cancelled: "bad" };
/** Where an agreement stands, in a badge ("Needs settle-up" once its last invoice is made, or it's cancelled). */
export function LevelStageBadge({ a }: { a: Pick<AgreementSummary, "stage" | "needsSettle"> }) {
  return (
    <span className="row" style={{ gap: 4, display: "inline-flex" }}>
      <span className={`badge ${STAGE_TONES[a.stage]}`}>{LEVEL_STAGE_LABELS[a.stage]}</span>
      {a.needsSettle && <span className="badge warn" title="Bill the difference, give credit, or let it go">Needs settle-up</span>}
    </span>
  );
}

/** "Customer is $60 ahead / behind" (office only; it swings during the year by design). */
export function Standing({ diffCents }: { diffCents: number }) {
  const text = levelStandingText(diffCents, formatMoney);
  return <span className={diffCents < 0 ? "warn-text" : undefined} title="Billed so far against the covered work done so far, at the agreement's prices. Only the office sees this.">{text}</span>;
}

export function Dialog({ title, children, onClose, wide }: { title: string; children: ReactNode; onClose: () => void; wide?: boolean }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);
  return (
    <div className="cal-modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="cal-modal card stack" role="dialog" aria-modal="true" aria-label={title} style={{ width: `min(${wide ? 860 : 620}px, 100%)` }}>
        <h2 style={{ margin: 0 }}>{title}</h2>
        {children}
      </div>
    </div>
  );
}

type Draft = { serviceTypeId: string; description: string; visits: string; total: string };
export type AgreementPreset = {
  customer?: { id: string; name: string }; propertyId?: string; name?: string; services?: ServiceRow[];
  propertyPackageId?: string; seriesId?: string; from?: string;
};

/**
 * New, edit or extend. Shows Each Invoice and Total of All Invoices as the numbers change, and the dates. Once
 * invoices are made, the first date stays and the invoices still to come take up any change.
 */
export function AgreementForm({ agreement, preset, today, onSaved, onCancel }: {
  agreement?: AgreementDetail; preset?: AgreementPreset; today: string; onSaved: (a: AgreementDetail) => void; onCancel: () => void;
}) {
  const started = !!agreement && agreement.billedCount > 0;
  const [customer, setCustomer] = useState<{ id: string; name: string } | null>(agreement?.customer ?? preset?.customer ?? null);
  const [propertyId, setPropertyId] = useState(agreement?.propertyId ?? preset?.propertyId ?? "");
  const [name, setName] = useState(agreement?.name ?? preset?.name ?? "");
  const [reference, setReference] = useState(agreement?.reference ?? "");
  const [rows, setRows] = useState<Draft[]>(() => (agreement?.services ?? preset?.services ?? [{ serviceTypeId: "", description: "", visits: 1, totalCents: 0 }])
    .map((s) => ({ serviceTypeId: s.serviceTypeId, description: s.description, visits: String(s.visits), total: s.totalCents ? dollars(s.totalCents) : "" })));
  const [discount, setDiscount] = useState(agreement?.discountCents ? dollars(agreement.discountCents) : "");
  const [first, setFirst] = useState(agreement?.firstBillDate ?? (() => { const [y, m] = today.split("-").map(Number); return new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10); })());
  const [count, setCount] = useState(String(agreement?.invoiceCount ?? 12));
  const [autoCreate, setAutoCreate] = useState(agreement?.autoCreate ?? true);
  const [notes, setNotes] = useState(agreement?.notes ?? "");
  const services = useApi<{ id: string; name: string; active: boolean; invoiceDescription: string | null }[]>("/service-types");
  const detail = useApi<any>(customer ? `/customers/${customer.id}` : null);
  const properties: { id: string; street: string; name: string | null }[] = currentProperties(detail.data?.properties);
  useEffect(() => { if (!agreement && !propertyId && properties.length === 1) setPropertyId(properties[0].id); }, [properties.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const act = useAction();

  const n = Math.min(LEVEL_MAX_INVOICES, Math.max(0, Math.floor(Number(count) || 0)));
  const terms = { services: rows.filter((r) => r.serviceTypeId).map((r) => ({ serviceTypeId: r.serviceTypeId, visits: Math.max(1, Math.floor(Number(r.visits) || 1)), totalCents: toCents(r.total) })), discountCents: toCents(discount), invoiceCount: n };
  const preview = useMemo(() => levelPreview(terms), [JSON.stringify(terms)]); // eslint-disable-line react-hooks/exhaustive-deps
  const dates = n > 0 && /^\d{4}-\d{2}-\d{2}$/.test(first) ? levelSchedule(first, n) : [];
  const pastDue = !started ? dates.filter((d) => d < today).length : 0;
  const leftAfterBilled = agreement && started ? Math.max(0, n - agreement.billedCount) : null;
  const restCents = agreement && started ? preview.totalCents - agreement.billedCents : null;

  const pick = (i: number, id: string) => {
    const s = services.data?.find((x) => x.id === id);
    setRows((rs) => rs.map((r, k) => (k === i ? { ...r, serviceTypeId: id, description: !r.description || services.data?.some((x) => x.name === r.description) ? s?.name ?? "" : r.description } : r)));
  };
  const set = (i: number, patch: Partial<Draft>) => setRows((rs) => rs.map((r, k) => (k === i ? { ...r, ...patch } : r)));

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    act.run(async () => {
      if (!customer) throw new Error("Pick the customer");
      const body = {
        propertyId: propertyId || null, reference: reference || null, name, notes: notes || null, autoCreate,
        services: rows.filter((r) => r.serviceTypeId || r.total).map((r) => ({ serviceTypeId: r.serviceTypeId, description: r.description, visits: Math.floor(Number(r.visits) || 0), totalCents: toCents(r.total) })),
        discountCents: toCents(discount), firstBillDate: first, invoiceCount: n,
      };
      const saved = agreement
        ? await api<AgreementDetail>(`/level-billing/${agreement.id}`, { method: "PUT", body })
        : await api<AgreementDetail>("/level-billing", { body: { ...body, customerId: customer.id, propertyPackageId: preset?.propertyPackageId, seriesId: preset?.seriesId } });
      onSaved(saved);
    });
  };

  return (
    <form className="card stack" onSubmit={submit}>
      {preset?.from && !agreement && <p className="notice" style={{ margin: 0 }}>{preset.from}</p>}
      <div className="formgrid">
        {customer ? (
          <div className="stack" style={{ gap: 4 }}>
            <span className="todo-label">Customer *</span>
            <div className="row"><strong>{customer.name}</strong>{!agreement && !preset?.propertyPackageId && !preset?.seriesId && <button type="button" className="linkbtn" onClick={() => { setCustomer(null); setPropertyId(""); }}>Change</button>}</div>
          </div>
        ) : <CustomerPicker label="Customer *" onPick={(c) => { setCustomer({ id: c.id, name: c.name }); setPropertyId(""); }} />}
        {customer && (
          <label>Property
            <select value={propertyId} onChange={(e) => setPropertyId(e.target.value)} disabled={!!preset?.propertyPackageId}>
              <option value="">Any of the customer&apos;s properties</option>
              {properties.map((p) => <option key={p.id} value={p.id}>{p.street}{p.name ? ` (${p.name})` : ""}</option>)}
            </select>
          </label>
        )}
        <label>Name on the invoices *<input required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} placeholder={`${today.slice(0, 4)} Lawn Program`} /></label>
        <label>Your reference code<input maxLength={60} value={reference} onChange={(e) => setReference(e.target.value)} placeholder="Optional" /><span className="muted field-hint">Crewdesk numbers them LB-1, LB-2… too.</span></label>
      </div>

      <div className="stack" style={{ gap: 6 }}>
        <span className="todo-label">Services it covers</span>
        <span className="muted field-hint">Price each for the whole term (7 rounds for $420, not $60 a round). Work orders on this agreement don&apos;t invoice these services; anything else on them is invoiced as usual.</span>
        <div className="tablewrap">
          <table className="lb-services">
            <thead><tr><th>Service</th><th>Name on the invoice</th><th style={{ width: 110 }}>Visits planned</th><th style={{ width: 140 }}>Price for the term</th><th style={{ width: 40 }} /></tr></thead>
            <tbody>{rows.map((r, i) => (
              <tr key={i}>
                <td>
                  <select aria-label={`Service ${i + 1}`} value={r.serviceTypeId} onChange={(e) => pick(i, e.target.value)} required>
                    <option value="">Pick a service</option>
                    {(services.data ?? []).filter((s) => s.active || s.id === r.serviceTypeId).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </select>
                </td>
                <td><input aria-label={`Service ${i + 1} name`} required maxLength={200} value={r.description} onChange={(e) => set(i, { description: e.target.value })} /></td>
                <td><input aria-label={`Service ${i + 1} visits`} inputMode="numeric" value={r.visits} onChange={(e) => set(i, { visits: e.target.value })} /></td>
                <td><input aria-label={`Service ${i + 1} price`} inputMode="decimal" value={r.total} onChange={(e) => set(i, { total: e.target.value })} placeholder="0.00" /></td>
                <td>{rows.length > 1 && <button type="button" className="btn" aria-label={`Take off service ${i + 1}`} onClick={() => setRows((rs) => rs.filter((_, k) => k !== i))}>×</button>}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
        <div><button type="button" className="btn" onClick={() => setRows((rs) => [...rs, { serviceTypeId: "", description: "", visits: "1", total: "" }])}>Add a service</button></div>
      </div>

      <div className="formgrid">
        <label>Discount off the whole term<input inputMode="decimal" value={discount} onChange={(e) => setDiscount(e.target.value)} placeholder="0.00" /><span className="muted field-hint">Spread over the invoices like the rest. The customer&apos;s usual discount isn&apos;t added.</span></label>
        <label>First invoice on *
          <input type="date" required value={first} onChange={(e) => setFirst(e.target.value)} disabled={started} />
          <span className="muted field-hint">{started ? "Its first invoice is made, so this stays." : "The rest come on the same day of each month (the 31st means the last day of shorter months)."}</span>
        </label>
        <label>Number of monthly invoices *<input inputMode="numeric" required value={count} onChange={(e) => setCount(e.target.value)} />
          {agreement && started && <span className="muted field-hint">{agreement.billedCount} made so far. More extends it; fewer shortens it.</span>}
        </label>
      </div>
      <label className="check"><input type="checkbox" checked={autoCreate} onChange={(e) => setAutoCreate(e.target.checked)} /> Make each invoice automatically on its date</label>
      <span className="muted field-hint" style={{ marginTop: -6 }}>They go out on the customer&apos;s auto-send schedule (or wait as drafts on Invoices), and autopay charges a saved card as usual.</span>
      <label>Notes for the office<textarea rows={2} maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} /></label>

      <div className="lb-totals" role="status">
        {agreement && started ? (
          <>
            <div><span className="muted">Billed so far</span><strong>{formatMoney(agreement.billedCents)}</strong></div>
            <div><span className="muted">Each invoice left ({leftAfterBilled})</span><strong>{leftAfterBilled ? formatMoney(Math.floor((restCents ?? 0) / leftAfterBilled)) : "—"}</strong></div>
            <div><span className="muted">Total of all invoices</span><strong>{formatMoney(preview.totalCents)}</strong></div>
          </>
        ) : (
          <>
            <div><span className="muted">Each invoice</span><strong>{formatMoney(preview.eachCents)}</strong>{preview.lastCents !== preview.eachCents && preview.invoices > 1 && <span className="muted"> (last {formatMoney(preview.lastCents)})</span>}</div>
            <div><span className="muted">Total of all invoices</span><strong>{formatMoney(preview.totalCents)}</strong></div>
            <div><span className="muted">Invoices</span><strong>{dates.length ? `${day(dates[0])} to ${day(dates[dates.length - 1])}` : "—"}</strong></div>
          </>
        )}
        <span className="muted" style={{ fontSize: 12 }}>Before any sales tax.</span>
      </div>
      {pastDue > 0 && autoCreate && <p className="warn-text" style={{ margin: 0 }}>{pastDue} invoice{pastDue === 1 ? " is" : "s are"} dated before today, so {pastDue === 1 ? "it's" : "they're"} made at the next daily check (dated that day).</p>}
      <ErrorBox error={act.error} />
      <div className="row">
        <button type="submit" className="btn primary" disabled={act.busy}>{act.busy ? "Saving…" : agreement ? "Save" : "Create Agreement"}</button>
        <button type="button" className="btn" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

/** Settling up: Crewdesk suggests (credit what was billed beyond the work done, or bill the work beyond what was billed); the office picks. */
export function SettleDialog({ a, onClose, onDone }: { a: AgreementDetail; onClose: () => void; onDone: (a: AgreementDetail) => void }) {
  const suggest = a.settleUp ?? { kind: "none" as const, amountCents: 0 };
  const [kind, setKind] = useState<LevelSettleKind>(suggest.kind);
  const [amount, setAmount] = useState(suggest.amountCents ? dollars(suggest.amountCents) : "");
  const [note, setNote] = useState("");
  const act = useAction();
  const open = a.openWorkOrders.length;
  return (
    <Dialog title={`Settle Up ${a.label}`} onClose={onClose}>
      <dl className="facts">
        <dt>Billed</dt><dd>{formatMoney(a.billedCents)} on {a.invoices.filter((i) => i.levelIndex != null && i.status !== "void").length} invoices (before tax)</dd>
        <dt>Work done</dt><dd>{formatMoney(a.workCents)} at the agreement&apos;s prices</dd>
        <dt>Difference</dt><dd><Standing diffCents={a.diffCents} /></dd>
      </dl>
      <p className="todo-preview" style={{ margin: 0 }}>
        {suggest.kind === "credit" ? `Suggested: give ${formatMoney(suggest.amountCents)} credit (billed for work that wasn't done).`
          : suggest.kind === "invoice" ? `Suggested: a final invoice for ${formatMoney(suggest.amountCents)} (work done beyond what was billed).`
            : "Billed and done come out even: nothing to settle."}
      </p>
      <fieldset className="stack" style={{ gap: 6, border: 0, padding: 0, margin: 0 }}>
        {LEVEL_SETTLE_KINDS.map((k) => (
          <label key={k} className="check"><input type="radio" name="settle" checked={kind === k} onChange={() => setKind(k)} /> {LEVEL_SETTLE_LABELS[k]}</label>
        ))}
      </fieldset>
      {kind !== "none" && <label style={{ maxWidth: 240 }}>Amount<input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>}
      <label>Note (office only)<input maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} /></label>
      {kind === "invoice" && <p className="muted" style={{ margin: 0 }}>A draft invoice is made for you to check and send.</p>}
      {kind === "credit" && <p className="muted" style={{ margin: 0 }}>The credit goes on the customer&apos;s account and pays their next invoices (or refund it from there).</p>}
      {open > 0 && <p className="muted" style={{ margin: 0 }}>Its {open} open work order{open === 1 ? " is" : "s are"} invoiced as usual from now on.</p>}
      <ErrorBox error={act.error} />
      <div className="row">
        <button type="button" className="btn primary" disabled={act.busy}
          onClick={() => act.run(async () => onDone(await api<AgreementDetail>(`/level-billing/${a.id}/settle`, { body: { kind, amountCents: kind === "none" ? 0 : toCents(amount), note: note || null } })))}>
          {act.busy ? "Saving…" : "Settle Up"}
        </button>
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
      </div>
    </Dialog>
  );
}

/** The customer page: their level billing agreements, and a link to add one. */
export function CustomerLevelBilling({ customerId }: { customerId: string }) {
  const list = useApi<{ agreements: AgreementSummary[] }>(`/level-billing?customerId=${customerId}`);
  if (!list.data) return null;
  const rows = list.data.agreements;
  const shown = rows.filter((a) => a.stage !== "ended" && a.stage !== "cancelled" || a.needsSettle);
  const old = rows.length - shown.length;
  return (
    <div className="card stack">
      <div className="row box-head">
        <h2 style={{ fontSize: 16, margin: 0 }}>Level Billing</h2>
        <Link className="btn" href={`/level-billing/new?customerId=${customerId}`}>Add</Link>
        <BoxTools name="Level Billing" />
      </div>
      {shown.length ? (
        <ul className="plain-list">{shown.map((a) => (
          <li key={a.id}>
            <div className="row" style={{ justifyContent: "space-between" }}><span><Link href={`/level-billing/${a.id}`}>{a.label}</Link> {a.name}</span><LevelStageBadge a={a} /></div>
            <div className="muted" style={{ fontSize: 13 }}>
              {formatMoney(a.eachCents)} a month · {a.billedCount} of {a.invoiceCount} invoices{a.nextBillDate ? ` · next ${day(a.nextBillDate)}` : ""}{a.property ? ` · ${a.property.address}` : ""}
            </div>
            <div style={{ fontSize: 13 }}><Standing diffCents={a.diffCents} /></div>
          </li>
        ))}</ul>
      ) : <p className="muted" style={{ margin: 0 }}>None. A level billing agreement bills the same amount every month, however many visits happen.</p>}
      {old > 0 && <Link className="muted" style={{ fontSize: 13 }} href="/level-billing">{old} ended or cancelled</Link>}
    </div>
  );
}
