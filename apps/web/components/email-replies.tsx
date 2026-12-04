"use client";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, API_URL } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useAction, useApi } from "@/lib/hooks";
import { Empty, ErrorBox } from "@/components/ui";
import { CustomerPicker } from "@/components/customers";

/**
 * Emails customers send back. Each one is kept whole: what they wrote, the full text with the thread quoted under
 * it, the message as their mail app formatted it, and its files. On a timeline the new part shows; the rest is a
 * click away.
 */

type Who = { id: string; name: string };
export type EmailFull = {
  id: string; at: string; fromEmail: string; fromName: string | null; toAddress: string | null; subject: string; status: string; matchedBy: string | null;
  reply: string | null; text: string | null; html: string | null; answers: { subject: string; sentAt: string | null } | null; forwardedAt: string | null;
  customer: Who | null; files: { id: string; name: string; contentType: string; sizeBytes: number }[];
};
type Row = { id: string; at: string; fromEmail: string; fromName: string | null; subject: string; said: string; status: string; matchedBy: string | null; answers: string | null; unread: boolean; customer: Who | null };
type Settings = { on: boolean; domain: string | null; forward: boolean; lastAt: string | null; officeEmail: string | null; /** Only admins are shown it. */ hookAddress: string | null; emailReady: boolean; unmatched: number };

const when = (iso: string) => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
const size = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const HOW: Record<string, string> = { code: "It answers an email Crewdesk sent them", sender: "The sender's address is theirs", office: "Picked by the office" };

/**
 * The message as the sender's mail app formatted it. The server has already taken out anything that runs or loads
 * from outside; it's drawn in a closed frame all the same, so nothing in it can reach this page.
 */
function Formatted({ html, text }: { html: string; text: string }) {
  // The frame is closed to this page, so its height can't be measured: it's sized from how much there is to read.
  const lines = text.split("\n").reduce((n, l) => n + 1 + Math.floor(l.length / 95), 0) + (html.match(/<img\b/gi)?.length ?? 0) * 8;
  const height = Math.min(Math.max(lines * 23 + 60, 140), 560);
  const doc = useMemo(() => `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'"><base target="_blank"><style>body{font:14px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;color:#1c2330;background:#fff;margin:12px;overflow-wrap:anywhere}img{max-width:100%;height:auto}blockquote{margin:8px 0 8px 4px;padding-left:10px;border-left:3px solid #d0d5dd;color:#555}table{max-width:100%}</style></head><body>${html}</body></html>`, [html]);
  return <iframe className="em-frame" title="The email as it was formatted" sandbox="allow-popups allow-popups-to-escape-sandbox" referrerPolicy="no-referrer" srcDoc={doc} style={{ height }} />;
}

