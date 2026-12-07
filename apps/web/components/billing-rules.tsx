"use client";
import { useState } from "react";
import {
  DEFAULT_ESTIMATE_DEPOSIT, DEFAULT_ESTIMATE_REMINDERS, DEPOSIT_FOR, type EstimateReminderSettings, DEPOSIT_FOR_LABELS, describeDepositRule, type EstimateDepositSettings,
  DEFAULT_SEND_SCHEDULE, SEND_WEEKDAYS, describeLateFeeRule, describeSchedule, effectiveLateFeeRules, effectiveSchedule,
  type AutoSendSettings, type LateFeeRule, type LateFeeSettings, type SendSchedule,
} from "@crewdesk/shared";
import { api } from "@/lib/api";
import { useAction, useApi } from "@/lib/hooks";
import { ErrorBox } from "@/components/ui";

/**
 * Late fee steps and auto-send schedules (like Homeworks' Invoice Settings): the editors, the
 * company's cards for Settings, and a customer's own choices for their page.
 */

type RuleDraft = { days: string; kind: "amount" | "percent"; value: string };
const toDraft = (r: LateFeeRule): RuleDraft => ({ days: String(r.days), kind: r.kind, value: r.kind === "amount" ? (r.value / 100).toFixed(2) : String(r.value) });
const fromDraft = (d: RuleDraft): LateFeeRule => ({ days: Number(d.days), kind: d.kind, value: d.kind === "amount" ? Math.round(Number(String(d.value).replace(/[$,]/g, "")) * 100) : Number(d.value) });

/** The steps: "after N days, add $X / X%". */
export function LateFeeRulesEditor({ rules, onChange }: { rules: RuleDraft[]; onChange: (r: RuleDraft[]) => void }) {
  const set = (i: number, patch: Partial<RuleDraft>) => onChange(rules.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <div className="stack" style={{ gap: 6 }}>
      {rules.map((r, i) => (
        <div key={i} className="row br-rule">
          <label>Days after it&apos;s sent<input inputMode="numeric" value={r.days} onChange={(e) => set(i, { days: e.target.value })} aria-label={`Step ${i + 1} days`} /></label>
          <label>Fee
            <div className="row" style={{ gap: 4, flexWrap: "nowrap" }}>
              <select value={r.kind} onChange={(e) => set(i, { kind: e.target.value as RuleDraft["kind"] })} aria-label={`Step ${i + 1} kind`} style={{ width: "auto" }}>
                <option value="amount">$</option><option value="percent">%</option>
              </select>
              <input inputMode="decimal" value={r.value} onChange={(e) => set(i, { value: e.target.value })} aria-label={`Step ${i + 1} fee`} placeholder={r.kind === "amount" ? "15.00" : "1.5"} />
            </div>
          </label>
          <button type="button" className="btn" aria-label={`Remove step ${i + 1}`} onClick={() => onChange(rules.filter((_, j) => j !== i))}>✕</button>
        </div>
      ))}
      {rules.length < 6 && (
        <div><button type="button" className="btn" onClick={() => onChange([...rules, { days: String((Number(rules.at(-1)?.days) || 0) + 30), kind: "amount", value: "" }])}>Add a step</button></div>
      )}
      <p className="muted" style={{ margin: 0, fontSize: 13 }}>Each step adds its fee once, worked out from the original invoice total, so fees never stack on fees. Paid invoices get none.</p>
    </div>
  );
}

const HOURS = Array.from({ length: 24 }, (_, h) => [h, `${h % 12 === 0 ? 12 : h % 12}:00 ${h < 12 ? "AM" : "PM"}`] as const);

