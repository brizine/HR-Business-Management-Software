"use client";
import Link from "next/link";
import { use, useEffect, useState } from "react";
import { BOUNCE_KIND_LABELS, type BounceKind } from "@crewdesk/shared";
import { api, fmtDate } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useAction, useApi } from "@/lib/hooks";
import { Empty, ErrorBox, PageHead } from "@/components/ui";
import { MESSAGE_STATUS, RECIPIENT_STATUS_LABELS } from "@/components/customer-messages";

type Recipient = {
  id: string; customerId: string | null; name: string; email: string | null; status: string; skipLabel: string | null; error: string | null; sentAt: string | null;
  deliveredAt: string | null; openedAt: string | null; openCount: number; clickedAt: string | null; clickCount: number; bouncedAt: string | null; bounceKind: BounceKind | null; bounceDetail: string | null; unsubscribedAt: string | null;
};
type Results = { delivered: number; opened: number; clicked: number; bounced: number; unsubscribed: number };
const time = (at: string) => new Date(at).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
/** What's known about one person's copy after it went, the latest thing first. */
function after(r: Recipient): string {
  const said = [
    r.unsubscribedAt ? `Unsubscribed ${time(r.unsubscribedAt)}` : null,
    r.bouncedAt ? `${BOUNCE_KIND_LABELS[r.bounceKind ?? "soft"] ?? "Bounced"}${r.bounceDetail && r.bounceKind !== "complaint" ? `: ${r.bounceDetail}` : ""}` : null,
    r.clickedAt ? `Clicked ${time(r.clickedAt)}${r.clickCount > 1 ? ` (${r.clickCount} times)` : ""}` : null,
    r.openedAt && !r.clickedAt ? `Opened ${time(r.openedAt)}` : null,
    r.deliveredAt && !r.openedAt && !r.bouncedAt ? "Delivered" : null,
  ].filter(Boolean);
  return said.join(" · ");
}
type Message = {
  id: string; subject: string; body: string; status: keyof typeof MESSAGE_STATUS; audience: string | null; byName: string | null; createdAt: string; finishedAt: string | null;
  /** "template": a document (Resources → Documents), formatted, with {{TAGS}}. */
  format?: string; docName?: string | null; attachPdf?: boolean; sendAt?: string | null; bulk?: boolean;
  counts: Record<string, number> | null; recipients: Recipient[];
  results?: Results;
  /** Whether the mail service has ever reported a delivery or a bounce here (until it has, those two aren't known). */
  reports?: boolean;
};

