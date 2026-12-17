"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Fragment, Suspense, useEffect, useState } from "react";
import { BACK_REASONS, BACK_REASON_LABELS, VISIT_STATUS_LABELS, formatMoney, visitNumber, type CloseoutCounts, type VisitStatus } from "@crewdesk/shared";
import { api, fmtDate, fmtDateTime } from "@/lib/api";
import { useAction, useApi } from "@/lib/hooks";
import { Empty, ErrorBox, PageHead } from "@/components/ui";
import { CallbackBadge, CorrectTimes } from "@/components/visit-extras";

type Row = {
  id: string; number: number; title: string; kind: string; status: string; customer: { id: string; name: string }; address: string;
  crew: string | null; crewColor: string | null; totalCents: number;
};
type Done = Row & {
  startedAt: string | null; completedAt: string | null; minutes: number | null; budgetedMinutes: number | null; finishedBy: string | null;
  timesEdited: boolean; odd: string | null; billable: boolean; billableCents: number; invoiced: boolean; invoiceId: string | null;
};
type Day = {
  date: string; today: string; future: boolean;
  closed: { at: string; by: string | null; note: string | null; summary: CloseoutCounts } | null;
  counts: CloseoutCounts;
  notDone: (Row & { startedAt: string | null; /** Started, then stopped for now. */ stopped?: boolean; pauseReason?: string | null })[]; completed: Done[]; skipped: (Row & { reason: string | null })[];
  toInvoiceIds: string[];
  waiting: { date: string; workOrders: number; notDone: number }[];
};