/** Daily (or weekdays), chosen days of the week, or monthly (a date or e.g. the first Monday). */
export function ScheduleEditor({ value, onChange }: { value: SendSchedule; onChange: (s: SendSchedule) => void }) {
  const set = (patch: Partial<SendSchedule>) => onChange({ ...value, ...patch });
  return (
    <div className="stack" style={{ gap: 8 }}>
      <label>How often
        <select value={value.frequency} onChange={(e) => set({ frequency: e.target.value as SendSchedule["frequency"] })} style={{ width: "auto" }}>
          <option value="daily">Daily</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option>
        </select>
      </label>
      {value.frequency === "daily" && (
        <div className="row">
          <label className="check"><input type="radio" checked={!value.weekdaysOnly} onChange={() => set({ weekdaysOnly: false })} /> Every day</label>
          <label className="check"><input type="radio" checked={value.weekdaysOnly} onChange={() => set({ weekdaysOnly: true })} /> Every weekday (Mon–Fri)</label>
        </div>
      )}
      {value.frequency === "weekly" && (
        <div className="row" role="group" aria-label="Days">
          {SEND_WEEKDAYS.map((d, i) => (
            <label key={d} className="check"><input type="checkbox" checked={value.days.includes(i)} onChange={(e) => set({ days: e.target.checked ? [...value.days, i].sort() : value.days.filter((x) => x !== i) })} /> {d.slice(0, 3)}</label>
          ))}
        </div>
      )}
      {value.frequency === "monthly" && (
        <div className="stack" style={{ gap: 6 }}>
          <label className="check"><input type="radio" checked={value.monthMode === "day"} onChange={() => set({ monthMode: "day" })} /> On the
            <select value={value.monthDay} disabled={value.monthMode !== "day"} onChange={(e) => set({ monthDay: Number(e.target.value) })} aria-label="Day of the month" style={{ width: "auto", marginLeft: 6 }}>
              {Array.from({ length: 31 }, (_, i) => <option key={i + 1} value={i + 1}>{i + 1}</option>)}<option value={0}>last day</option>
            </select>
          </label>
          <label className="check"><input type="radio" checked={value.monthMode === "weekday"} onChange={() => set({ monthMode: "weekday" })} /> On the
            <select value={value.nth} disabled={value.monthMode !== "weekday"} onChange={(e) => set({ nth: Number(e.target.value) })} aria-label="Which week" style={{ width: "auto", marginLeft: 6 }}>
              {["First", "Second", "Third", "Fourth", "Last"].map((l, i) => <option key={l} value={i + 1}>{l}</option>)}
            </select>
            <select value={value.weekday} disabled={value.monthMode !== "weekday"} onChange={(e) => set({ weekday: Number(e.target.value) })} aria-label="Weekday" style={{ width: "auto", marginLeft: 6 }}>
              {SEND_WEEKDAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}
            </select>
          </label>
        </div>
      )}
      <span className="muted" style={{ fontSize: 13 }}>{describeSchedule(value)}</span>
    </div>
  );
}

type Billing = { lateFees: LateFeeSettings; autoSend: AutoSendSettings; estimateDeposit?: EstimateDepositSettings };

/** Settings → Customers & billing: the company's late fee steps. */
export function LateFeesCard() {
  const saved = useApi<Billing>("/invoices/settings");
  const [form, setForm] = useState<{ enabled: boolean; emailCustomer: boolean; rules: RuleDraft[] } | null>(null);
  const { busy, error, run } = useAction();
  const [done, setDone] = useState(false);
  if (!saved.data) return null;
  const lf = saved.data.lateFees;
  const f = form ?? { enabled: lf.enabled, emailCustomer: lf.emailCustomer, rules: lf.rules.length ? lf.rules.map(toDraft) : [{ days: "30", kind: "amount" as const, value: "" }] };
  const set = (patch: Partial<typeof f>) => { setForm({ ...f, ...patch }); setDone(false); };
  return (
    <form className="card stack" onSubmit={(e) => { e.preventDefault(); run(async () => { await api("/invoices/settings/late-fees", { method: "PUT", body: { enabled: f.enabled, emailCustomer: f.emailCustomer, rules: f.enabled ? f.rules.map(fromDraft) : f.rules.filter((r) => r.value).map(fromDraft) } }); saved.reload(); setForm(null); setDone(true); }); }}>
      <h2 style={{ fontSize: 16, margin: 0 }}>Late Fees</h2>
      <p className="muted" style={{ margin: 0 }}>Added to unpaid invoices as they get older, like Homeworks. Customers use these unless their page says otherwise. Changing them only affects invoices sent from now on.</p>
      <label className="check"><input type="checkbox" checked={f.enabled} onChange={(e) => set({ enabled: e.target.checked })} /> Add late fees</label>
      {f.enabled && (
        <>
          <LateFeeRulesEditor rules={f.rules} onChange={(rules) => set({ rules })} />
          <label className="check"><input type="checkbox" checked={f.emailCustomer} onChange={(e) => set({ emailCustomer: e.target.checked })} /> Email the customer when a fee is added (with the new balance and a pay link)</label>
        </>
      )}
      <ErrorBox error={error} />
      <div className="row"><button className="btn primary" disabled={busy}>Save late fees</button>{done && <span className="ok-text">Saved</span>}</div>
    </form>
  );
}