/** One email in full: who, when, what it answers, what they wrote, the whole email, its files; and whose it is. */
export function EmailDialog({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged?: () => void }) {
  const { data, error, loading, reload } = useApi<EmailFull>(`/email-replies/${id}`);
  const [full, setFull] = useState(false);
  const [plain, setPlain] = useState(false);
  const [picking, setPicking] = useState(false);
  const { busy, error: actError, run } = useAction();
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  const e = data;
  const said = (e?.reply ?? e?.text ?? "").trim();
  // "Show full email" is there when the email holds more than the new part: the quoted thread, or its formatting.
  const more = !!e && (!!e.html || (e.text ?? "").trim().length > said.length);
  const changed = async () => { await reload(); onChanged?.(); };
  return (
    <div className="cal-modal-backdrop" onMouseDown={(ev) => { if (ev.target === ev.currentTarget) onClose(); }}>
      <div className="cal-modal card stack em-dialog" role="dialog" aria-modal="true" aria-label={e ? `Email from ${e.fromName || e.fromEmail}` : "Email"}>
        <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-start", gap: 12 }}>
          <div style={{ minWidth: 0 }}>
            <h2 style={{ margin: 0, overflowWrap: "anywhere" }}>{e ? e.subject || "(no subject)" : "Loading…"}</h2>
            {e && (
              <div className="muted" style={{ marginTop: 2 }}>
                From <strong style={{ color: "var(--text)" }}>{e.fromName || e.fromEmail}</strong>{e.fromName ? ` <${e.fromEmail}>` : ""} · {when(e.at)}
              </div>
            )}
          </div>
          <button ref={closeRef} type="button" className="btn" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <ErrorBox error={error ?? actError} />
        {loading && !e && <p className="muted">Opening the email…</p>}
        {e && (
          <>
            <div className="em-facts">
              {e.answers && <div><span className="muted">In reply to</span> “{e.answers.subject}”{e.answers.sentAt ? <span className="muted">, sent {day(e.answers.sentAt)}</span> : null}</div>}
              <div>
                <span className="muted">Customer</span>{" "}
                {e.customer
                  ? <><Link href={`/customers/${e.customer.id}`}>{e.customer.name}</Link>{e.matchedBy && HOW[e.matchedBy] ? <span className="muted"> · {HOW[e.matchedBy]}</span> : null}</>
                  : <strong>Not picked yet</strong>}
                {" "}<button type="button" className="linkbtn" onClick={() => setPicking(!picking)}>{e.customer ? "Move to another customer" : "Pick the customer"}</button>
              </div>
              {e.status === "auto" && <div className="notice" style={{ margin: 0 }}>Crewdesk took this for an automatic reply (an out-of-office or a delivery notice), so it isn&apos;t on a timeline. If a person wrote it, bring it back.</div>}
              {e.status === "spam" && <div className="notice" style={{ margin: 0 }}>The mail service marked this as spam, so it isn&apos;t on a timeline. If it&apos;s real, bring it back.</div>}
              {e.status === "discarded" && <div className="notice" style={{ margin: 0 }}>Set aside by the office. It isn&apos;t on a timeline.</div>}
            </div>
            {picking && (
              <div className="card" style={{ margin: 0 }}>
                <CustomerPicker label={e.customer ? "Move it to" : "Whose email is this?"} exclude={e.customer ? [e.customer.id] : []} onPick={(c) => run(async () => {
                  await api(`/email-replies/${e.id}/assign`, { body: { customerId: c.id } });
                  setPicking(false);
                  await changed();
                })} />
              </div>
            )}

            {!full ? (
              <>
                <div className="em-said">{said || <span className="muted">(no words)</span>}</div>
                {more && <div><button type="button" className="btn" onClick={() => setFull(true)}>Show full email</button></div>}
              </>
            ) : (
              <>
                <div className="row" style={{ gap: 12, flexWrap: "wrap" }}>
                  <button type="button" className="btn" onClick={() => setFull(false)}>Show only what they wrote</button>
                  {e.html && e.text && <button type="button" className="linkbtn" onClick={() => setPlain(!plain)}>{plain ? "Show it as formatted" : "Show it as plain text"}</button>}
                </div>
                {e.html && !plain ? <Formatted html={e.html} text={e.text ?? ""} /> : <div className="em-said em-whole">{(e.text ?? "").trim() || <span className="muted">(no words)</span>}</div>}
                {e.html && !plain && <p className="muted" style={{ margin: 0, fontSize: 13 }}>Pictures that would load from the web are left out, so the sender isn&apos;t told the email was opened.</p>}
              </>
            )}

            {e.files.length > 0 && (
              <div>
                <h3 className="em-h">Files ({e.files.length})</h3>
                <ul className="em-files">
                  {e.files.map((f) => (
                    <li key={f.id}>
                      <a href={`${API_URL}/email-replies/${e.id}/files/${f.id}`} target="_blank" rel="noopener noreferrer">📎 {f.name}</a>
                      <span className="muted"> · {size(f.sizeBytes)} · </span>
                      <a href={`${API_URL}/email-replies/${e.id}/files/${f.id}?download=1`}>Save</a>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="row" style={{ gap: 8, flexWrap: "wrap", justifyContent: "space-between" }}>
              <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
                <a className="btn" href={`mailto:${e.fromEmail}?subject=${encodeURIComponent(/^re:/i.test(e.subject) ? e.subject : `Re: ${e.subject}`)}`}>Answer in your mail app</a>
                {e.status === "received"
                  ? <button type="button" className="btn" disabled={busy} title="Takes it off the timeline and out of the list. It's kept, and can be brought back." onClick={() => run(async () => { await api(`/email-replies/${e.id}/discard`, { method: "POST" }); await changed(); })}>Set aside</button>
                  : <button type="button" className="btn" disabled={busy} onClick={() => run(async () => { await api(`/email-replies/${e.id}/restore`, { method: "POST" }); await changed(); })}>Bring it back</button>}
              </div>
              {e.forwardedAt && <span className="muted" style={{ fontSize: 13 }}>A copy went to the office inbox.</span>}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

const LISTS = [["unmatched", "Needs a customer"], ["all", "All received"], ["auto", "Automatic replies & spam"], ["discarded", "Set aside"]] as const;

/** The list for the office: emails Crewdesk couldn't place by itself, and (other tabs) everything else that came in. */
export function EmailRepliesList({ open: openFirst }: { open?: string | null }) {
  const [which, setWhich] = useState<(typeof LISTS)[number][0]>("unmatched");
  const [open, setOpen] = useState<string | null>(openFirst ?? null);
  const [picking, setPicking] = useState<string | null>(null);
  const list = useApi<Row[]>(`/email-replies?which=${which}`);
  const settings = useApi<Settings>("/email-replies/settings");
  const { busy, error, run } = useAction();
  const rows = list.data ?? [];
  const reload = async () => { await Promise.all([list.reload(), settings.reload()]); };
  return (
    <div className="stack">
      <nav className="em-pills" aria-label="Which emails">
        {LISTS.map(([k, label]) => (
          <button key={k} type="button" className={which === k ? "active" : ""} aria-current={which === k ? "page" : undefined} onClick={() => setWhich(k)}>
            {label}{k === "unmatched" && settings.data?.unmatched ? ` (${settings.data.unmatched})` : ""}
          </button>
        ))}
      </nav>
      <ErrorBox error={list.error ?? error} />
      {settings.data && !settings.data.on && <p className="notice" style={{ margin: 0 }}>Replies aren&apos;t coming into Crewdesk yet. It&apos;s set up under <Link href="/settings/integrations#email-replies">Settings → Integrations → Email replies</Link>.</p>}
      {rows.length ? (
        <ul className="em-list">
          {rows.map((r) => (
            <li key={r.id} className={`card${r.unread ? " unread" : ""}`}>
              <div className="row" style={{ justifyContent: "space-between", gap: 12, alignItems: "flex-start" }}>
                <button type="button" className="em-row" onClick={() => setOpen(r.id)}>
                  <span className="em-row-head">
                    <strong>{r.fromName || r.fromEmail}</strong>
                    {r.fromName && <span className="muted">{r.fromEmail}</span>}
                    <span className="muted">{when(r.at)}</span>
                    {r.status === "auto" && <span className="badge">Automatic reply</span>}
                    {r.status === "spam" && <span className="badge warn">Spam</span>}
                  </span>
                  <span className="em-row-subject">{r.subject || "(no subject)"}</span>
                  <span className="em-row-said muted">{r.said || "(no words)"}</span>
                </button>
                <div className="row" style={{ gap: 6, flexWrap: "wrap", justifyContent: "flex-end", flexShrink: 0 }}>
                  {r.customer ? <Link className="btn" href={`/customers/${r.customer.id}`}>{r.customer.name}</Link> : <button type="button" className="btn primary" onClick={() => setPicking(picking === r.id ? null : r.id)}>Pick the customer</button>}
                  {r.status === "received"
                    ? <button type="button" className="btn" disabled={busy} onClick={() => run(async () => { await api(`/email-replies/${r.id}/discard`, { method: "POST" }); await reload(); })}>Set aside</button>
                    : <button type="button" className="btn" disabled={busy} onClick={() => run(async () => { await api(`/email-replies/${r.id}/restore`, { method: "POST" }); await reload(); })}>Bring it back</button>}
                </div>
              </div>
              {picking === r.id && (
                <div style={{ marginTop: 10 }}>
                  <CustomerPicker label={`Whose email is this? (${r.fromEmail})`} onPick={(c) => run(async () => { await api(`/email-replies/${r.id}/assign`, { body: { customerId: c.id } }); setPicking(null); await reload(); })} />
                </div>
              )}
            </li>
          ))}
        </ul>
      ) : list.loading ? <p className="muted">Loading…</p> : (
        <Empty>{which === "unmatched" ? "Nothing is waiting. Every email that came in is on its customer's timeline." : which === "all" ? "No emails have come in yet." : which === "auto" ? "No automatic replies or spam." : "Nothing has been set aside."}</Empty>
      )}
      {open && <EmailDialog id={open} onClose={() => setOpen(null)} onChanged={reload} />}
    </div>
  );
}

/** Settings → Integrations → Email replies: the switch, the reply domain, the copy to the office, and what to give the mail service. */
export function EmailRepliesCard() {
  const { can } = useAuth();
  const admin = can("admin", "customers");
  const s = useApi<Settings>("/email-replies/settings");
  const [domain, setDomain] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const { busy, error, run } = useAction();
  const d = s.data;
  const typed = domain ?? d?.domain ?? "";
  const save = (body: Partial<Pick<Settings, "on" | "domain" | "forward">>, said?: string) => run(async () => {
    s.setData(await api<Settings>("/email-replies/settings", { method: "PUT", body }));
    setDomain(null);
    setNote(said ?? null);
  });
  return (
    <div className="card stack" id="email-replies">
      <div>
        <h2 style={{ margin: 0 }}>Email replies</h2>
        <p className="muted" style={{ margin: "4px 0 0" }}>
          When a customer answers an email Crewdesk sent (an invoice, an estimate, a reminder), the reply comes into Crewdesk and lands on their timeline, kept whole with its files.
          Everyone who manages customers is told, and a copy goes to your office inbox so it can be answered from there as always.
        </p>
      </div>
      <ErrorBox error={s.error ?? error} />
      {d && (
        <>
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            <span className={`badge ${d.on ? "ok" : ""}`}>{d.on ? "On" : "Off"}</span>
            <span className="muted" style={{ fontSize: 13 }}>
              {d.on ? `Customer emails go out with a reply address at ${d.domain}.` : "Replies go to your office address, as they always have. Nothing comes into Crewdesk."}
              {d.lastAt ? ` Last email received ${when(d.lastAt)}.` : d.on ? " Nothing has been received yet." : ""}
            </span>
          </div>
          {d.unmatched > 0 && <p className="notice" style={{ margin: 0 }}><Link href="/email-replies">{d.unmatched} email{d.unmatched === 1 ? "" : "s"} need{d.unmatched === 1 ? "s" : ""} a customer picked</Link>.</p>}
          {!d.unmatched && <p style={{ margin: 0 }}><Link href="/email-replies">See the emails that came in</Link></p>}
          {note && <p className="notice" style={{ margin: 0 }}>{note}</p>}

          {admin ? (
            <>
              <h3 className="em-h">Setting it up (once)</h3>
              <ol className="em-steps">
                <li>
                  <strong>Postmark plan.</strong> Receiving email is part of Postmark&apos;s Pro plan (not Basic). In Postmark, open your server, then its <em>Inbound</em> stream.
                </li>
                <li>
                  <strong>Reply domain.</strong> Pick a name under your own domain that is used for nothing else, like <code>reply.yourcompany.com</code>. With whoever looks after your domain&apos;s DNS,
                  add the MX record Postmark shows on the Inbound stream&apos;s settings for that name, and enter the same name there as the inbound domain. Then type it here.
                  <div className="row" style={{ gap: 8, marginTop: 6, flexWrap: "wrap" }}>
                    <input aria-label="Reply domain" value={typed} placeholder="reply.yourcompany.com" onChange={(e) => setDomain(e.target.value)} style={{ maxWidth: 320 }} />
                    <button type="button" className="btn" disabled={busy || typed.trim() === (d.domain ?? "")} onClick={() => save({ domain: typed.trim() || null }, "Saved.")}>Save</button>
                  </div>
                </li>
                <li>
                  <strong>Tell Postmark where to send them.</strong> In the Inbound stream&apos;s settings, paste this as the webhook address. Treat it like a password: anyone who has it could post emails into Crewdesk.
                  <div className="row" style={{ gap: 8, marginTop: 6, flexWrap: "wrap" }}>
                    <input aria-label="Webhook address for Postmark" readOnly value={d.hookAddress ?? ""} onFocus={(e) => e.currentTarget.select()} style={{ flex: "1 1 320px", fontFamily: "ui-monospace, monospace", fontSize: 13 }} />
                    <button type="button" className="btn" onClick={() => { navigator.clipboard?.writeText(d.hookAddress ?? "").then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); }, () => {}); }}>{copied ? "Copied" : "Copy"}</button>
                  </div>
                </li>
                <li>
                  <strong>Turn it on.</strong> From then on, each email to a customer carries its own reply address. Emails already sent keep answering to your office address.
                  <div className="row" style={{ gap: 8, marginTop: 6, flexWrap: "wrap" }}>
                    {d.on
                      ? <button type="button" className="btn" disabled={busy} onClick={() => confirm("Turn email replies off? New emails will go back to answering to your office address. Replies to emails already sent will still come in.") && save({ on: false })}>Turn off</button>
                      : <button type="button" className="btn primary" disabled={busy || !d.domain} title={d.domain ? undefined : "Save the reply domain first"} onClick={() => confirm(`Turn email replies on? Customer emails will ask for replies at ${d.domain}. If that name isn't set up with Postmark yet, replies won't arrive anywhere.`) && save({ on: true }, "On. Send yourself an invoice or estimate and answer it to see it arrive.")}>Turn on</button>}
                  </div>
                </li>
              </ol>
              <label className="row" style={{ gap: 8, alignItems: "flex-start" }}>
                <input type="checkbox" checked={d.forward} disabled={busy} onChange={(e) => save({ forward: e.target.checked })} style={{ width: "auto", marginTop: 3 }} />
                <span>
                  Send a copy of each reply to the office inbox{d.officeEmail ? ` (${d.officeEmail})` : ""}
                  <span className="muted" style={{ display: "block", fontSize: 13 }}>
                    {d.officeEmail ? "Answering the copy writes straight to the customer. The address is the company's email on Settings → Company Info." : "There's no company email on Settings → Company Info yet, so there's nowhere to send a copy."}
                  </span>
                </span>
              </label>
              {!d.emailReady && <p className="notice" style={{ margin: 0 }}>Email isn&apos;t set up on this server, so no copies can be sent.</p>}
            </>
          ) : <p className="muted" style={{ margin: 0 }}>A Customers &amp; billing admin sets this up.</p>}
        </>
      )}
    </div>
  );
}