const plus = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const longDay = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString([], { weekday: "long", month: "long", day: "numeric", year: "numeric" });
const clock = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "—");
const span = (m: number | null) => (m == null ? "—" : m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`);
const n = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/**
 * Close Out Day: the office goes through a day once it's over. What's still not done is finished, skipped or moved;
 * times that look wrong are corrected; the finished work is invoiced; then the day is closed.
 */
function CloseOut() {
  const router = useRouter();
  const params = useSearchParams();
  const asked = params.get("date");
  const day = useApi<Day>(`/closeout${asked ? `?date=${asked}` : ""}`);
  const d = day.data;
  useEffect(() => { setPicked(new Set()); setTimesFor(null); }, [asked]);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [moveTo, setMoveTo] = useState("");
  const [back, setBack] = useState<(typeof BACK_REASONS)[number]>("other");
  const [timesFor, setTimesFor] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const act = useAction();
  const go = (date: string) => { setPicked(new Set()); setNotice(null); setTimesFor(null); router.replace(`/close-out?date=${date}`, { scroll: false }); };

  // Ticks are dropped for work orders that are no longer on the list (moved, or finished from another screen).
  useEffect(() => {
    if (!d) return;
    const here = new Set(d.notDone.map((r) => r.id));
    setPicked((p) => (([...p].every((id) => here.has(id))) ? p : new Set([...p].filter((id) => here.has(id)))));
    if (!moveTo || moveTo <= d.date) setMoveTo(d.today > d.date ? d.today : plus(d.date, 1));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [d]);

  if (day.error) return <><PageHead title="Close Out Day" /><ErrorBox error={day.error} /></>;
  if (!d) return <><PageHead title="Close Out Day" /><p className="muted">Loading…</p></>;

  const c = d.counts;
  const ids = [...picked];
  const all = d.notDone.length > 0 && picked.size === d.notDone.length;
  const after = async (message: string) => { setNotice(message); setPicked(new Set()); await day.reload(); };
  const canClose = !d.closed && !d.future && c.notDone === 0;

  return (
    <div data-closeout={d.date}>
      <PageHead title="Close Out Day" sub="Go through a day once it's over: finish, skip or move what's left, check the times, invoice the work, then close the day.">
        <div className="row" style={{ flexWrap: "nowrap" }}>
          <button type="button" className="btn" onClick={() => go(plus(d.date, -1))} aria-label="The day before">←</button>
          <input type="date" style={{ width: 170 }} value={d.date} max={d.today} onChange={(e) => e.target.value && go(e.target.value)} aria-label="Day" />
          <button type="button" className="btn" disabled={d.date >= d.today} onClick={() => go(plus(d.date, 1))} aria-label="The day after">→</button>
          {d.date !== d.today && <button type="button" className="btn" onClick={() => go(d.today)}>Today</button>}
        </div>
      </PageHead>

      <h2 style={{ marginTop: 0 }}>{longDay(d.date)}{d.date === d.today ? " (today)" : ""}</h2>

      {d.closed && (
        <div className="alert ok row" style={{ justifyContent: "space-between" }} data-closed>
          <span>
            <strong>Closed</strong>{d.closed.by ? ` by ${d.closed.by}` : ""} on {fmtDateTime(d.closed.at)}.
            {" "}When it was closed: {n(d.closed.summary.completed, "completed work order")}, {d.closed.summary.skipped} skipped, {formatMoney(d.closed.summary.completedCents)} of work.
            {d.closed.note ? <span style={{ display: "block" }}>Note: {d.closed.note}</span> : null}
          </span>
          <button type="button" className="btn" disabled={act.busy} onClick={() => act.run(async () => { await api(`/closeout/${d.date}`, { method: "DELETE" }); await after("The day is open again."); })}>Reopen the day</button>
        </div>
      )}
      {d.future && <div className="alert warn">This day hasn&apos;t come yet.</div>}
      {notice && <div className="alert ok" data-closeout-notice>{notice}</div>}
      <ErrorBox error={act.error} />

      <div className="stats" data-closeout-counts>
        <div className="stat"><div className="v">{c.scheduled}</div><div className="l">On the schedule</div></div>
        <div className="stat"><div className="v">{c.completed}</div><div className="l">Completed · {formatMoney(c.completedCents)}</div></div>
        <div className="stat"><div className="v" style={c.notDone ? { color: "var(--bad)" } : undefined}>{c.notDone}</div><div className="l">Not done</div></div>
        <div className="stat"><div className="v">{c.skipped}</div><div className="l">Skipped</div></div>
        <div className="stat"><div className="v" style={c.oddTimes ? { color: "var(--warn)" } : undefined}>{c.oddTimes}</div><div className="l">Times to check</div></div>
        <div className="stat"><div className="v">{c.toInvoice}</div><div className="l">To invoice · {formatMoney(c.toInvoiceCents)}</div></div>
        {c.callbacks > 0 && <div className="stat"><div className="v">{c.callbacks}</div><div className="l">Callbacks</div></div>}
      </div>

      {c.scheduled === 0 && <Empty>Nothing was on the schedule for this day.</Empty>}

      {d.notDone.length > 0 && (
        <div className="card stack" data-not-done>
          <h2 style={{ margin: 0 }}>Not Done ({d.notDone.length})</h2>
          <p className="muted" style={{ margin: 0 }}>Each of these has to be finished, skipped or moved before the day can be closed. Open one to complete or skip it; tick the rest to move them.</p>
          <div className="tablewrap">
            <table>
              <thead><tr>
                <th style={{ width: 28 }}><input type="checkbox" aria-label="Tick all" checked={all} onChange={() => setPicked(all ? new Set() : new Set(d.notDone.map((r) => r.id)))} /></th>
                <th>Work order</th><th>Customer</th><th>Address</th><th>Truck</th><th>Status</th><th style={{ textAlign: "right" }}>Total</th>
              </tr></thead>
              <tbody>
                {d.notDone.map((r) => (
                  <tr key={r.id}>
                    <td><input type="checkbox" aria-label={`Tick ${visitNumber(r.number)}`} checked={picked.has(r.id)} onChange={() => setPicked((p) => { const x = new Set(p); if (x.has(r.id)) x.delete(r.id); else x.add(r.id); return x; })} /></td>
                    <td><Link href={`/visits/${r.id}`}>{visitNumber(r.number)}</Link> {r.title} <CallbackBadge kind={r.kind} /></td>
                    <td><Link href={`/customers/${r.customer.id}`}>{r.customer.name}</Link></td>
                    <td>{r.address}</td>
                    <td>{r.crew ?? <span className="muted">No truck</span>}</td>
                    <td><span className={`badge ${r.status === "on_site" ? "warn" : "info"}`}>{r.stopped ? "Not finished" : VISIT_STATUS_LABELS[r.status as VisitStatus]}</span>{r.stopped ? <span className="muted"> stopped for now{r.pauseReason ? `: ${r.pauseReason}` : ""}</span> : r.status === "on_site" && r.startedAt ? <span className="muted"> since {clock(r.startedAt)}</span> : null}</td>
                    <td style={{ textAlign: "right" }}>{formatMoney(r.totalCents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="row" style={{ alignItems: "flex-end", flexWrap: "wrap" }} data-move-bar>
            <span className="muted" style={{ paddingBottom: 8 }}>{picked.size ? `${picked.size} ticked:` : "Tick work orders, then:"}</span>
            <label>Move to<input type="date" value={moveTo} min={plus(d.date, 1)} onChange={(e) => setMoveTo(e.target.value)} /></label>
            <button type="button" className="btn" disabled={act.busy || !picked.size || !moveTo} onClick={() => act.run(async () => {
              await api("/dispatch/reschedule", { body: { keys: ids.map((id) => `v:${id}`), date: moveTo } });
              await after(`${n(ids.length, "work order")} moved to ${fmtDate(moveTo)}. ${ids.length === 1 ? "It keeps its truck" : "They keep their trucks"}; put ${ids.length === 1 ? "it" : "them"} in order on the dispatch board.`);
            })}>Move to that day</button>
            <label>or back to the waiting list because<select value={back} onChange={(e) => setBack(e.target.value as typeof back)}>{BACK_REASONS.map((r) => <option key={r} value={r}>{BACK_REASON_LABELS[r]}</option>)}</select></label>
            <button type="button" className="btn" disabled={act.busy || !picked.size} onClick={() => act.run(async () => {
              await api("/dispatch/edit", { body: { visitIds: ids, to: "waitlist", reason: back, note: `Not done on ${d.date}` } });
              await after(`${n(ids.length, "work order")} put back on the waiting list. No customer was told.`);
            })}>Back to the waiting list</button>
          </div>
        </div>
      )}

      {d.completed.length > 0 && (
        <div className="card stack" data-completed>
          <div className="row" style={{ justifyContent: "space-between" }}>
            <h2 style={{ margin: 0 }}>Completed ({d.completed.length})</h2>
            {d.toInvoiceIds.length > 0 && (
              <button type="button" className="btn primary" disabled={act.busy} data-invoice-day onClick={() => act.run(async () => {
                const r = await api<{ summary: string }>("/visits/invoice", { body: { ids: d.toInvoiceIds } });
                await after(`Made ${r.summary}. They are drafts: nothing has been sent.`);
              })}>Make draft invoices ({d.toInvoiceIds.length})</button>
            )}
          </div>
          <div className="tablewrap">
            <table>
              <thead><tr><th>Work order</th><th>Customer</th><th>Truck</th><th>Arrived</th><th>Completed</th><th>On site</th><th>Invoice</th><th /></tr></thead>
              <tbody>
                {d.completed.map((r) => (
                  <Fragment key={r.id}>
                    <tr data-odd={r.odd ? "1" : undefined}>
                      <td><Link href={`/visits/${r.id}`}>{visitNumber(r.number)}</Link> {r.title} <CallbackBadge kind={r.kind} /></td>
                      <td><Link href={`/customers/${r.customer.id}`}>{r.customer.name}</Link><span className="muted" style={{ display: "block", fontSize: 12 }}>{r.address}</span></td>
                      <td>{r.crew ?? "—"}{r.finishedBy ? <span className="muted" style={{ display: "block", fontSize: 12 }}>by {r.finishedBy}</span> : null}</td>
                      <td>{clock(r.startedAt)}</td>
                      <td>{clock(r.completedAt)}</td>
                      <td>
                        {span(r.minutes)}{r.budgetedMinutes != null ? <span className="muted"> / {span(r.budgetedMinutes)} budgeted</span> : null}
                        {r.odd && <span className="badge warn" style={{ display: "block", width: "fit-content", marginTop: 2 }} data-odd-flag>{r.odd}</span>}
                        {r.timesEdited && <span className="muted" style={{ display: "block", fontSize: 12 }}>Times corrected</span>}
                      </td>
                      <td>{r.invoiced && r.invoiceId ? <Link href={`/invoices/${r.invoiceId}`}>Invoiced</Link> : r.billable ? <span className="warn-text">{formatMoney(r.billableCents)} to invoice</span> : <span className="muted">Nothing to invoice</span>}</td>
                      <td style={{ textAlign: "right" }}>{timesFor !== r.id && <button type="button" className="btn sm" onClick={() => setTimesFor(r.id)}>Times…</button>}</td>
                    </tr>
                    {timesFor === r.id && (
                      <tr><td colSpan={8}>
                        <CorrectTimes startOpen v={{ id: r.id, number: r.number, status: r.status, startedAt: r.startedAt, completedAt: r.completedAt }} onDone={(_x, m) => { setTimesFor(null); void after(m); }} onCancel={() => setTimesFor(null)} />
                      </td></tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {d.skipped.length > 0 && (
        <div className="card stack" data-skipped>
          <h2 style={{ margin: 0 }}>Skipped ({d.skipped.length})</h2>
          <ul className="plain" style={{ margin: 0, padding: 0, listStyle: "none" }}>
            {d.skipped.map((r) => (
              <li key={r.id}><Link href={`/visits/${r.id}`}>{visitNumber(r.number)}</Link> {r.title} · {r.customer.name}{r.crew ? ` · ${r.crew}` : ""}<span className="muted"> · {r.reason || "no reason given"}</span></li>
            ))}
          </ul>
        </div>
      )}

      {!d.closed && !d.future && c.scheduled > 0 && (
        <form className="card stack" data-close-day onSubmit={(e) => {
          e.preventDefault();
          act.run(async () => { await api("/closeout", { body: { date: d.date, note: note || null } }); setNote(""); await after(`${fmtDate(d.date)} is closed.`); });
        }}>
          <h2 style={{ margin: 0 }}>Close the Day</h2>
          {c.notDone > 0
            ? <p className="warn-text" style={{ margin: 0 }}>{n(c.notDone, "work order is", "work orders are")} still not done. Finish, skip or move {c.notDone === 1 ? "it" : "them"} first.</p>
            : <p className="muted" style={{ margin: 0 }}>
                Everything on this day is finished or skipped.
                {c.oddTimes > 0 ? ` ${n(c.oddTimes, "stop has", "stops have")} times that look wrong: you can still close.` : ""}
                {c.toInvoice > 0 ? ` ${n(c.toInvoice, "work order isn't", "work orders aren't")} on an invoice yet: you can still close.` : ""}
              </p>}
          <label>Note (optional)<input value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} placeholder="Rained out after 2 pm" /></label>
          <div className="row"><button className="btn primary" disabled={act.busy || !canClose}>{act.busy ? "Closing…" : "Close the day"}</button></div>
          <span className="muted" style={{ fontSize: 13 }}>Closing records who closed it, when, and the day&apos;s numbers as they stand. It doesn&apos;t lock anything: a closed day can be opened again.</span>
        </form>
      )}

      {d.waiting.filter((w) => w.date !== d.date).length > 0 && (
        <div className="card stack" data-days-waiting>
          <h2 style={{ margin: 0 }}>Other Days to Close Out</h2>
          <ul className="plain" style={{ margin: 0, padding: 0, listStyle: "none" }}>
            {d.waiting.filter((w) => w.date !== d.date).map((w) => (
              <li key={w.date}><Link href={`/close-out?date=${w.date}`} scroll={false}>{longDay(w.date)}</Link><span className="muted"> · {n(w.workOrders, "work order")}{w.notDone ? <>, <span className="warn-text">{w.notDone} not done</span></> : ""}</span></li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

export default function Page() { return <Suspense><CloseOut /></Suspense>; }