/** Settings → Customers & billing: the company's auto-send schedule. */
export function AutoSendCard() {
  const saved = useApi<Billing>("/invoices/settings");
  const [form, setForm] = useState<AutoSendSettings | null>(null);
  const { busy, error, run } = useAction();
  const [done, setDone] = useState(false);
  if (!saved.data) return null;
  const f = form ?? saved.data.autoSend;
  const set = (patch: Partial<AutoSendSettings>) => { setForm({ ...f, ...patch }); setDone(false); };
  return (
    <form className="card stack" onSubmit={(e) => { e.preventDefault(); run(async () => { await api("/invoices/settings/auto-send", { method: "PUT", body: f }); saved.reload(); setForm(null); setDone(true); }); }}>
      <h2 style={{ fontSize: 16, margin: 0 }}>Auto-Send Invoices</h2>
      <p className="muted" style={{ margin: 0 }}>On send days, each customer&apos;s draft invoices go out the way they get invoices (email and/or the print queue). Customers use this unless their page says otherwise.</p>
      <label className="check"><input type="checkbox" checked={f.enabled} onChange={(e) => set({ enabled: e.target.checked })} /> Send invoices automatically</label>
      {f.enabled && (
        <>
          <ScheduleEditor value={f.schedule} onChange={(schedule) => set({ schedule })} />
          <label>At
            <select value={f.hour} onChange={(e) => set({ hour: Number(e.target.value) })} style={{ width: "auto" }}>{HOURS.map(([h, l]) => <option key={h} value={h}>{l}</option>)}</select>
          </label>
          <label className="check"><input type="checkbox" checked={f.invoiceWorkOrders} onChange={(e) => set({ invoiceWorkOrders: e.target.checked })} /> First make invoices for their finished work orders that aren&apos;t on one yet</label>
          <p className="muted" style={{ margin: 0, fontSize: 13 }}>You get a notification with what was sent, and anything that couldn&apos;t be (e.g. a missing PO number).</p>
        </>
      )}
      <ErrorBox error={error} />
      <div className="row"><button className="btn primary" disabled={busy}>Save auto-send</button>{done && <span className="ok-text">Saved</span>}</div>
    </form>
  );
}

/** On a customer's page: what late fees and auto-sending they get (in words). */
export function describeCustomerRules(c: any, company: Billing | undefined) {
  if (!company) return { lateFees: "…", autoSend: "…" };
  const rules = effectiveLateFeeRules(company.lateFees, c.lateFeeMode, c.lateFeeRules);
  const sched = effectiveSchedule(company.autoSend, c.autoSendMode, c.autoSendSchedule);
  const tag = (mode: string, def: string) => (mode === "default" ? ` (${def})` : "");
  return {
    lateFees: (rules.length ? rules.map(describeLateFeeRule).join("; ") : "None") + tag(c.lateFeeMode, "company default"),
    autoSend: (sched ? describeSchedule(sched) : "Off") + tag(c.autoSendMode, "company default"),
  };
}

