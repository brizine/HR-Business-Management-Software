"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { PORTAL_MESSAGE_MAX, type PortalMessageTopic, type PortalMessageView } from "@crewdesk/shared";
import { ApiError, api } from "@/lib/api";
import { PortalFrame, SignOut, StaffBanner, type PortalCompany } from "@/components/portal";
import { PortalNav } from "@/components/portal-services";

type Page = {
  company: PortalCompany; viewer: { email: string; phone?: string | null; staff: boolean; servicesOnly: boolean };
  topics: { key: PortalMessageTopic; label: string }[];
  /** answerTo: the email address the office's answer goes to (none on file: they're called or texted). left: how many more they can send today. */
  customers: { id: string; name: string; answerTo: string | null; phone: string | null; left: number }[];
  messages: PortalMessageView[];
};
const when = (at: string) => new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

/**
 * "Send us a message" in the portal: a few words for the office, and what they've written before with the answers
 * the office sent. It lands in the office's Emails inbox; the answer comes by email (and shows here), or by phone
 * when there's no email address on file.
 */
export default function PortalMessagesPage() {
  const [data, setData] = useState<Page | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [customerId, setCustomerId] = useState("");
  const [topic, setTopic] = useState<PortalMessageTopic | "">("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const load = () => api<Page>("/portal/messages").then(setData, (e) => {
    if (e instanceof ApiError && e.status === 401) window.location.href = "/portal";
    else setError((e as Error).message);
  });
  useEffect(() => { void load(); }, []);
  if (error) return <PortalFrame company={null}><div className="pt-card"><p className="pt-note bad">{error}</p></div></PortalFrame>;
  if (!data) return <PortalFrame company={null}><p className="pt-muted">Loading…</p></PortalFrame>;
  const staff = data.viewer.staff;
  const who = data.customers.find((c) => c.id === customerId) ?? (data.customers.length === 1 ? data.customers[0] : undefined);
  const full = !!who && who.left <= 0;
  const ready = !!who && !!topic && body.trim().length > 0 && !full;
  const send = async () => {
    if (!who || !topic) return;
    setBusy(true); setSendError(null); setSent(false);
    try {
      await api("/portal/messages", { body: { customerId: who.id, topic, body } });
      setBody(""); setTopic(""); setSent(true); await load();
    } catch (e) { setSendError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <PortalFrame company={data.company} question="Would you rather talk?" messageLink={false} nav={<PortalNav billing={!data.viewer.servicesOnly} />}
      right={<div className="pt-who">{!staff && <span className="pt-muted">{data.viewer.email || data.viewer.phone}</span>}<SignOut staff={staff} /></div>}>
      {staff && <StaffBanner name={data.customers[0]?.name ?? "this customer"} />}
      <Link href="/portal" className="pt-link">← Home</Link>
      <h1 className="pt-h1">Send Us a Message</h1>
      <form className="pt-card" data-message-form onSubmit={(e) => { e.preventDefault(); if (ready && !busy && !staff) void send(); }}>
        {data.customers.length > 1 && (
          <label className="pt-field">Which account is it about?
            <select value={customerId} onChange={(e) => { setCustomerId(e.target.value); setSent(false); }}>
              <option value="">Pick an account</option>
              {data.customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
        )}
        <label className="pt-field">What&apos;s it about?
          <select value={topic} onChange={(e) => { setTopic(e.target.value as PortalMessageTopic | ""); setSent(false); }}>
            <option value="">Pick one</option>
            {data.topics.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
          </select>
        </label>
        <label className="pt-field">Your message
          <textarea rows={5} maxLength={PORTAL_MESSAGE_MAX} value={body} onChange={(e) => { setBody(e.target.value); setSent(false); }} placeholder="Tell us what you need. We read every one." />
        </label>
        {who && (
          <p className="pt-muted small" data-answer-by style={{ margin: "0 0 10px" }}>
            {who.answerTo ? <>We&apos;ll answer by email at <strong>{who.answerTo}</strong>, and our answer shows here too.</>
              : who.phone ? <>We don&apos;t have an email address for you, so we&apos;ll call or text you at <strong>{who.phone}</strong>.</>
              : <>We don&apos;t have an email address or a phone number for you, so please add one under Account, or call us.</>}
          </p>
        )}
        {full && <p className="pt-note" role="status">We have your messages from today. Please call the office if it&apos;s urgent.</p>}
        {sent && <p className="pt-note ok" role="status">Sent. Thank you! We&apos;ll get back to you.</p>}
        {sendError && <p className="pt-note bad" role="alert">{sendError}</p>}
        <button className="pt-btn primary" disabled={!ready || busy || staff} title={staff ? "Only the customer can send a message from here" : undefined}>{busy ? "Sending…" : "Send message"}</button>
        <p className="pt-muted small" style={{ margin: "10px 0 0" }}>For anything urgent, please call. To ask for a service, use <Link href="/portal/services#request" className="pt-inline">Request a service</Link>.</p>
      </form>
      {data.messages.length > 0 && (
        <section className="pt-section" data-messages>
          <h2 className="pt-h2">Your Messages</h2>
          {data.messages.map((m) => (
            <div key={m.id} className="pt-card pt-msg" data-message={m.id}>
              <div className="pt-msg-head"><strong>{m.subject}</strong><span className="pt-muted">{when(m.at)}</span></div>
              {data.customers.length > 1 && <div className="pt-muted small">{data.customers.find((c) => c.id === m.customerId)?.name}</div>}
              <p className="pt-msg-body">{m.body}</p>
              {m.answers.map((a, i) => (
                <div key={i} className="pt-msg-answer" data-answer>
                  <div className="pt-muted small"><strong style={{ color: "var(--text)" }}>{a.by ? `${a.by} at ${data.company.name}` : data.company.name}</strong> · {when(a.at)}</div>
                  <p className="pt-msg-body">{a.body}</p>
                </div>
              ))}
            </div>
          ))}
        </section>
      )}
    </PortalFrame>
  );
}