/** One email sent to many customers: what it said, and how it went for each customer. */
export default function MessageDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const msg = useApi<Message>(`/customer-messages/${id}`);
  const stop = useAction();
  const tagging = useAction();
  const { can } = useAuth();
  const tags = useApi<{ id: string; name: string; archived: boolean }[]>("/crm/tags");
  const [tagId, setTagId] = useState("");
  const [tagged, setTagged] = useState<string | null>(null);
  const [hook, setHook] = useState<string | null>(null);
  const [show, setShow] = useState<string>("all");
  const m = msg.data;
  // While it's sending, keep the counts moving.
  useEffect(() => {
    if (m?.status !== "sending") return;
    const t = setInterval(() => msg.reload(), 3000);
    return () => clearInterval(t);
  }, [m?.status]); // eslint-disable-line react-hooks/exhaustive-deps
  if (msg.error) return <><PageHead title="Bulk Email" /><ErrorBox error={msg.error} /></>;
  if (!m) return <PageHead title="Bulk Email" sub="Loading…" />;
  const c = m.counts ?? {};
  const left = (c.queued ?? 0) + (c.sending ?? 0);
  const res: Results = m.results ?? { delivered: 0, opened: 0, clicked: 0, bounced: 0, unsubscribed: 0 };
  const rows = show === "all" ? m.recipients
    : show === "opened" ? m.recipients.filter((r) => r.openedAt) : show === "clicked" ? m.recipients.filter((r) => r.clickedAt)
    : show === "bounced" ? m.recipients.filter((r) => r.bouncedAt) : show === "unsubscribed" ? m.recipients.filter((r) => r.unsubscribedAt)
    : m.recipients.filter((r) => r.status === show);
  const share = (k: number) => (c.sent ? ` (${Math.round((k / c.sent) * 100)}%)` : "");
  return (
    <>
      <PageHead title={m.subject} before={<Link className="btn" href="/customers/messages" aria-label="Back to bulk emails">←</Link>}
        sub={<>{m.status === "scheduled" && m.sendAt ? `Scheduled for ${new Date(m.sendAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}` : MESSAGE_STATUS[m.status] ?? m.status} · {fmtDate(m.createdAt)}{m.byName ? ` by ${m.byName}` : ""}{m.audience ? ` · ${m.audience}` : ""}</>}>
        {m.status === "scheduled" && (
          <button className="btn danger" disabled={stop.busy} onClick={() => confirm("Take it back? It won't be sent to anyone.") && stop.run(async () => { await api(`/customer-messages/${id}/stop`, { method: "POST" }); msg.reload(); })}>Take it back</button>
        )}
        {m.status === "sending" && (
          <button className="btn danger" disabled={stop.busy} onClick={() => confirm(`Stop sending? The ${left.toLocaleString()} not sent yet won't get it.`) && stop.run(async () => { await api(`/customer-messages/${id}/stop`, { method: "POST" }); msg.reload(); })}>Stop sending</button>
        )}
      </PageHead>
      <ErrorBox error={stop.error} />
      <div className="grid cols-2">
        <div className="card">
          <h2 style={{ fontSize: 16, marginTop: 0 }}>How It Went</h2>
          <dl className="facts">
            <dt>Sent</dt><dd><strong>{(c.sent ?? 0).toLocaleString()}</strong>{m.status === "sending" ? ` · ${left.toLocaleString()} to go` : ""}</dd>
            <dt>Didn&apos;t go</dt><dd>{c.failed ? <span className="bad-text">{c.failed.toLocaleString()}</span> : "None"}</dd>
            <dt>Skipped</dt><dd>{(c.skipped ?? 0).toLocaleString()}</dd>
            <dt>On the list</dt><dd>{(c.total ?? 0).toLocaleString()}</dd>
            {m.finishedAt && <><dt>Finished</dt><dd>{new Date(m.finishedAt).toLocaleString()}</dd></>}
          </dl>
          {(c.sent ?? 0) > 0 && (
            <div data-results>
              <h3 style={{ fontSize: 14, margin: "12px 0 6px" }}>After It Went</h3>
              <dl className="facts">
                <dt>Opened</dt><dd><strong>{res.opened.toLocaleString()}</strong>{share(res.opened)}</dd>
                <dt>Clicked a link</dt><dd><strong>{res.clicked.toLocaleString()}</strong>{share(res.clicked)}</dd>
                <dt>Unsubscribed</dt><dd>{res.unsubscribed.toLocaleString()}</dd>
                <dt>Delivered</dt><dd>{m.reports ? res.delivered.toLocaleString() : <span className="muted">Not reported yet</span>}</dd>
                <dt>Bounced</dt><dd>{m.reports ? (res.bounced ? <span className="bad-text">{res.bounced.toLocaleString()}</span> : "None") : <span className="muted">Not reported yet</span>}</dd>
              </dl>
              <p className="muted" style={{ margin: "6px 0 0", fontSize: 13 }}>
                Opens are counted when the email&apos;s pictures load, so they run low (many mail apps hide pictures) and sometimes high (some load them by themselves). Clicks are exact.
                {!m.reports && " Delivered and bounced come from your mail service's reports, which haven't reached Crewdesk yet."}
              </p>
              {res.clicked > 0 && (
                <div className="row" style={{ gap: 6, marginTop: 8, flexWrap: "wrap" }} data-tag-clicked>
                  <select value={tagId} onChange={(e) => { setTagId(e.target.value); setTagged(null); }} aria-label="Tag for the people who clicked">
                    <option value="">Tag the {res.clicked.toLocaleString()} who clicked…</option>
                    {(tags.data ?? []).filter((t) => !t.archived).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                  </select>
                  <button type="button" className="btn" disabled={!tagId || tagging.busy} onClick={() => tagging.run(async () => {
                    const r = await api<{ clicked: number; tagged: number; already: number }>(`/customer-messages/${id}/tag-clicked`, { body: { tagId } });
                    setTagged(`Tagged ${r.tagged.toLocaleString()}${r.already ? ` (${r.already.toLocaleString()} already had it)` : ""}.`);
                  })}>Add the tag</button>
                  {tagged && <span className="muted" role="status">{tagged}</span>}
                </div>
              )}
              <ErrorBox error={tagging.error} />
              {can("admin", "customers") && (
                <p style={{ margin: "8px 0 0", fontSize: 13 }} data-reports-address>
                  {hook
                    ? <span>In Postmark, open each message stream → Webhooks → Add webhook, paste this address, and tick <strong>Delivery</strong>, <strong>Bounce</strong>, <strong>Spam complaint</strong> and <strong>Subscription change</strong>. Treat it like a password: <code style={{ wordBreak: "break-all" }}>{hook}</code></span>
                    : <button type="button" className="linkbtn" onClick={() => tagging.run(async () => setHook((await api<{ url: string }>("/customer-messages/events-address")).url))}>Set up delivery and bounce reports…</button>}
                </p>
              )}
            </div>
          )}
        </div>
        <div className="card">
          <h2 style={{ fontSize: 16, marginTop: 0 }}>Message</h2>
          {m.format === "template" ? (
            <>
              <p className="muted" style={{ marginTop: 0 }}>
                {m.docName ? <>The document <strong>{m.docName}</strong>{m.attachPdf ? " (sent with the letter attached as a PDF)" : ""}. </> : null}
                Fill-ins like {"{{CUSTOMER_NAME}}"} were filled in for each customer.
              </p>
              <iframe title="What was sent" sandbox="" srcDoc={`<body style="font-family:system-ui,sans-serif;font-size:14px;line-height:1.5;color:#1d2939;margin:8px">${m.body}</body>`} className="cm-frame" style={{ marginTop: 0, borderRadius: 8 }} />
            </>
          ) : (
            <>
              <p className="muted" style={{ marginTop: 0 }}>Fill-in fields like {"{first_name}"} were filled in for each customer.</p>
              <div style={{ whiteSpace: "pre-wrap" }}>{m.body}</div>
            </>
          )}
        </div>
      </div>
      <div className="card tablewrap">
        <div className="row" style={{ justifyContent: "space-between" }}>
          <h2 style={{ fontSize: 16, margin: 0 }}>Customers</h2>
          <label className="row" style={{ gap: 6 }}>Show
            <select value={show} onChange={(e) => setShow(e.target.value)} aria-label="Show customers">
              <option value="all">Everyone ({(c.total ?? 0).toLocaleString()})</option>
              <option value="sent">Sent ({(c.sent ?? 0).toLocaleString()})</option>
              <option value="failed">Didn&apos;t go ({(c.failed ?? 0).toLocaleString()})</option>
              <option value="skipped">Skipped ({(c.skipped ?? 0).toLocaleString()})</option>
              {res.opened > 0 && <option value="opened">Opened ({res.opened.toLocaleString()})</option>}
              {res.clicked > 0 && <option value="clicked">Clicked ({res.clicked.toLocaleString()})</option>}
              {res.bounced > 0 && <option value="bounced">Bounced ({res.bounced.toLocaleString()})</option>}
              {res.unsubscribed > 0 && <option value="unsubscribed">Unsubscribed ({res.unsubscribed.toLocaleString()})</option>}
              {left > 0 && <option value="queued">Waiting ({(c.queued ?? 0).toLocaleString()})</option>}
            </select>
          </label>
        </div>
        {rows.length ? (
          <table>
            <thead><tr><th>Customer</th><th>Email</th><th>Status</th><th>Details</th></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.id}>
                <td>{r.customerId ? <Link href={`/customers/${r.customerId}`}>{r.name}</Link> : r.name}</td>
                <td className="muted">{r.email ?? "—"}</td>
                <td className="nowrap">{r.status === "failed" ? <span className="bad-text">{RECIPIENT_STATUS_LABELS[r.status]}</span> : RECIPIENT_STATUS_LABELS[r.status] ?? r.status}</td>
                <td className="muted">{r.error ?? r.skipLabel ?? (r.sentAt ? [new Date(r.sentAt).toLocaleString(), after(r)].filter(Boolean).join(" · ") : "")}</td>
              </tr>
            ))}</tbody>
          </table>
        ) : <Empty>Nobody here.</Empty>}
      </div>
    </>
  );
}