/** On a customer's page: their own late fee and auto-send choices. */
export function CustomerBillingRules({ customer, onSaved, onCancel }: { customer: any; onSaved: () => void; onCancel: () => void }) {
  const company = useApi<Billing>("/invoices/settings").data;
  const [lateFeeMode, setLateFeeMode] = useState<string>(customer.lateFeeMode ?? "default");
  const [rules, setRules] = useState<RuleDraft[]>((customer.lateFeeRules ?? []).map(toDraft));
  const [autoSendMode, setAutoSendMode] = useState<string>(customer.autoSendMode ?? "default");
  const [schedule, setSchedule] = useState<SendSchedule>(customer.autoSendSchedule ?? company?.autoSend.schedule ?? DEFAULT_SEND_SCHEDULE);
  const { busy, error, run } = useAction();
  const companyRules = company ? (company.lateFees.enabled && company.lateFees.rules.length ? company.lateFees.rules.map(describeLateFeeRule).join("; ") : "none") : "…";
  const companySend = company ? (company.autoSend.enabled ? describeSchedule(company.autoSend.schedule) : "off") : "…";
  return (
    <div className="card inset stack">
      <strong>Late fees</strong>
      {([["default", `Company default (${companyRules})`], ["none", "No late fees for this customer"], ["custom", "Their own steps"]] as const).map(([k, l]) => (
        <label key={k} className="check"><input type="radio" name="lfm" checked={lateFeeMode === k} onChange={() => { setLateFeeMode(k); if (k === "custom" && !rules.length) setRules([{ days: "30", kind: "amount", value: "" }]); }} /> {l}</label>
      ))}
      {lateFeeMode === "custom" && <LateFeeRulesEditor rules={rules} onChange={setRules} />}
      <strong>Auto-send invoices</strong>
      {([["default", `Company default (${companySend})`], ["off", "Don't send their invoices automatically"], ["custom", "Their own schedule"]] as const).map(([k, l]) => (
        <label key={k} className="check"><input type="radio" name="asm" checked={autoSendMode === k} onChange={() => setAutoSendMode(k)} /> {l}</label>
      ))}
      {autoSendMode === "custom" && <ScheduleEditor value={schedule} onChange={setSchedule} />}
      <p className="muted" style={{ margin: 0, fontSize: 13 }}>Late fee changes apply to invoices sent from now on.</p>
      <ErrorBox error={error} />
      <div className="row">
        <button type="button" className="btn primary" disabled={busy} onClick={() => run(async () => {
          await api(`/customers/${customer.id}/billing-rules`, { method: "PUT", body: { lateFeeMode, lateFeeRules: lateFeeMode === "custom" ? rules.map(fromDraft) : [], autoSendMode, autoSendSchedule: autoSendMode === "custom" ? schedule : null } });
          onSaved();
        })}>Save</button>
        <button type="button" className="btn" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}

/** Settings → Customers & billing: who needs a deposit to accept an estimate (like Homeworks' Estimate Settings). */
export function EstimateDepositCard() {
  const saved = useApi<Billing>("/invoices/settings");
  const [form, setForm] = useState<{ requireFor: EstimateDepositSettings["requireFor"]; min: string; kind: "amount" | "percent"; value: string } | null>(null);
  const { busy, error, run } = useAction();
  const [done, setDone] = useState(false);
  if (!saved.data) return null;
  const d = saved.data.estimateDeposit ?? DEFAULT_ESTIMATE_DEPOSIT;
  const f = form ?? { requireFor: d.requireFor, min: d.minTotalCents ? (d.minTotalCents / 100).toFixed(2) : "", kind: d.kind, value: d.value ? (d.kind === "amount" ? (d.value / 100).toFixed(2) : String(d.value)) : "" };
  const set = (patch: Partial<typeof f>) => { setForm({ ...f, ...patch }); setDone(false); };
  const cents = (x: string) => Math.round(Number(String(x).replace(/[$,]/g, "")) * 100) || 0;
  const body = { requireFor: f.requireFor, minTotalCents: cents(f.min), kind: f.kind, value: f.kind === "amount" ? cents(f.value) : Number(f.value) || 0 };
  return (
    <form className="card stack" onSubmit={(e) => { e.preventDefault(); run(async () => { await api("/invoices/settings/estimate-deposit", { method: "PUT", body }); saved.reload(); setForm(null); setDone(true); }); }}>
      <h2 style={{ fontSize: 16, margin: 0 }}>Deposits on Estimates</h2>
      <p className="muted" style={{ margin: 0 }}>The customer pays it online as they accept (card or bank account). It goes on their account as a prepayment and is used on their invoices. An estimate can need none or have its own instead.</p>
      <label>Require a deposit to accept from
        <select value={f.requireFor} onChange={(e) => set({ requireFor: e.target.value as typeof f.requireFor })} style={{ width: "auto" }}>
          {DEPOSIT_FOR.map((k) => <option key={k} value={k}>{DEPOSIT_FOR_LABELS[k]}</option>)}
        </select>
      </label>
      {f.requireFor !== "none" && (
        <div className="row" style={{ alignItems: "flex-end" }}>
          <label>On estimates of at least ($)<input inputMode="decimal" value={f.min} onChange={(e) => set({ min: e.target.value })} placeholder="0.00 (any)" style={{ width: 140 }} /></label>
          <label>Deposit
            <div className="row" style={{ gap: 4, flexWrap: "nowrap" }}>
              <select value={f.kind} onChange={(e) => set({ kind: e.target.value as "amount" | "percent" })} aria-label="Deposit type" style={{ width: "auto" }}><option value="percent">%</option><option value="amount">$</option></select>
              <input inputMode="decimal" value={f.value} onChange={(e) => set({ value: e.target.value })} aria-label="Deposit amount" placeholder={f.kind === "percent" ? "25" : "100.00"} style={{ width: 110 }} />
            </div>
          </label>
        </div>
      )}
      {f.requireFor !== "none" && body.value > 0 && <span className="muted" style={{ fontSize: 13 }}>{DEPOSIT_FOR_LABELS[f.requireFor]}: {describeDepositRule(body)}.{f.requireFor === "new" ? " New means no invoices sent to them yet." : ""}</span>}
      <p className="muted" style={{ margin: 0, fontSize: 13 }}>Without online payments (Settings → Integrations → Stripe), customers still accept, and you&apos;re told to collect the deposit.</p>
      <ErrorBox error={error} />
      <div className="row"><button className="btn primary" disabled={busy}>Save deposits</button>{done && <span className="ok-text">Saved</span>}</div>
    </form>
  );
}

/**
 * Settings → Customers & billing: estimates with a package (start it as soon as the customer accepts, or wait for the
 * office), and reminders for estimates nobody has answered (off until turned on).
 */
export function EstimateSettingsCard() {
  const saved = useApi<Billing & { startPackagesOnAccept?: boolean; estimateReminders?: EstimateReminderSettings; bundleDiscount?: { minServices: number; percent: number } | null }>("/invoices/settings");
  const [form, setForm] = useState<{ start: boolean; enabled: boolean; first: string; every: string; max: string; bundle: boolean; bundleMin: string; bundlePercent: string } | null>(null);
  const { busy, error, run } = useAction();
  const [done, setDone] = useState(false);
  if (!saved.data) return null;
  const r = { ...DEFAULT_ESTIMATE_REMINDERS, ...(saved.data.estimateReminders ?? {}) };
  const rule = saved.data.bundleDiscount ?? null;
  const f = form ?? { start: !!saved.data.startPackagesOnAccept, enabled: r.enabled, first: String(r.firstAfterDays), every: String(r.everyDays), max: String(r.max), bundle: !!rule, bundleMin: String(rule?.minServices ?? 3), bundlePercent: rule ? String(rule.percent) : "" };
  const set = (patch: Partial<typeof f>) => { setForm({ ...f, ...patch }); setDone(false); };
  const n = (x: string) => Math.max(1, Math.round(Number(x) || 1));
  const plan = `The first ${n(f.first)} day${n(f.first) === 1 ? "" : "s"} after it's sent${n(f.max) > 1 ? `, then every ${n(f.every)} day${n(f.every) === 1 ? "" : "s"}, up to ${n(f.max)} in all` : ""}.`;
  return (
    <form className="card stack" onSubmit={(e) => {
      e.preventDefault();
      run(async () => {
        if (f.bundle && !(Number(f.bundlePercent) > 0)) throw new Error("Give the bundle discount's percent, or untick it");
        await api("/invoices/settings/estimates", { method: "PUT", body: {
          startPackagesOnAccept: f.start, estimateReminders: { enabled: f.enabled, firstAfterDays: n(f.first), everyDays: n(f.every), max: n(f.max) },
          bundleDiscount: f.bundle ? { minServices: Math.max(2, n(f.bundleMin)), percent: Number(f.bundlePercent) } : null,
        } });
        saved.reload(); setForm(null); setDone(true);
      });
    }}>
      <h2 style={{ fontSize: 16, margin: 0 }}>Estimates</h2>
      <label className="check"><input type="checkbox" checked={f.start} onChange={(e) => set({ start: e.target.checked })} /> Start a package as soon as the customer accepts its estimate</label>
      <span className="muted field-hint" style={{ marginTop: -6 }}>The property goes on the package at the quoted prices (each round on the waiting list in its window), and each add-on they chose becomes a one-time work order on the waiting list. Left off, the office clicks Start the Package on the estimate.</span>
      <label className="check"><input type="checkbox" checked={f.enabled} onChange={(e) => set({ enabled: e.target.checked })} /> Remind customers about estimates they haven&apos;t answered</label>
      {f.enabled && (
        <>
          <div className="row" style={{ alignItems: "flex-end" }}>
            <label>First reminder after (days)<input inputMode="numeric" value={f.first} onChange={(e) => set({ first: e.target.value })} style={{ width: 90 }} /></label>
            <label>Then every (days)<input inputMode="numeric" value={f.every} onChange={(e) => set({ every: e.target.value })} style={{ width: 90 }} /></label>
            <label>Up to (reminders)<input inputMode="numeric" value={f.max} onChange={(e) => set({ max: e.target.value })} style={{ width: 90 }} /></label>
          </div>
          <span className="muted" style={{ fontSize: 13 }}>{plan} Each goes the way the estimate was sent (email, text or both), using the Estimate reminders templates in Resources → Templates. They stop when the customer answers or the estimate passes its good-until date.</span>
        </>
      )}
      <label className="check"><input type="checkbox" checked={f.bundle} onChange={(e) => set({ bundle: e.target.checked })} /> Bundle discount: a percent off when a customer takes several services</label>
      {f.bundle && (
        <>
          <div className="row" style={{ alignItems: "flex-end" }}>
            <label>Percent off<input inputMode="decimal" value={f.bundlePercent} onChange={(e) => set({ bundlePercent: e.target.value })} placeholder="10" style={{ width: 90 }} /></label>
            <label>For this many services or more<input inputMode="numeric" value={f.bundleMin} onChange={(e) => set({ bundleMin: e.target.value })} style={{ width: 90 }} /></label>
          </div>
          <span className="muted" style={{ fontSize: 13 }}>New estimates get it by themselves once enough different services are on them (a package counts as one), and the customer sees it come on as they tick add-ons online. It can be unticked on any one estimate. Estimates already made keep the rule they were made under, so changing this never changes an estimate a customer already has.</span>
        </>
      )}
      <ErrorBox error={error} />
      <div className="row"><button className="btn primary" disabled={busy}>Save</button>{done && <span className="ok-text">Saved</span>}</div>
    </form>
  );
}
