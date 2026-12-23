"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, use, useState } from "react";
import { bundleDiscountLabel, estimateDiscountLabel, formatMoney, formatPhone, formatTaxRate, visitsText } from "@crewdesk/shared";
import { API_URL, api, fmtDate } from "@/lib/api";
import { useAction, useApi } from "@/lib/hooks";
import { ErrorBox, PageHead } from "@/components/ui";
import { useCanDelete } from "@/components/delete-with-history";
import { EstimateForm, EstimateStatus } from "@/components/estimates";
import { TextToOther, otherNumber, textWho, type TextPicks } from "@/components/invoices";
import { useAgreementAsk } from "@/components/text-agreement";
import { BoxTools } from "@/components/box-tools";
import { CardLinkModal } from "@/components/card-link";
import { MeasurementCheck } from "@/components/instant-check";

/** One estimate: what it says, its status and the customer's answer, and the next steps (send, record an answer, make a work order or invoice). */
export default function EstimateDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const est = useApi<any>(`/estimates/${id}`);
  const [panel, setPanel] = useState<null | "edit" | "send" | "answer">(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [cardLink, setCardLink] = useState(false);
  const action = useAction();
  const canDelete = useCanDelete();
  const e = est.data;
  if (est.error) return <><PageHead title="Estimate" /><ErrorBox error={est.error} /></>;
  if (!e) return <PageHead title="Estimate" sub="Loading…" />;
  const editable = e.status !== "accepted" && e.status !== "declined";
  const converted = !!(e.visitId || e.invoiceId || e.startedAt);
  const hasPackage = (e.packages ?? []).length > 0;
  const taxed = e.lines.some((l: any) => l.taxRate > 0);
  const done = (msg?: string) => { setPanel(null); est.reload(); if (msg) setNotice(msg); };

  return (
    <>
      <PageHead title={`Estimate ${e.number}`} back="/estimates"
        sub={<><Link href={`/customers/${e.customer.id}`}>{e.customer.name}</Link> · <EstimateStatus status={e.status} expired={e.expired} />{e.title ? ` · ${e.title}` : ""}</>}>
        {editable && <button className="btn primary" onClick={() => setPanel(panel === "send" ? null : "send")}>{e.sentAt ? "Send again" : "Send"}</button>}
        {editable && <button className="btn" onClick={() => setPanel(panel === "edit" ? null : "edit")}>Edit</button>}
        {editable && <button className="btn" onClick={() => setPanel(panel === "answer" ? null : "answer")}>Record their answer</button>}
        {e.status === "accepted" && hasPackage && !e.startedAt && !(e.customerMeasured && !e.verifiedAt) && (
          <button className="btn primary" disabled={action.busy} title="Put the property on the package at these prices (each round on the waiting list in its window), and make a one-time work order for each add-on"
            onClick={() => action.run(async () => { const r = await api<{ startedText: string }>(`/estimates/${e.id}/start`, { method: "POST" }); done(`Started: ${r.startedText}.`); })}>Start the Package</button>
        )}
        {e.status === "accepted" && !hasPackage && !e.visitId && !(e.customerMeasured && !e.verifiedAt) && <Link className="btn primary" href={`/visits/new?estimateId=${e.id}`}>Make a work order</Link>}
        {e.status === "accepted" && !e.invoiceId && (
          <button className="btn" disabled={action.busy} onClick={() => confirm("Make a draft invoice from the accepted lines?") && action.run(async () => { const r = await api<{ invoiceId: string }>(`/estimates/${e.id}/invoice`, { method: "POST" }); router.push(`/invoices/${r.invoiceId}`); })}>Make an invoice</button>
        )}
        {editable && (
          <button className="btn" disabled={action.busy} title="Copy the customer's link to paste into a message of your own"
            onClick={() => (e.status !== "draft" || confirm("Copying the link marks this estimate as sent. Copy it?")) && action.run(async () => {
              const r = await api<{ link: string; markedSent: boolean }>(`/estimates/${e.id}/link`, { method: "POST" });
              await navigator.clipboard.writeText(r.link).catch(() => undefined);
              done(`Link copied${r.markedSent ? " and the estimate marked as sent" : ""}: ${r.link}`);
            })}>Copy Link</button>
        )}
        <a className="btn" href={`${API_URL}/estimates/${id}/pdf`} target="_blank" rel="noopener noreferrer">PDF</a>
        <button className="btn" disabled={action.busy} title="Keep its package, add-ons, notes and terms as a template for new estimates (Resources → Templates → Estimate Templates)"
          onClick={() => { const name = prompt("Name the template", e.title || `Estimate ${e.number}`); if (name?.trim()) action.run(async () => { await api("/estimate-templates/from-estimate/" + e.id, { body: { name: name.trim() } }); done(`Saved as the template "${name.trim()}" (Resources → Templates → Estimate Templates).`); }); }}>Save as Template</button>
        <button className="btn" disabled={action.busy} onClick={() => action.run(async () => { const r = await api<{ id: string; number: number }>(`/estimates/${e.id}/copy`, { method: "POST" }); router.push(`/estimates/${r.id}`); })}>Copy</button>
        {(e.status === "accepted" || e.status === "declined") && !converted && (
          <button className="btn" disabled={action.busy} onClick={() => confirm("Undo the answer and put it back to pending?") && action.run(async () => { await api(`/estimates/${e.id}/reopen`, { method: "POST" }); done("Put back to pending."); })}>Undo answer</button>
        )}
        {/* A draft is anyone's who manages estimates to delete; one that has gone to the customer is the owner's, with deleting switched on. */}
        {!converted && (e.status === "draft" || canDelete) && <button className="btn danger" disabled={action.busy} data-delete-estimate
          title={e.status === "draft" ? "Deletes this draft, to the Recycle Bin" : "For an estimate made by mistake (the owner only). It goes to the Recycle Bin."}
          onClick={() => confirm(e.status === "draft" ? `Delete estimate ${e.number}? It goes to the Recycle Bin.` : `Delete estimate ${e.number}? It has gone to the customer: their link to it stops working. It goes to the Recycle Bin, where you can put it back.`) && action.run(async () => { await api(`/estimates/${e.id}`, { method: "DELETE" }); router.push("/estimates"); })}>Delete</button>}
      </PageHead>
      <ErrorBox error={action.error} />
      {notice && <div className="notice" role="status">{notice} <button type="button" className="linkbtn" onClick={() => setNotice(null)}>OK</button></div>}
      {/* Accepted, but its work can't be scheduled until a card or bank account is on file (the requirement is on, nobody's exempt). */}
      {e.cardNeeded && (
        <div className="notice warn" role="status" data-card-needed>
          <span className="badge warn">Needs card on file</span> Accepted, but there&apos;s no card or bank account on file for this property yet, so its work waits until there is.
          The customer is asked for one on the estimate&apos;s link.{" "}
          <button type="button" className="btn sm" onClick={() => setCardLink(true)} title="Text or email them a link to add a card or bank account themselves">Send card link</button>
        </div>
      )}
      {/* The website's instant estimate: priced from the customer's own shading. Nothing goes on the waiting list until it's verified. */}
      {e.customerMeasured && <MeasurementCheck e={e} onChange={(msg) => done(msg)} onEditPrices={() => { setPanel("edit"); window.scrollTo({ top: 0, behavior: "smooth" }); }} />}
      {cardLink && <CardLinkModal customerId={e.customer.id} customerName={e.customer.name} start="card" onClose={() => setCardLink(false)} onSent={(m) => { setCardLink(false); done(m); }} />}
      {panel === "send" && <SendEstimate e={e} onDone={(msg) => done(msg ?? "Sent.")} onClose={() => setPanel(null)} />}
      {panel === "answer" && <RecordAnswer e={e} onDone={(msg) => done(msg)} onClose={() => setPanel(null)} />}
      {panel === "edit" ? <EstimateForm estimate={e} onCancel={() => setPanel(null)} onSaved={() => done("Saved.")} /> : (
        <>
          {e.respondedAt && (
            <div className={`card ${e.status === "accepted" ? "ok-card" : e.status === "declined" ? "bad-card" : "warn-card"}`}>
              <strong>{e.status === "accepted" ? `Accepted${e.responseName ? ` by ${e.responseName}` : ""}` : e.status === "declined" ? "Declined" : "Changes requested"}</strong>
              <span className="muted"> · {new Date(e.respondedAt).toLocaleString()}{e.respondedBy === "office" ? ` · recorded by ${e.respondedByName ?? "the office"}` : " · online"}{e.answeredFrom?.ip ? <span title={e.answeredFrom.userAgent ?? undefined}> from {e.answeredFrom.ip}</span> : null}</span>
              {e.responseComment && <p style={{ margin: "6px 0 0", whiteSpace: "pre-wrap" }}>&ldquo;{e.responseComment}&rdquo;</p>}
              {converted && !e.startedAt && <p style={{ margin: "6px 0 0" }}>{e.visitId && <Link href={`/visits/${e.visitId}`}>Work order</Link>}{e.visitId && e.invoiceId && " · "}{e.invoiceId && <Link href={`/invoices/${e.invoiceId}`}>Invoice</Link>}</p>}
              {e.startedAt && (
                <div style={{ margin: "6px 0 0" }}>
                  <strong>Started {new Date(e.startedAt).toLocaleDateString()}:</strong>{" "}
                  {e.propertyPackageId && e.propertyId && <><Link href={`/properties/${e.propertyId}`}>{(e.packages ?? []).map((x: any) => x.name).join(", ")} on the property</Link> (each round on the waiting list)</>}
                  {(e.madeWorkOrders ?? []).length > 0 && <> · add-ons: {e.madeWorkOrders.map((w: any, k: number) => <span key={w.id}>{k > 0 && ", "}<Link href={`/visits/${w.id}`}>WO-{w.number}</Link> {w.title}</span>)}</>}
                  {e.invoiceId && <> · <Link href={`/invoices/${e.invoiceId}`}>Invoice</Link></>}
                  {e.propertyPackageId && e.propertyId && <div><Link href={`/level-billing/new?propertyPackageId=${e.propertyPackageId}&propertyId=${e.propertyId}`}>Bill it with level billing</Link> <span className="muted">(the same amount each month)</span></div>}
                </div>
              )}
            </div>
          )}
          <div className="card">
            <div className="money-box">
              <div><div className="v">{formatMoney(e.totalCents)}</div><div className="l">Total{e.lines.some((l: any) => l.optional) ? (e.status === "accepted" ? " (their choice)" : " (with ticked options)") : ""}</div></div>
              <div><div className="v" style={{ fontSize: 16 }}>{fmtDate(e.issueDate)}</div><div className="l">Date</div></div>
              <div><div className="v" style={{ fontSize: 16 }}>{e.validUntil ? fmtDate(e.validUntil) : "—"}</div><div className="l">Good until{e.expired ? " (expired)" : ""}</div></div>
              <div><div className="v" style={{ fontSize: 16 }}>{e.sentAt ? fmtDate(e.sentAt) : "Not sent"}</div><div className="l">{e.sentAt ? `Sent${e.viewedAt ? " · seen" : ""}` : "Sent"}</div></div>
            </div>
            {e.serviceAddress && <p className="muted" style={{ margin: "8px 0 0" }}>Service address: {e.serviceAddress}</p>}
            <div className="tablewrap" style={{ marginTop: 10 }}>
              <table className="invoice-lines">
                <thead><tr><th>Description</th><th className="num">Qty</th><th className="num">Rate</th><th className="num">Visits</th>{taxed && <th className="num">Tax</th>}<th className="num">Total</th></tr></thead>
                <tbody>{e.lines.map((l: any, k: number) => (<Fragment key={l.id}>
                  {l.packageId && (k === 0 || e.lines[k - 1].packageId !== l.packageId) && (
                    <tr><td colSpan={taxed ? 6 : 5}><span className="badge lb">Package</span> <strong>{l.packageName}</strong> <span className="muted">· {l.optional ? `optional add-on, ${l.included ? "in" : "not in"} (taken whole)` : "always included"}</span></td></tr>
                  )}
                  <tr className={l.included ? undefined : "muted"}>
                    <td style={l.packageId ? { paddingLeft: 18 } : undefined}>
                      {l.description}{l.timing && <span className="muted" data-round-timing>, {l.timing}</span>}{l.yard && <span className="muted" data-yard-note> ({l.yard})</span>}
                      {(l.optional || l.recommended || l.address || l.onlinePriced) && (
                        <div style={{ fontSize: 12 }}>
                          {l.onlinePriced && <span className="badge lb" style={{ marginRight: 4 }} title="Priced from the customer-measured price list (Price List → Customer-measured price), from the size they shaded" data-online-priced>Online price list</span>}
                          {l.recommended && <span className="badge ok" style={{ marginRight: 4 }}>Recommended</span>}
                          {l.optional && <span className="badge" style={{ marginRight: 4 }}>{l.included ? "Optional · in" : "Optional · not in"}</span>}
                          {l.address && <span className="muted">{l.address}</span>}
                        </div>
                      )}
                    </td>
                    <td className="num">{l.quantity}</td>
                    <td className="num">{formatMoney(l.unitPriceCents)}</td>
                    <td className="num">{l.visits}</td>
                    {taxed && <td className="num">{l.taxRate ? formatTaxRate(l.taxRate) : "—"}</td>}
                    <td className="num">{l.included ? formatMoney(l.amountCents) : `(${formatMoney(l.amountCents)})`}{visitsText(l) && <div className="muted" style={{ fontSize: 12 }}>{visitsText(l)}</div>}</td>
                  </tr>
                </Fragment>))}</tbody>
              </table>
            </div>
            <div className="est-totals">
              <dl className="facts totals">
                <dt>Subtotal</dt><dd>{formatMoney(e.subtotalCents)}</dd>
                {e.ownDiscountCents > 0 && <><dt>{estimateDiscountLabel({ percent: e.discountPercent })}</dt><dd>-{formatMoney(e.ownDiscountCents)}</dd></>}
                {e.bundleCents > 0 && e.bundle && <><dt>{bundleDiscountLabel(e.bundle)}</dt><dd>-{formatMoney(e.bundleCents)}</dd></>}
                {e.taxCents > 0 && <><dt>Sales tax</dt><dd>{formatMoney(e.taxCents)}</dd></>}
                <dt><strong>Total</strong></dt><dd><strong>{formatMoney(e.totalCents)}</strong></dd>
              </dl>
              {e.bundle && !e.bundle.applies && <p className="muted" style={{ fontSize: 13, margin: "4px 0 0" }} data-bundle-note>Bundle discount: {Number(e.bundle.percent.toFixed(2))}% off with {e.bundle.minServices} or more services. {e.bundle.services} {e.bundle.services === 1 ? "is" : "are"} in now, so it isn&apos;t on.</p>}
              <dl className="facts totals est-internal" aria-label="For the office only">
                <dt>Per visit</dt><dd>{formatMoney(e.internal.visitsRevenueCents)}</dd>
                <dt>Budgeted hours</dt><dd>{e.internal.hours}</dd>
                <dt>Our cost</dt><dd>{formatMoney(e.internal.costCents)}</dd>
                <dt><strong>Estimated profit</strong></dt><dd><strong>{formatMoney(e.internal.profitCents)}</strong>{e.internal.costCents > 0 ? ` (${e.internal.marginPercent}%)` : ""}</dd>
              </dl>
            </div>
          </div>
          <div className="grid cols-2">
            <div className="card"><div className="box-head"><h2 style={{ fontSize: 16, marginTop: 0 }}>Terms</h2><BoxTools name="Terms" /></div><p style={{ whiteSpace: "pre-wrap", margin: 0 }}>{e.terms || <span className="muted">None</span>}</p></div>
            <div className="card"><div className="box-head"><h2 style={{ fontSize: 16, marginTop: 0 }}>Notes for the Customer</h2><BoxTools name="Notes for the Customer" /></div><p style={{ whiteSpace: "pre-wrap", margin: 0 }}>{e.customerNotes || <span className="muted">None</span>}</p></div>
          </div>
          {e.prepay ? <PrepayBox e={e} /> : e.deposit && <DepositBox e={e} onChange={(msg) => done(msg)} />}
          <div className="card">
            <div className="box-head"><h2 style={{ fontSize: 16, marginTop: 0 }}>For the Office</h2><BoxTools name="For the Office" /></div>
            <dl className="facts">
              <dt>Internal notes</dt><dd style={{ whiteSpace: "pre-wrap" }}>{e.internalNotes || "—"}</dd>
              {e.requestedAt && <><dt>Asked for</dt><dd>{new Date(e.requestedAt).toLocaleString()}</dd></>}
              {e.poNumber && <><dt>P.O. number</dt><dd>{e.poNumber}</dd></>}
              {e.emailedTo && <><dt>Emailed to</dt><dd>{e.emailedTo}</dd></>}
              {e.textedTo && <><dt>Texted to</dt><dd>{formatPhone(e.textedTo)}{e.textedAt ? ` · ${new Date(e.textedAt).toLocaleString()}` : ""}</dd></>}
              {(e.sentVia ?? []).includes("link") && <><dt>Link</dt><dd>Copied to send yourself</dd></>}
              {e.needsMailing && <><dt>On paper</dt><dd>Waiting in the <Link href="/estimates?status=mail">To mail</Link> pile</dd></>}
              {!e.needsMailing && e.mailedAt && <><dt>On paper</dt><dd>Mailed {fmtDate(String(e.mailedAt).slice(0, 10))}</dd></>}
              {e.remindersSent > 0 && <><dt>Reminders</dt><dd>{e.remindersSent} sent{e.lastRemindedOn ? `, last ${fmtDate(e.lastRemindedOn)}` : ""}</dd></>}
              {e.link && <><dt>Customer&apos;s link</dt><dd><a href={e.link} target="_blank" rel="noopener noreferrer">{e.link.replace(/^https?:\/\//, "").slice(0, 60)}…</a> <button type="button" className="linkbtn" onClick={() => navigator.clipboard.writeText(e.link).then(() => setNotice("Link copied."))}>Copy</button></dd></>}
            </dl>
          </div>
        </>
      )}
    </>
  );
}

/** An estimate from a prepay offer: the discount, and whether they prepaid, chose Pay As We Go, or haven't answered. */
function PrepayBox({ e }: { e: any }) {
  const p = e.prepay;
  const pp = e.deposit?.prepayment;
  const paid = e.deposit && (e.deposit.status === "paid" || e.deposit.status === "clearing");
  return (
    <div className="card">
      <div className="box-head"><h2 style={{ fontSize: 16, marginTop: 0 }}>Prepay Offer</h2><BoxTools name="Prepay Offer" /></div>
      <dl className="facts">
        <dt>Offer</dt><dd>{p.offerId ? <Link href={`/prepay-offers/${p.offerId}`}>{p.offerName ?? "Prepay offer"}</Link> : "—"}</dd>
        <dt>Prepay discount</dt><dd>{p.savings} ({formatMoney(p.discountCents)} on what&apos;s chosen now)</dd>
        <dt>If prepaid</dt><dd>{formatMoney(e.totalCents - p.discountCents)}</dd>
        <dt>Status</dt>
        <dd>
          {e.status === "accepted" ? (paid
            ? <span className="ok-text">{e.deposit.status === "clearing" ? "Prepaid (bank payment clearing)" : `Prepaid ${formatMoney(e.deposit.cents)}`}{pp?.receivedOn ? ` ${fmtDate(pp.receivedOn)}` : ""}{pp?.methodDetail ? ` (${pp.methodDetail})` : ""}</span>
            : <span>Pay As We Go: billed as each service is done</span>)
            : e.expired ? <span className="muted">The offer ended {fmtDate(p.deadline)}</span> : <span>Waiting for their answer (until {fmtDate(p.deadline)})</span>}
          {pp && paid && <> · <Link href={`/customers/${e.customer.id}#prepayments`}>PP-{pp.number}</Link></>}
        </dd>
      </dl>
      <p className="muted" style={{ margin: "6px 0 0", fontSize: 13 }}>Online they can only Accept (prepay) or choose Pay As We Go. To change or cancel, they call or email you.</p>
    </div>
  );
}

/** The deposit to accept: what it is, and whether it's paid (a prepayment), asked for, or still due. */
function DepositBox({ e, onChange }: { e: any; onChange: (msg: string) => void }) {
  const d = e.deposit;
  const { busy, error, run } = useAction();
  const pp = d.prepayment;
  return (
    <div className="card">
      <div className="box-head"><h2 style={{ fontSize: 16, marginTop: 0 }}>Deposit</h2><BoxTools name="Deposit" /></div>
      <dl className="facts">
        {d.words && <><dt>Rule</dt><dd>{d.words}{e.depositMode === "custom" ? " (this estimate's own)" : " (company default)"}</dd></>}
        <dt>Amount</dt><dd>{d.cents > 0 ? formatMoney(d.cents) : "None at this total"}</dd>
        <dt>Status</dt>
        <dd>
          {d.status === "paid" && <span className="ok-text">Paid{pp?.receivedOn ? ` ${fmtDate(pp.receivedOn)}` : ""}{pp?.methodDetail ? ` (${pp.methodDetail})` : ""}</span>}
          {d.status === "clearing" && <span>Bank payment clearing</span>}
          {d.status === "requested" && <span>Asked for, not paid yet</span>}
          {d.status === "due" && <span>{e.status === "accepted" ? "Due" : "Paid online as they accept"}{!d.online ? " (online payments aren't set up, so collect it yourself)" : ""}</span>}
          {d.status === "none" && <span className="muted">Nothing due</span>}
          {pp && <> · <Link href={`/customers/${e.customer.id}#prepayments`}>PP-{pp.number}</Link></>}
        </dd>
      </dl>
      {(d.status === "paid" || d.status === "clearing") && <p className="muted" style={{ margin: "6px 0 0", fontSize: 13 }}>It&apos;s a prepayment on the customer&apos;s account, used on their invoices as they&apos;re sent.</p>}
      {e.status === "accepted" && (d.status === "due" || d.status === "requested") && d.online && (
        <div className="row" style={{ marginTop: 8 }}>
          <button className="btn" disabled={busy} onClick={() => run(async () => { const r = await api<{ emailedTo: string }>(`/estimates/${e.id}/deposit-link`, { body: {} }); onChange(`Deposit link emailed to ${r.emailedTo}.`); })}>
            {d.status === "requested" ? "Email the deposit link again" : "Email a deposit link"}
          </button>
        </div>
      )}
      <ErrorBox error={error} />
    </div>
  );
}

function SendEstimate({ e, onDone, onClose }: { e: any; onDone: (msg?: string) => void; onClose: () => void }) {
  const st = e.sendTo ?? { email: e.customer.email, mobile: null, delivery: [], textOptOut: false, texting: false };
  // Their own STOP stops texts to their number; a different one (someone who asked) can still be texted.
  const canText = st.texting;
  // Text is the default whenever they can get one; email when a text can't go, or when they asked for both.
  const textable = canText && !!st.mobile && !st.textOptOut;
  const picks: TextPicks = st.textPicks ?? { held: false, contacts: [] };
  const [byText, setByText] = useState<boolean>(textable);
  const [byEmail, setByEmail] = useState<boolean>(!textable || (!!st.email && st.delivery.includes("email") && st.delivery.includes("text")));
  // Paper: ticked for a customer who gets things by mail. It goes in the To mail pile, to print with the rest.
  const [byPaper, setByPaper] = useState<boolean>(st.delivery.includes("paper"));
  // The boxes start with the number and address on file, in plain sight: what's in them is where it goes.
  const [to, setTo] = useState<string>(st.email ?? "");
  const [phone, setPhone] = useState<string>(st.mobile && !st.textOptOut ? formatPhone(st.mobile) : "");
  const [asked, setAsked] = useState(false);
  const other = otherNumber(phone, st.mobile, picks);
  const typedPhone = phone.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
  const otherEmail = !!to.trim() && !!st.email && to.trim().toLowerCase() !== String(st.email).trim().toLowerCase();
  const [message, setMessage] = useState("");
  const { busy, error, run } = useAction();
  const agreement = useAgreementAsk();
  const via = [...(byText ? ["text"] : []), ...(byEmail ? ["email"] : []), ...(byPaper ? ["paper"] : [])];
  const ways = [byText && "Text", byEmail && "Email", byPaper && "Paper"].filter(Boolean) as string[];
  return (
    <form className="card stack" onSubmit={(ev) => {
      ev.preventDefault();
      run(async () => {
        if (byText && typedPhone.length !== 10) throw new Error(typedPhone ? "That mobile number isn't 10 digits. Fix it, or untick Text." : "Type the mobile number to text, or untick Text.");
        if (byEmail && !to.trim()) throw new Error("Type the email address, or untick Email.");
        if (byText && other.needsAsk && !asked) throw new Error(`Tick "They asked for this copy" if they did. ${formatPhone(phone)} has no agreement to texts on file.`);
        // A line at $0.00 is usually one that was never priced (no lawn size): asked before it goes to the customer.
        const free = e.lines.map((l: any, k: number) => ({ n: k + 1, d: String(l.description ?? "").trim() || "No description", c: Number(l.unitPriceCents) })).filter((x: { c: number }) => x.c === 0);
        if (free.length && !confirm(free.length === 1
          ? `Line ${free[0].n} (${free[0].d}) is $0.00. Send anyway?`
          : `${free.length} lines are $0.00: ${free.map((x: { n: number; d: string }) => `line ${x.n} (${x.d})`).join(", ")}. Send anyway?`)) return;
        // Agreed to texts switched off for whoever it's texted to: asked first, and their yes is recorded before it goes.
        if (byText) {
          const t = textWho(e.customer?.name ?? "the customer", picks, other, phone);
          const c = await agreement.ask(t.who, { held: picks.held, canRecord: t.canRecord });
          if (!c) return;
          if (c === "agreed") await api(`/texting/customers/${e.customer.id}/agree`, { body: { phone: other.isOther ? phone : null } });
        }
        const r = await api<{ textError: string | null }>(`/estimates/${e.id}/send`, { body: { via, emailTo: byEmail && (otherEmail || !st.email) ? to.trim() : undefined, textTo: byText && other.isOther ? phone : undefined, textAsked: byText && other.needsAsk ? asked : undefined, message: message || undefined } });
        onDone(r.textError ? (byEmail ? `Sent by email, but the text didn't go: ${r.textError}` : `The text didn't go: ${r.textError}. Send it again, or by email.`) : byPaper ? "It's in the To mail pile (Billing → Estimates → To mail): print it from there, then mark it mailed." : undefined);
      });
    }}>
      {agreement.dialog}
      <h2 style={{ fontSize: 16, margin: 0 }}>{e.sentAt ? "Send Again" : "Send"} Estimate {e.number}</h2>
      <p className="muted" style={{ margin: 0 }}>The text has the link and each service&apos;s price per application; the email has the PDF and the link. On the link they can see it, choose any add-ons and accept, decline or ask for changes. You&apos;ll get a notification when they answer.</p>
      {/* Text, Email and Paper side by side: the tick boxes on one line, the Mobile and Email boxes on the next. */}
      <div className="formgrid send-ways">
        <div className="stack" style={{ gap: 6 }}>
          <label className="check" title={!st.texting ? "Connect texting in Settings → Integrations" : st.textOptOut ? "They replied STOP to texts" : undefined}>
            <input type="checkbox" checked={byText} disabled={!canText} onChange={(ev) => setByText(ev.target.checked)} /> Text
          </label>
          {byText && (
            <>
              <TextToOther phone={phone} setPhone={setPhone} placeholder="" picks={picks} other={other} asked={asked} setAsked={setAsked} customer={e.customer?.name ?? "the customer"} label="Mobile" />
              {!st.mobile ? <span className="muted" style={{ fontSize: 12 }}>No mobile number on file: type the one to text.</span>
                : other.isOther ? <span className="muted" style={{ fontSize: 12 }}>Not their number on file ({formatPhone(st.mobile)}).{!st.textOptOut && <> <button type="button" className="linkbtn" onClick={() => { setPhone(formatPhone(st.mobile)); setAsked(false); }}>Put it back</button></>}</span>
                : null}
            </>
          )}
          {!st.texting && <span className="muted" style={{ fontSize: 12 }}>Texting isn&apos;t connected (Settings → Integrations).</span>}
          {st.texting && st.textOptOut && <span className="muted" style={{ fontSize: 12 }}>They replied STOP to texts: text a different number, or send it by email.</span>}
        </div>
        <div className="stack" style={{ gap: 6 }}>
          <label className="check"><input type="checkbox" checked={byEmail} onChange={(ev) => setByEmail(ev.target.checked)} /> Email</label>
          {byEmail && (
            <>
              <label>Email address<input type="email" value={to} onChange={(ev) => setTo(ev.target.value)} required /></label>
              {!st.email ? <span className="muted" style={{ fontSize: 12 }}>No email on file: type the address to send it to.</span>
                : otherEmail ? <span className="muted" style={{ fontSize: 12 }}>Not their email on file ({st.email}). <button type="button" className="linkbtn" onClick={() => setTo(st.email)}>Put it back</button></span>
                : null}
            </>
          )}
        </div>
        <div className="stack" style={{ gap: 6 }}>
          <label className="check"><input type="checkbox" checked={byPaper} onChange={(ev) => setByPaper(ev.target.checked)} /> Paper (mail)</label>
          {byPaper && <span className="muted" style={{ fontSize: 12 }}>It goes in the To mail pile. Printed, it has their address where the envelope&apos;s window shows it and a QR code that opens it online to accept.</span>}
        </div>
      </div>
      {byEmail && <label>Note to add to the email (optional)<textarea rows={3} value={message} onChange={(ev) => setMessage(ev.target.value)} /></label>}
      <ErrorBox error={error} />
      <div className="row">
        <button className="btn primary" disabled={busy || !via.length}>{busy ? "Sending…" : ways.length ? `Send by ${ways.length > 2 ? `${ways.slice(0, -1).join(", ")} and ${ways[ways.length - 1]}` : ways.join(" and ")}` : "Send"}</button>
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
      </div>
    </form>
  );
}

/** The customer answered by phone or in person: accept (with their choice of options), decline, or changes. */
function RecordAnswer({ e, onDone, onClose }: { e: any; onDone: (msg?: string) => void; onClose: () => void }) {
  const [action, setAction] = useState<"accept" | "decline" | "changes">("accept");
  const [picked, setPicked] = useState<string[]>(e.lines.filter((l: any) => l.optional && l.selected).map((l: any) => l.id));
  const [comment, setComment] = useState("");
  const { busy, error, run } = useAction();
  // An optional package is one choice (all its rounds); other optional lines one each.
  const optional = e.lines.filter((l: any, k: number) => l.optional && (!l.packageId || e.lines.findIndex((x: any) => x.packageId === l.packageId) === k));
  const idsOf = (l: any) => (l.packageId ? e.lines.filter((x: any) => x.packageId === l.packageId).map((x: any) => x.id) : [l.id]);
  const amountOf = (l: any) => (l.packageId ? e.lines.filter((x: any) => x.packageId === l.packageId).reduce((s: number, x: any) => s + x.amountCents, 0) : l.amountCents);
  return (
    <form className="card stack" onSubmit={(ev) => { ev.preventDefault(); run(async () => {
      const r = await api<{ becameCustomer?: boolean }>(`/estimates/${e.id}/respond`, { body: { action, selectedLineIds: picked, comment: comment || undefined } });
      onDone(r.becameCustomer ? `${e.customer.name} was a lead: they're a customer now, tagged New customer.` : undefined);
    }); }}>
      <h2 style={{ fontSize: 16, margin: 0 }}>Record Their Answer</h2>
      <div className="row">
        {([["accept", "Accepted"], ["decline", "Declined"], ["changes", "Wants changes"]] as const).map(([k, l]) => (
          <label key={k} className="check"><input type="radio" name="answer" checked={action === k} onChange={() => setAction(k)} /> {l}</label>
        ))}
      </div>
      {action === "accept" && optional.length > 0 && (
        <div className="stack" style={{ gap: 4 }}>
          <span className="todo-label">Options they want</span>
          {optional.map((l: any) => (
            <label key={l.id} className="check"><input type="checkbox" checked={picked.includes(l.id)} onChange={(ev) => setPicked(ev.target.checked ? [...picked, ...idsOf(l)] : picked.filter((x) => !idsOf(l).includes(x)))} /> {l.packageId ? `${l.packageName} (package)` : l.description} ({formatMoney(amountOf(l))})</label>
          ))}
        </div>
      )}
      <label>{action === "changes" ? "What they'd like changed *" : action === "decline" ? "Why (optional)" : "Note (optional)"}<textarea rows={2} value={comment} required={action === "changes"} onChange={(ev) => setComment(ev.target.value)} /></label>
      <ErrorBox error={error} />
      <div className="row"><button className="btn primary" disabled={busy}>Save</button><button type="button" className="btn" onClick={onClose}>Cancel</button></div>
    </form>
  );
}
