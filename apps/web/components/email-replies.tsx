"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { textInitials } from "@crewdesk/shared";
import { api, API_URL } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useAction, useApi } from "@/lib/hooks";
import { ErrorBox } from "@/components/ui";
import { CustomerPicker } from "@/components/customers";
import { Icon } from "./icons";

/**
 * Emails customers send back. Each one is kept whole: what they wrote, the full text with the thread quoted under
 * it, the message as their mail app formatted it, and its files. On a timeline the new part shows; the rest is a
 * click away. The office answers from the same place (Reply), and its answers are kept beside theirs. The Emails
 * page gathers them into conversations, one per customer, and a new email to a customer starts there (New email).
 */

type Who = { id: string; name: string };
/** Deleting from the Trash (the owner only): what the button says it does, and what it asks first. */
const DELETE_TITLE = "The owner only. Off the customer's timeline too, with its files. It goes to the Recycle Bin.";
const deleteAsk = (what: string, onTimeline: boolean, many = false) =>
  `Delete ${what}?\n\n${onTimeline ? `${many ? "They come" : "It comes"} off the customer's timeline too, with ${many ? "their" : "its"} files. ` : `${many ? "Their" : "Its"} files go with ${many ? "them" : "it"}. `}${many ? "They go" : "It goes"} to the Recycle Bin (Settings → Recycle Bin), where you can put ${many ? "them" : "it"} back.`;
/**
 * An email Crewdesk made and sent about the customer's account (an invoice, an estimate, a reminder, a receipt, a
 * notice): what to call it, whether it went on its own, the invoice, estimate or work order to open, and the files
 * that went with it (by name).
 */
type SentInfo = { kind: string; what: string; auto: boolean; link: { href: string; label: string } | null; attached: string[] };
export type EmailFull = {
  id: string; at: string; /** "in": they wrote it. "out": an answer the office sent from Crewdesk. */ direction: "in" | "out";
  fromEmail: string; fromName: string | null; toAddress: string | null; toName: string | null; subject: string; status: string; matchedBy: string | null;
  reply: string | null; text: string | null; html: string | null; answers: { subject: string; sentAt: string | null } | null; forwardedAt: string | null;
  /** In, when it didn't come through a reply address: "Written to the office address", "Passed on by …". */
  how: string | null;
  customer: Who | null; files: { id: string; name: string; contentType: string; sizeBytes: number }[];
  /** In: the answers sent to it (from Crewdesk, or from the office's mail app: `how` says so), and whether (and how) a new one can be written. */
  replies: { id: string; at: string; by: string | null; said: string; files: number; how?: string | null }[];
  compose: { can: boolean; why: string | null; to: string; subject: string; signature: string; comesBack: boolean; copied: boolean; onFile: boolean } | null;
  /** In, while answers sent from the mail app are kept: the address "Answer in your mail app" puts in Bcc. */
  mailAppBcc?: string | null;
  /** Out, sent with Email Customers: the email is Crewdesk's own (shown as sent), and its record under Bulk Emails. */
  ours?: boolean; messageId?: string | null;
  /** Out, an invoice, an estimate, a receipt or a notice Crewdesk sent: what it is (its links are off in this copy), and who got a copy. */
  sent?: SentInfo | null; cc?: string[];
  /** Out: who sent it, the email it answers, and whether it's a new email the office started (not an answer). */
  sentBy: string | null; inReplyTo: { id: string; from: string; at: string } | null; started: boolean;
  /** In the Trash on the Emails page (it's still on the timeline): since when, and who put it there. */
  trashed: Trashed | null;
  /** Whether this person may delete it (the owner, once it's in the Trash): it goes to the Recycle Bin. */
  canDelete?: boolean;
};
type Trashed = { at: string; by: string | null };
/** What a new email to a customer starts from. */
type NewEmail = {
  customer: Who; can: boolean; why: string | null;
  /** Where it can go: the addresses on their file, then any others they've written in from. */
  addresses: { email: string; name: string | null; what: string; onFile: boolean }[];
  signature: string; comesBack: boolean; copied: boolean; /** When they left the mailings, if they did. */ unsubscribedAt: string | null;
};
type OfficeNote = { at: string; from: string; subject: string; text: string };
type Settings = {
  on: boolean; domain: string | null; forward: boolean; lastAt: string | null; officeEmail: string | null; /** Only admins are shown it. */ hookAddress: string | null; emailReady: boolean; unmatched: number;
  /** Emails written to the office address, forwarded in by its mailbox. */
  office: boolean; officeUnknown: "leave" | "hold"; officeLastAt: string | null; officeWeek: { taken: number; sent: number; leftOut: number; sentLeftOut: number };
  /** The address the mailbox forwards to (its middle part is a secret), and the mailbox provider asking to confirm the forwarding. Only admins are shown them. */
  officeAddress: string | null;
  officeNote: OfficeNote | null;
  /** Every confirmation waiting, newest first (each mailbox that forwards here sends its own). */
  officeNotes?: OfficeNote[];
  /** While Crewdesk is watching for a confirmation (an admin asked, moving the mailbox): until when. */
  officeWatchUntil?: string | null;
  /** Answers the office writes in its own mail app: a copy of each comes in by Bcc. */
  sent: boolean; sentLastAt: string | null;
  /** The address the copies go to (its middle part is a secret), and when it was last put where a customer could see it. Only admins are shown them. */
  sentAddress: string | null;
  sentShown: { at: string; to: string } | null;
};
type SaveSettings = Partial<Pick<Settings, "on" | "domain" | "forward" | "office" | "officeUnknown" | "sent">> & { clearOfficeNote?: boolean; watchOffice?: boolean; newSentAddress?: boolean; clearSentShown?: boolean };
type LeftOut = { id: string; at: string; from: string; name: string | null; /** For one the office sent: who it went to. */ to: string | null; subject: string; why: string };
const WHY_LEFT: Record<string, string> = {
  unknown: "No customer has this address", list: "A mailing or an automatic message", spam: "Marked as spam",
  sent: "The office sent it, to an address no customer has", "sent-many": "The office sent it, to an address more than one customer has",
  sender: "Not from the office address or a staff sign-in address",
};

const when = (iso: string) => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
const size = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const HOW: Record<string, string> = { code: "It answers an email Crewdesk sent them", sender: "The sender's address is theirs", office: "Picked by the office" };

/**
 * The message as the sender's mail app formatted it. The server has already taken out anything that runs or loads
 * from outside; it's drawn in a closed frame all the same, so nothing in it can reach this page.
 */
function Formatted({ html, text, ours }: { html: string; text: string; /** Crewdesk made it: its pictures are its own, and load. */ ours?: boolean }) {
  // The frame is closed to this page, so its height can't be measured: it's sized from how much there is to read.
  const lines = text.split("\n").reduce((n, l) => n + 1 + Math.floor(l.length / 95), 0) + (html.match(/<img\b/gi)?.length ?? 0) * 8;
  const height = Math.min(Math.max(lines * 23 + 60, 140), 560);
  const doc = useMemo(() => `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:${ours ? " https: http:" : ""}; style-src 'unsafe-inline'"><base target="_blank"><style>body{font:14px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;color:#1c2330;background:#fff;margin:12px;overflow-wrap:anywhere}img{max-width:100%;height:auto}blockquote{margin:8px 0 8px 4px;padding-left:10px;border-left:3px solid #d0d5dd;color:#555}table{max-width:100%}</style></head><body>${html}</body></html>`, [html, ours]);
  return <iframe className="em-frame" title={ours ? "The email as it was sent" : "The email as it was formatted"} sandbox="allow-popups allow-popups-to-escape-sandbox" referrerPolicy="no-referrer" srcDoc={doc} style={{ height }} />;
}

/** A file picked to go with a reply, read into memory. */
type Picked = { name: string; contentType: string; size: number; content: string };
const REPLY_FILES = 5;
const REPLY_FILES_TOTAL = 15 * 1024 * 1024;
const readFile = (f: File) => new Promise<Picked>((done, fail) => {
  const r = new FileReader();
  r.onload = () => done({ name: f.name, contentType: f.type || "application/octet-stream", size: f.size, content: String(r.result).split(",")[1] ?? "" });
  r.onerror = () => fail(new Error(`${f.name} couldn't be read`));
  r.readAsDataURL(f);
});

/** Attach files, and the ones picked so far. `what`: "a reply" or "an email", for the words when there are too many. */
function AttachRow({ files, onFiles, onError, busy, what }: { files: Picked[]; onFiles: (f: Picked[]) => void; onError: (e: string | null) => void; busy: boolean; what: string }) {
  const pick = useRef<HTMLInputElement>(null);
  const add = async (list: FileList | null) => {
    onError(null);
    try {
      const next = [...files, ...(await Promise.all([...(list ?? [])].map(readFile)))];
      if (next.length > REPLY_FILES) return onError(`Up to ${REPLY_FILES} files can go with ${what}.`);
      if (next.reduce((n, f) => n + f.size, 0) > REPLY_FILES_TOTAL) return onError("Those files are over 15 MB together.");
      onFiles(next);
    } catch (e) { onError((e as Error).message); }
    finally { if (pick.current) pick.current.value = ""; }
  };
  return (
    <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
      <input ref={pick} type="file" multiple hidden aria-label="Files to attach" onChange={(e) => add(e.target.files)} />
      <button type="button" className="btn" disabled={busy} onClick={() => pick.current?.click()}>Attach files</button>
      {files.map((f, i) => (
        <span key={`${f.name}-${i}`} className="em-chip">📎 {f.name} <span className="muted">{size(f.size)}</span>
          <button type="button" aria-label={`Remove ${f.name}`} onClick={() => onFiles(files.filter((_, n) => n !== i))}>✕</button>
        </span>
      ))}
    </div>
  );
}
const sendable = (files: Picked[]) => files.map(({ name, contentType, content }) => ({ name, contentType, content }));

/**
 * The box an answer is written in. It starts with the writer's name and the company under two blank lines, the
 * cursor above them. `onDirty` tells the dialog whether there's something typed that closing would lose.
 */
function ReplyBox({ email, onSent, onCancel, onDirty }: { email: EmailFull; onSent: (to: string) => void; onCancel: () => void; onDirty: (dirty: boolean) => void }) {
  const c = email.compose!;
  const start = c.signature ? `\n\n${c.signature}` : "";
  const [text, setText] = useState(start);
  const [files, setFiles] = useState<Picked[]>([]);
  const [fileError, setFileError] = useState<string | null>(null);
  const { busy, error, run } = useAction();
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { box.current?.focus(); box.current?.setSelectionRange(0, 0); }, []);
  const typed = text.trim() !== start.trim() && text.trim() !== "";
  useEffect(() => { onDirty(typed || files.length > 0); }, [typed, files.length, onDirty]);
  return (
    <div className="em-compose" role="group" aria-label="Your reply">
      <div className="em-compose-head">
        <span><span className="muted">To</span> <strong>{email.fromName || email.fromEmail}</strong>{email.fromName ? <span className="muted"> &lt;{email.fromEmail}&gt;</span> : null}</span>
        <span><span className="muted">Subject</span> {c.subject}</span>
      </div>
      {!c.onFile && email.customer && (
        <p className="notice warn" style={{ margin: 0 }}>{email.fromEmail} isn&apos;t an address on {email.customer.name}&apos;s file. Make sure it&apos;s them before sending anything about their account.</p>
      )}
      <textarea ref={box} aria-label="Your reply" rows={8} value={text} maxLength={20000} onChange={(e) => setText(e.target.value)} />
      <AttachRow files={files} onFiles={setFiles} onError={setFileError} busy={busy} what="a reply" />
      <ErrorBox error={fileError ?? error} />
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        <button type="button" className="btn primary" disabled={busy || !typed} onClick={() => run(async () => {
          const r = await api<{ to: string }>(`/email-replies/${email.id}/reply`, { body: { body: text, files: sendable(files) } });
          onSent(r.to);
        })}>{busy ? "Sending…" : "Send reply"}</button>
        <button type="button" className="btn" disabled={busy} onClick={onCancel}>Cancel</button>
        <span className="muted" style={{ fontSize: 13 }}>
          What they wrote is quoted under your words. {c.comesBack ? "Their answer comes back to this timeline." : "Email replies are turned off, so their answer will go to your office address."}{c.copied ? " The office inbox gets a copy." : ""}
        </span>
      </div>
    </div>
  );
}

/**
 * The box a new email to a customer is written in: who it goes to (a choice when Crewdesk has more than one address
 * for them), its subject and the message, which starts with the writer's name and the company like a reply does.
 */
function NewEmailBox({ customerId, page, here, onSent, onCancel, onDirty }: {
  customerId: string; /** Not in the inbox: on a customer's or a property's page. */ page?: boolean; /** Already on the customer's own page: no link to it. */ here?: boolean;
  onSent: (to: string) => void; onCancel: () => void; onDirty: (dirty: boolean) => void;
}) {
  const { data, error } = useApi<NewEmail>(`/email-replies/new?customerId=${customerId}`);
  if (error) return <div className="stack"><ErrorBox error={error} /><div><button type="button" className="btn" onClick={onCancel}>Close</button></div></div>;
  if (!data) return <p className="muted" style={{ margin: 0 }}>Getting the email ready…</p>;
  if (!data.can) return <p className="notice warn" style={{ margin: 0 }}>{data.why}. {!here && <><Link href={`/customers/${data.customer.id}`}>Open their page</Link> · </>}<button type="button" className="linkbtn" onClick={onCancel}>Close</button></p>;
  return <NewEmailForm d={data} page={page} onSent={onSent} onCancel={onCancel} onDirty={onDirty} />;
}

/**
 * A new email to one customer, written from their page (the envelope beside their name) or from one of their
 * properties': the same box as New email in the inbox, sent to them alone and kept in their conversation. Email
 * Customers, which has the templates, the fill-in fields and a preview, is a click away.
 */
export function NewEmailCard({ customerId, name, here, onClose, onSent, onTemplate }: {
  customerId: string; name: string; /** On the customer's own page. */ here?: boolean; onClose: () => void; onSent: (to: string) => void;
  /** Email Customers for this customer instead. */
  onTemplate: () => void;
}) {
  const dirty = useRef(false);
  const onDirty = useCallback((d: boolean) => { dirty.current = d; }, []);
  const leave = (then: () => void) => { if (!dirty.current || confirm("Throw away the email you started?")) { dirty.current = false; then(); } };
  return (
    <section className="card stack em-page-new" aria-label={`Email ${name}`}>
      <div className="row" style={{ justifyContent: "space-between" }}>
        <h2 style={{ fontSize: 16, margin: 0 }}>Email {name}</h2>
        <button type="button" className="btn" onClick={() => leave(onClose)} aria-label="Close">✕</button>
      </div>
      <p className="muted" style={{ margin: 0, fontSize: 14 }}>
        One email, written to them. For a template, fill-in fields or a preview first, <button type="button" className="linkbtn" onClick={() => leave(onTemplate)}>use Email Customers</button>.
      </p>
      <NewEmailBox customerId={customerId} page here={here} onDirty={onDirty} onCancel={() => leave(onClose)} onSent={onSent} />
    </section>
  );
}

function NewEmailForm({ d, page, onSent, onCancel, onDirty }: { d: NewEmail; page?: boolean; onSent: (to: string) => void; onCancel: () => void; onDirty: (dirty: boolean) => void }) {
  const start = d.signature ? `\n\n${d.signature}` : "";
  const [to, setTo] = useState(d.addresses[0].email);
  const [subject, setSubject] = useState("");
  const [text, setText] = useState(start);
  const [files, setFiles] = useState<Picked[]>([]);
  const [fileError, setFileError] = useState<string | null>(null);
  const { busy, error, run } = useAction();
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => { first.current?.focus(); }, []);
  const typed = text.trim() !== start.trim() && text.trim() !== "";
  useEffect(() => { onDirty(typed || !!subject.trim() || files.length > 0); }, [typed, subject, files.length, onDirty]);
  const going = d.addresses.find((a) => a.email === to) ?? d.addresses[0];
  const missing = !subject.trim() ? "Give it a subject first." : !typed ? "Write your email first." : null;
  return (
    <div className="em-compose em-new" role="group" aria-label={`New email to ${d.customer.name}`}>
      <div className="em-new-fields">
        {d.addresses.length > 1 ? (
          <label>To
            <select value={to} onChange={(e) => setTo(e.target.value)}>
              {d.addresses.map((a) => <option key={a.email} value={a.email}>{a.name ? `${a.name} <${a.email}>` : a.email} · {a.what}</option>)}
            </select>
          </label>
        ) : (
          <div><span className="muted">To</span> <strong>{going.name || going.email}</strong>{going.name ? <span className="muted"> &lt;{going.email}&gt;</span> : null}<span className="muted"> · {going.what}</span></div>
        )}
        <label>Subject<input ref={first} type="text" value={subject} maxLength={300} onChange={(e) => setSubject(e.target.value)} /></label>
      </div>
      {!going.onFile && (
        <p className="notice warn" style={{ margin: 0 }}>{going.email} isn&apos;t an address on {d.customer.name}&apos;s file: they wrote in from it. Make sure it&apos;s them before sending anything about their account.</p>
      )}
      {d.unsubscribedAt && (
        <p className="notice" style={{ margin: 0 }}>{d.customer.name} unsubscribed from emails sent to many customers on {day(d.unsubscribedAt)}. An email written just to them still goes: keep it to their service or account.</p>
      )}
      <textarea aria-label="Your email" rows={8} value={text} maxLength={20000} onChange={(e) => setText(e.target.value)} />
      <AttachRow files={files} onFiles={setFiles} onError={setFileError} busy={busy} what="an email" />
      <ErrorBox error={fileError ?? error} />
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        <button type="button" className="btn primary" disabled={busy || !!missing} title={missing ?? undefined} onClick={() => run(async () => {
          const r = await api<{ to: string }>("/email-replies/new", { body: { customerId: d.customer.id, to, subject, body: text, files: sendable(files) } });
          onSent(r.to);
        })}>{busy ? "Sending…" : "Send email"}</button>
        <button type="button" className="btn" disabled={busy} onClick={onCancel}>Cancel</button>
        <span className="muted" style={{ fontSize: 13 }}>
          It goes to them alone, from your company, and is kept {page ? "in their Email conversation" : "here"} and on their timeline. {d.comesBack ? `Their answer comes back to ${page ? "that" : "this"} conversation.` : "Email replies are turned off, so their answer will go to your office address."}{d.copied ? " The office inbox gets a copy." : ""}
        </span>
      </div>
    </div>
  );
}

/**
 * One email in full: who, when, what it answers, what was written, the whole email, its files, and whose it is.
 * An email a customer sent can be answered here (Reply); the answers sent are listed under it and open the same way.
 */
export function EmailDialog({ id, replying, onClose, onChanged }: { id: string; /** Open with the reply box ready. */ replying?: boolean; onClose: () => void; onChanged?: () => void }) {
  // Which email is showing: the one asked for, or one reached from it (an answer, or the email an answer is to).
  const [cur, setCur] = useState(id);
  useEffect(() => setCur(id), [id]);
  return <EmailView key={cur} id={cur} replying={replying && cur === id} go={setCur} onClose={onClose} onChanged={onChanged} />;
}

function EmailView({ id, replying, go, onClose, onChanged }: { id: string; replying?: boolean; go: (id: string) => void; onClose: () => void; onChanged?: () => void }) {
  const { data, error, loading, reload } = useApi<EmailFull>(`/email-replies/${id}`);
  const [full, setFull] = useState(false);
  const [plain, setPlain] = useState(false);
  const [picking, setPicking] = useState(false);
  const [writing, setWriting] = useState(!!replying);
  const [note, setNote] = useState<string | null>(null);
  const dirty = useRef(false);
  const setDirty = useCallback((d: boolean) => { dirty.current = d; }, []);
  const { busy, error: actError, run } = useAction();
  const closeRef = useRef<HTMLButtonElement>(null);
  // A reply that's been started isn't thrown away by a stray click or Escape.
  const leave = useCallback((then: () => void) => { if (!dirty.current || confirm("Throw away the reply you started?")) { dirty.current = false; then(); } }, []);
  const close = useCallback(() => leave(onClose), [leave, onClose]);
  useEffect(() => {
    if (!replying) closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [close, replying]);
  const e = data;
  const out = e?.direction === "out";
  const said = (e?.reply ?? e?.text ?? "").trim();
  // "Show full email" is there when the email holds more than the new part: the quoted thread, or its formatting.
  const more = !!e && (!!e.html || (e.text ?? "").trim().length > said.length);
  const changed = async () => { await reload(); onChanged?.(); };
  const who = e ? (out ? e.toName || e.toAddress || "" : e.fromName || e.fromEmail) : "";
  return (
    <div className="cal-modal-backdrop" onMouseDown={(ev) => { if (ev.target === ev.currentTarget) close(); }}>
      <div className="cal-modal card stack em-dialog" role="dialog" aria-modal="true" aria-label={e ? `${e.sent ? `${e.sent.what} emailed to` : out ? (e.started ? "Email sent to" : "Reply sent to") : "Email from"} ${who}` : "Email"}>
        <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-start", gap: 12 }}>
          <div style={{ minWidth: 0 }}>
            <h2 style={{ margin: 0, overflowWrap: "anywhere" }}>{e ? e.subject || "(no subject)" : "Loading…"}</h2>
            {e && !out && (
              <div className="muted" style={{ marginTop: 2 }}>
                From <strong style={{ color: "var(--text)" }}>{e.fromName || e.fromEmail}</strong>{e.fromName ? ` <${e.fromEmail}>` : ""} · {when(e.at)}
              </div>
            )}
            {e && out && (
              <div className="muted" style={{ marginTop: 2 }}>
                To <strong style={{ color: "var(--text)" }}>{who}</strong>{e.toName && e.toAddress ? ` <${e.toAddress}>` : ""} · sent {when(e.at)}{e.sent?.auto ? " automatically" : e.sentBy ? ` by ${e.sentBy}` : ""}
              </div>
            )}
          </div>
          <button ref={closeRef} type="button" className="btn" onClick={close} aria-label="Close">✕</button>
        </div>
        <ErrorBox error={error ?? actError} />
        {loading && !e && <p className="muted">Opening the email…</p>}
        {e && (
          <>
            <div className="em-facts">
              {e.answers && <div><span className="muted">In reply to</span> “{e.answers.subject}”{e.answers.sentAt ? <span className="muted">, sent {day(e.answers.sentAt)}</span> : null}</div>}
              {!e.answers && e.how && <div className="muted">{e.how}{e.messageId ? <> · <Link href={`/customers/messages/${e.messageId}`}>See it under Bulk Emails</Link></> : null}</div>}
              {e.sent && <div><strong>{e.sent.what}</strong>{e.sent.link ? <> · <Link href={e.sent.link.href}>{e.sent.link.label}</Link></> : null}</div>}
              {e.sent && (e.cc?.length ?? 0) > 0 && <div><span className="muted">Copies to</span> {e.cc!.join(", ")}</div>}
              {e.sent && e.sent.attached.length > 0 && <div><span className="muted">Went with</span> 📎 {e.sent.attached.join(", ")}{e.sent.link ? <span className="muted"> (not kept again here: it&apos;s on the {e.sent.link.label.replace(/^Open the /, "")})</span> : null}</div>}
              {out && e.inReplyTo && <div><span className="muted">In reply to</span> <button type="button" className="linkbtn" onClick={() => go(e.inReplyTo!.id)}>the email from {e.inReplyTo.from}</button><span className="muted">, {day(e.inReplyTo.at)}</span></div>}
              <div>
                <span className="muted">Customer</span>{" "}
                {e.customer
                  ? <><Link href={`/customers/${e.customer.id}`}>{e.customer.name}</Link>{e.matchedBy && HOW[e.matchedBy] ? <span className="muted"> · {HOW[e.matchedBy]}</span> : null}</>
                  : <strong>Not picked yet</strong>}
                {!out && <>{" "}<button type="button" className="linkbtn" onClick={() => setPicking(!picking)}>{e.customer ? "Move to another customer" : "Pick the customer"}</button></>}
              </div>
              {e.status === "auto" && <div className="notice" style={{ margin: 0 }}>Crewdesk took this for an automatic reply (an out-of-office or a delivery notice), so it isn&apos;t on a timeline. If a person wrote it, bring it back.</div>}
              {e.status === "spam" && <div className="notice" style={{ margin: 0 }}>The mail service marked this as spam, so it isn&apos;t on a timeline. If it&apos;s real, bring it back.</div>}
              {e.trashed && (
                <div className="notice" style={{ margin: 0 }}>
                  In the Trash on the Emails page since {day(e.trashed.at)}{e.trashed.by ? `, put there by ${e.trashed.by}` : ""}.
                  {e.customer && (e.status === "received" || e.status === "sent") ? " It's still on the customer's timeline." : ""}
                </div>
              )}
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
                  <button type="button" className="btn" onClick={() => setFull(false)}>{out ? "Show only what was written" : "Show only what they wrote"}</button>
                  {e.html && e.text && <button type="button" className="linkbtn" onClick={() => setPlain(!plain)}>{plain ? "Show it as formatted" : "Show it as plain text"}</button>}
                </div>
                {e.html && !plain ? <Formatted html={e.html} text={e.text ?? ""} ours={e.ours} /> : <div className="em-said em-whole">{(e.text ?? "").trim() || <span className="muted">(no words)</span>}</div>}
                {e.html && !plain && !e.ours && <p className="muted" style={{ margin: 0, fontSize: 13 }}>Pictures that would load from the web are left out, so the sender isn&apos;t told the email was opened.</p>}
                {e.html && !plain && e.sent && <p className="muted" style={{ margin: 0, fontSize: 13 }}>This is the email as the customer got it. Its links and buttons are switched off in this copy: they&apos;re the customer&apos;s own, and pressed here they would count as the customer&apos;s doing.</p>}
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

            {!out && e.replies.length > 0 && (
              <div>
                <h3 className="em-h">{e.replies.every((r) => !r.how) ? "Answered from Crewdesk" : "Answered"}{e.replies.length > 1 ? ` (${e.replies.length})` : ""}</h3>
                <ul className="em-answers">
                  {e.replies.map((r) => (
                    <li key={r.id}>
                      <div className="muted" style={{ fontSize: 13 }}><strong style={{ color: "var(--text)" }}>{r.by ?? "The office"}</strong> · {when(r.at)}{r.how ? ` · ${r.how}` : ""}{r.files ? ` · 📎 ${r.files} file${r.files === 1 ? "" : "s"}` : ""} · <button type="button" className="linkbtn" onClick={() => leave(() => go(r.id))}>Open</button></div>
                      <div className="em-answer">{r.said}</div>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {note && <p className="notice" style={{ margin: 0 }} role="status">{note}</p>}
            {writing && e.compose?.can && <ReplyBox email={e} onDirty={setDirty} onCancel={() => leave(() => setWriting(false))} onSent={async (to) => { dirty.current = false; setWriting(false); setNote(`Sent to ${to}.`); await changed(); }} />}
            {writing && e.compose && !e.compose.can && <p className="notice warn" style={{ margin: 0 }}>{e.compose.why}.</p>}

            <div className="row" style={{ gap: 8, flexWrap: "wrap", justifyContent: "space-between" }}>
              <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
                {!out && !writing && <button type="button" className="btn primary" disabled={!e.compose?.can} title={e.compose?.can ? "Write your answer here. It goes to them by email and is kept on the timeline." : e.compose?.why ?? undefined} onClick={() => { setNote(null); setWriting(true); }}>Reply</button>}
                {!out && (
                  <a className="btn" href={`mailto:${e.fromEmail}?subject=${encodeURIComponent(/^re:/i.test(e.subject) ? e.subject : `Re: ${e.subject}`)}${e.mailAppBcc ? `&bcc=${encodeURIComponent(e.mailAppBcc)}` : ""}`}
                    title={e.mailAppBcc ? "Opens your own email program with Crewdesk's copy address in Bcc. Leave it there and your answer is kept here too." : "Opens your own email program. An answer sent that way isn't kept in Crewdesk."}>Answer in your mail app</a>
                )}
                {!out && !e.trashed && (e.status === "auto" || e.status === "spam") && <button type="button" className="btn" disabled={busy} title="A person wrote it: onto the timeline, and into the inbox." onClick={() => run(async () => { await api(`/email-replies/${e.id}/restore`, { method: "POST" }); await changed(); })}>Bring it back</button>}
                {!e.trashed
                  ? <button type="button" className="btn" disabled={busy} title={`Takes it off the Emails page.${e.customer ? " It stays on the customer's timeline." : ""}`} onClick={() => run(async () => { await api(`/email-replies/${e.id}/trash`, { method: "POST" }); await changed(); })}><Icon name="trash" size={14} /> Move to Trash</button>
                  : <button type="button" className="btn" disabled={busy} onClick={() => run(async () => { await api(`/email-replies/${e.id}/untrash`, { method: "POST" }); await changed(); })}>Take out of Trash</button>}
                {e.trashed && e.canDelete && (
                  <button type="button" className="btn danger" disabled={busy} data-delete-email title={DELETE_TITLE}
                    onClick={() => { if (confirm(deleteAsk("this email", !!e.customer))) void run(async () => { await api(`/email-replies/${e.id}`, { method: "DELETE" }); onChanged?.(); onClose(); }); }}>Delete</button>
                )}
              </div>
              {e.forwardedAt && <span className="muted" style={{ fontSize: 13 }}>A copy went to the office inbox.</span>}
            </div>
            {!out && !writing && e.compose && !e.compose.can && e.status === "received" && <p className="muted" style={{ margin: 0, fontSize: 13 }}>To reply from here: {e.compose.why!.charAt(0).toLowerCase() + e.compose.why!.slice(1)}.</p>}
          </>
        )}
      </div>
    </div>
  );
}

/* ───────────── The inbox: every customer's emails, a conversation each ───────────── */

type InboxFilter = "all" | "unread" | "unmatched" | "auto" | "trash" | "sent";
type ThreadRow = {
  /** "c:<customer id>", or "a:<address>" while no customer is picked. */ key: string; at: string; count: number; unread: number; customer: Who | null; name: string; address: string | null;
  last: { id: string; out: boolean; from: string; subject: string; said: string; status: string; files: boolean; /** An invoice, a receipt or a notice Crewdesk sent: what it is. */ sent?: string | null };
};
type InboxList = { total: number; page: number; pageSize: number; unread: number; unmatched: number; on: boolean; threads: ThreadRow[] };
type ThreadEmail = {
  id: string; at: string; out: boolean; /** Out: a new email the office started, not an answer. */ started: boolean; status: string; subject: string; from: string; fromEmail: string | null; to: string | null; said: string; more: boolean;
  answers: { subject: string; sentAt: string | null } | null; how: string | null; files: EmailFull["files"]; unread: boolean; answered: boolean; canReply: boolean; why: string | null;
  /** An invoice, an estimate, a receipt or a notice Crewdesk sent, and who pressed Send (nobody: it went on its own). */
  sent?: SentInfo | null; by?: string | null;
  /** In the Trash: since when, and who put it there. */
  trashed?: Trashed | null;
};
type Thread = {
  key: string; customer: Who | null; name: string; address: string | null; earlier: boolean; emails: ThreadEmail[];
  /** Out of the Trash: how many of the conversation's emails are in it. */ inTrash: number;
  /** Whether this person may delete what's in the Trash (the owner): it goes to the Recycle Bin. */ canDelete: boolean;
};
/** Said at the top of the list after a conversation went in the Trash (or came out), with Undo where it can be undone. */
type ListNote = { text: string; undo?: () => Promise<unknown> };

const FILTERS: [InboxFilter, string][] = [["all", "All"], ["unread", "Unread"], ["unmatched", "Needs a customer"]];
/** Emails kept off the timelines have a list of their own, a click away under the main one. */
const KEPT: [InboxFilter, string][] = [["auto", "Automatic replies & spam"]];
/** What the office put in the Trash: off this page only, still on the customers' timelines. */
const TRASH: [InboxFilter, string] = ["trash", "Trash"];
/** What Crewdesk sent on the office's behalf has a list of its own too: it's in each conversation, but doesn't fill the main list. */
const SENT: [InboxFilter, string] = ["sent", "Invoices, estimates, receipts & notices sent"];
// "discarded" was the Set aside list, now the Trash.
const asFilter = (s: string | null): InboxFilter => (s === "discarded" ? "trash" : s === "unread" || s === "unmatched" || s === "auto" || s === "trash" || s === "sent" ? s : "all");
const shortWhen = (iso: string) => { const d = new Date(iso); return d.toDateString() === new Date().toDateString() ? d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }) : d.toLocaleDateString("en-US", { month: "short", day: "numeric" }); };
const inboxUrl = (key: string | null, filter: InboxFilter) => {
  const q = [filter !== "all" ? `show=${filter}` : "", key ? `c=${encodeURIComponent(key)}` : ""].filter(Boolean).join("&");
  return `/email-replies${q ? `?${q}` : ""}`;
};
/** Tells the envelope in the top bar that what's unread may have changed. */
const emailsChanged = () => window.dispatchEvent(new Event("crewdesk:emails"));

/**
 * The Emails page, laid out like Text: conversations down the left (a customer's emails together, or one sender's
 * while no customer is picked), the open one beside them. Reading a conversation marks it read; answers are written
 * under it.
 */
export function EmailInbox() {
  const params = useSearchParams();
  const router = useRouter();
  const [filter, setFilter] = useState<InboxFilter>(asFilter(params.get("show")));
  const [q, setQ] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string | null>(params.get("c"));
  // An email a link asked for (a notification, or the copy in the office inbox): its conversation opens at it.
  const [focus, setFocus] = useState<string | null>(null);
  const [linkError, setLinkError] = useState<string | null>(null);
  // A new email being started from the list: who it's to comes first.
  const [writing, setWriting] = useState(false);
  const [sentNote, setSentNote] = useState<string | null>(null);
  const [listNote, setListNote] = useState<ListNote | null>(null);
  const act = useAction();
  const dirty = useRef(false);
  const list = useApi<InboxList>(`/email-replies/inbox?filter=${filter}&page=${page}${search ? `&q=${encodeURIComponent(search)}` : ""}`);
  const reloadList = list.reload;
  // New emails show up without a refresh.
  useEffect(() => {
    const again = () => { if (!document.hidden) void reloadList(); };
    const t = setInterval(again, 30_000);
    window.addEventListener("focus", again);
    return () => { clearInterval(t); window.removeEventListener("focus", again); };
  }, [reloadList]);
  useEffect(() => { const c = params.get("c"); if (c) setOpen(c); const s = params.get("show"); if (s) setFilter(asFilter(s)); }, [params]);
  const asked = params.get("open");
  useEffect(() => {
    if (!asked) return;
    let gone = false;
    api<EmailFull>(`/email-replies/${asked}`).then((e) => {
      if (gone) return;
      const f: InboxFilter = e.trashed ? "trash" : e.status === "auto" || e.status === "spam" ? "auto" : "all";
      const key = e.customer ? `c:${e.customer.id}` : `a:${e.fromEmail}`;
      setFilter(f); setPage(1); setOpen(key); setFocus(e.id);
      router.replace(inboxUrl(key, f), { scroll: false });
    }, (err) => { if (!gone) setLinkError((err as Error).message); });
    return () => { gone = true; };
  }, [asked, router]);

  // An email that's been started isn't thrown away by picking something else.
  const leave = useCallback((then: () => void) => { if (!dirty.current || confirm("Throw away the email you started?")) { dirty.current = false; then(); } }, []);
  const show = (key: string | null, f: InboxFilter, note: string | null = null) => { setWriting(false); setSentNote(note); setOpen(key); setFocus(null); if (f !== filter) { setFilter(f); setPage(1); setListNote(null); } router.replace(inboxUrl(key, f), { scroll: false }); };
  const pick = (key: string | null, f: InboxFilter = filter) => leave(() => show(key, f));
  const setDirty = useCallback((v: boolean) => { dirty.current = v; }, []);
  const changed = useCallback(() => { void reloadList(); emailsChanged(); }, [reloadList]);
  const d = list.data;
  const first = d && d.total ? (d.page - 1) * d.pageSize + 1 : 0, last = d ? Math.min(d.page * d.pageSize, d.total) : 0;
  const pages = d ? Math.max(1, Math.ceil(d.total / d.pageSize)) : 1;
  const row = d?.threads.find((t) => t.key === open);
  const kept = [...KEPT, SENT, TRASH].find(([k]) => k === filter);
  /** A conversation from the list into the Trash (what this list shows of it), with Undo for just those emails. */
  const binned = (t: { key: string; name: string; customer: Who | null }, ids: string[]): ListNote => ({
    text: `The conversation with ${t.name} is in the Trash.${t.customer ? " It's still on the customer's timeline." : ""}`,
    undo: () => api("/email-replies/inbox/untrash", { body: { key: t.key, ids } }),
  });
  const trashRow = (t: ThreadRow) => {
    const go = () => act.run(async () => {
      const r = await api<{ trashed: number; ids: string[] }>("/email-replies/inbox/trash", { body: { key: t.key, filter } });
      if (open === t.key) show(null, filter);
      setListNote(binned(t, r.ids));
      changed();
    });
    // Only an email being written in that conversation is lost by it.
    if (open === t.key) leave(() => { void go(); }); else void go();
  };
  const undo = (n: ListNote) => act.run(async () => { await n.undo!(); setListNote({ text: "Taken back out of the Trash." }); changed(); });
  return (
    <>
      {d && !d.on && <p className="notice" style={{ margin: 0 }}>Replies aren&apos;t coming into Crewdesk yet. It&apos;s set up under <Link href="/settings/integrations#email-replies">Settings → Integrations → Email replies</Link>.</p>}
      <ErrorBox error={linkError} />
      <div className="card txt-pane em-inbox" data-lkeep="">
        <aside className={`txt-list${open || writing ? " has-open" : ""}`} aria-label="Conversations">
          <button type="button" className="btn primary em-new-btn" aria-pressed={writing} onClick={() => leave(() => { setOpen(null); setFocus(null); setSentNote(null); setWriting(true); router.replace(inboxUrl(null, filter), { scroll: false }); })}><Icon name="mail" size={16} /> New email</button>
          <div className="txt-seg" role="tablist" aria-label="Show">
            {FILTERS.map(([k, label]) => (
              <button key={k} type="button" role="tab" aria-selected={filter === k} className={filter === k ? "on" : ""} onClick={() => pick(null, k)}>
                {label}{k === "unread" && d && d.unread > 0 ? <span className="txt-dot">{d.unread}</span> : null}{k === "unmatched" && d && d.unmatched > 0 ? <span className="txt-dot">{d.unmatched}</span> : null}
              </button>
            ))}
          </div>
          <form className="txt-search" role="search" onSubmit={(e) => { e.preventDefault(); setSearch(q.trim()); setPage(1); }}>
            <input type="search" placeholder="Search names, subjects and emails..." aria-label="Search names, subjects and emails" value={q} onChange={(e) => { setQ(e.target.value); if (!e.target.value) { setSearch(""); setPage(1); } }} />
            <button type="submit" aria-label="Search"><Icon name="search" size={16} /></button>
          </form>
          {kept && <div className="em-kept"><strong>{kept[0] === "trash" ? <><Icon name="trash" size={14} /> {kept[1]}</> : kept[1]}</strong> <button type="button" className="linkbtn" onClick={() => pick(null, "all")}>Back to the inbox</button></div>}
          {filter === "trash" && <p className="muted em-kept-note">Off the Emails page only: every email here is still on its customer&apos;s timeline. Take one out to put it back.</p>}
          {listNote && (
            <p className="notice em-list-note" role="status">
              <span>{listNote.text}</span>
              {listNote.undo && <button type="button" className="linkbtn" disabled={act.busy} onClick={() => void undo(listNote)}>Undo</button>}
              <button type="button" className="linkbtn" aria-label="Close this note" onClick={() => setListNote(null)}>✕</button>
            </p>
          )}
          <ErrorBox error={list.error ?? act.error} />
          <ul className="txt-rows">
            {(d?.threads ?? []).map((t) => (
              <li key={t.key}>
                <button type="button" className={`${open === t.key ? "on" : ""}${t.unread ? " unread" : ""}`} onClick={() => pick(t.key)} aria-current={open === t.key ? "true" : undefined}>
                  <span className="txt-avatar" aria-hidden="true">{textInitials(t.name.includes("@") ? t.name.split("@")[0] : t.name)}</span>
                  <span className="txt-row-main">
                    <span className="txt-row-top"><strong>{t.name}{t.count > 1 ? <span className="em-conv-count" title={`${t.count} emails`}> ({t.count})</span> : null}</strong><span className="txt-row-when">{shortWhen(t.at)}</span></span>
                    <span className="em-conv-subject">{t.last.files ? "📎 " : ""}{t.last.subject || "(no subject)"}</span>
                    <span className="txt-row-preview">{t.last.sent ? `${t.last.sent}: ` : t.last.out ? "You: " : ""}{t.last.said || "(no words)"}</span>
                    {!t.customer && filter !== "unmatched" && <span className="em-conv-tag">Needs a customer</span>}
                  </span>
                  {t.unread > 0 && <span className="txt-dot" aria-label={`${t.unread} unread`}>{t.unread}</span>}
                </button>
                {filter !== "trash" && (
                  <button type="button" className="em-row-trash" disabled={act.busy} onClick={() => trashRow(t)}
                    title={`Move to the Trash: off the Emails page.${t.customer ? " It stays on the customer's timeline." : ""}`} aria-label={`Move the conversation with ${t.name} to the Trash`}>
                    <Icon name="trash" size={15} />
                  </button>
                )}
              </li>
            ))}
          </ul>
          {d && !d.threads.length && <p className="muted txt-empty">{search ? "No conversations match." : filter === "unread" ? "Nothing unread." : filter === "unmatched" ? "Nothing is waiting. Every email that came in is with its customer." : filter === "auto" ? "No automatic replies or spam." : filter === "trash" ? "The Trash is empty." : filter === "sent" ? "No invoice, estimate, receipt or notice has been emailed yet." : `Nothing from customers yet. The invoices, estimates, receipts and notices Crewdesk emailed are under “${SENT[1]}”, below.`}</p>}
          {!d && list.loading && <p className="muted txt-empty">Loading…</p>}
          {d && d.total > d.pageSize && (
            <div className="txt-pager">
              <div className="txt-pager-btns">
                <button type="button" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
                <span aria-current="page">{page}</span>
                <button type="button" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</button>
              </div>
              <span className="muted">{first}-{last} of {d.total}</span>
            </div>
          )}
          {!kept && <div className="em-also muted">Also kept: <button type="button" className="linkbtn" onClick={() => pick(null, SENT[0])}>{SENT[1]}</button></div>}
          {!kept && <div className="em-also muted">Kept off timelines: {KEPT.map(([k, label], i) => <span key={k}>{i ? " · " : ""}<button type="button" className="linkbtn" onClick={() => pick(null, k)}>{label}</button></span>)}</div>}
          {!kept && <div className="em-also"><button type="button" className="linkbtn em-trash-link" onClick={() => pick(null, TRASH[0])}><Icon name="trash" size={14} /> {TRASH[1]}</button></div>}
        </aside>
        <section className={`txt-thread${open || writing ? " is-open" : ""}`} aria-label={writing ? "New email" : "Conversation"}>
          {writing
            ? <NewEmailPane onDirty={setDirty} leave={leave} onBack={() => pick(null)} onSent={(customerId, to) => { dirty.current = false; changed(); show(`c:${customerId}`, "all", `Sent to ${to}.`); }} />
            : open
            ? <EmailConversation key={`${filter === "unread" ? "all" : filter}|${open}`} threadKey={open} filter={filter} focus={focus} version={row ? `${row.at}|${row.count}` : undefined} dirty={dirty} leave={leave} startNote={sentNote}
                onBack={() => pick(null)} onChanged={changed} onMoved={(key) => { changed(); pick(key, filter === "unmatched" ? "all" : filter); }}
                onTrashed={(n) => { dirty.current = false; show(null, filter); setListNote(n); changed(); }} binned={binned} onShowTrash={() => pick(open, "trash")} />
            : <div className="txt-hello"><span className="txt-avatar big" aria-hidden="true"><Icon name="mail" size={26} /></span><strong>Select a conversation to read it.</strong><span className="muted">A customer&apos;s emails and the answers sent from Crewdesk are kept together.</span></div>}
        </section>
      </div>
    </>
  );
}

/** A new email started from the list: the customer is picked first, then it's written. Sent, it opens their conversation. */
function NewEmailPane({ onDirty, leave, onBack, onSent }: { onDirty: (dirty: boolean) => void; leave: (then: () => void) => void; onBack: () => void; onSent: (customerId: string, to: string) => void }) {
  const [who, setWho] = useState<Who | null>(null);
  return (
    <>
      <header className="txt-head">
        <button type="button" className="txt-back" onClick={onBack} aria-label="Back to conversations"><Icon name="left" size={18} /></button>
        <span className="txt-avatar" aria-hidden="true"><Icon name="mail" size={18} /></span>
        <div className="txt-head-who">
          <strong>New email</strong>
          <span className="muted">{who ? <>To <Link href={`/customers/${who.id}`}>{who.name}</Link> · <button type="button" className="linkbtn" onClick={() => leave(() => setWho(null))}>Change</button></> : "One email, to one customer"}</span>
        </div>
      </header>
      <div className="em-thread">
        {who
          ? <NewEmailBox key={who.id} customerId={who.id} onDirty={onDirty} onCancel={onBack} onSent={(to) => onSent(who.id, to)} />
          : (
            <div className="em-new-pick">
              <CustomerPicker label="Who is it to?" onPick={setWho} />
              <p className="muted" style={{ margin: "8px 0 0", fontSize: 13 }}>It goes to an address Crewdesk has for them, and is kept in their conversation and on their timeline. To send the same email to many customers, use the Customers page.</p>
            </div>
          )}
      </div>
    </>
  );
}

/** The box a reply is written in, for one of the emails in the open conversation. */
function ReplyTo({ id, onDirty, onCancel, onSent }: { id: string; onDirty: (dirty: boolean) => void; onCancel: () => void; onSent: (to: string) => void }) {
  const { data, error } = useApi<EmailFull>(`/email-replies/${id}`);
  if (error) return <ErrorBox error={error} />;
  if (!data) return <p className="muted" style={{ margin: 0 }}>Getting the reply ready…</p>;
  if (!data.compose?.can) return <p className="notice warn" style={{ margin: 0 }}>{data.compose?.why ?? "That email can't be answered from here"}. <button type="button" className="linkbtn" onClick={onCancel}>Close</button></p>;
  return <ReplyBox email={data} onDirty={onDirty} onCancel={onCancel} onSent={onSent} />;
}

/** One email in a conversation: who, when, what was written (without the quoted thread), its files, and what can be done with it. */
function EmailCard({ e, fresh, focused, busy, onReply, onOpen, onTrash, onUntrash, onDelete, onRestore }: {
  e: ThreadEmail; fresh: boolean; focused: boolean; busy: boolean; onReply: () => void; onOpen: () => void;
  onTrash: () => void; onUntrash: () => void; /** Admins, for one in the Trash. */ onDelete?: () => void; onRestore: () => void;
}) {
  const [all, setAll] = useState(false);
  const long = e.said.length > 1500 || e.said.split("\n").length > 16;
  return (
    <article className={`em-msg${e.out ? " out" : ""}${e.sent ? " sent" : ""}${fresh ? " unread" : ""}${focused ? " focus" : ""}`} data-email={e.id} aria-label={e.sent ? `${e.sent.what} emailed to ${e.to ?? "them"}` : e.out ? `${e.started ? "Email" : "Reply"} sent to ${e.to ?? "them"}` : `Email from ${e.from}`}>
      <div className="em-msg-head">
        {e.sent
          ? <span><strong>{e.sent.what}</strong> <span className="muted">emailed to {e.to}{e.by ? ` by ${e.by}` : e.sent.auto ? " automatically" : ""}</span></span>
          : e.out
          ? <span><strong>{e.from}</strong> <span className="muted">{e.started ? "wrote to" : "replied to"} {e.to}</span></span>
          : <span><strong>{e.from}</strong>{e.fromEmail && e.fromEmail !== e.from ? <span className="muted"> &lt;{e.fromEmail}&gt;</span> : null}</span>}
        <span className="muted">{when(e.at)}</span>
        {fresh && <span className="badge">New</span>}
        {e.answered && <span className="badge ok">Answered</span>}
        {e.status === "auto" && <span className="badge">Automatic reply</span>}
        {e.status === "spam" && <span className="badge warn">Spam</span>}
      </div>
      <div className="em-msg-subject">{e.subject || "(no subject)"}</div>
      {e.answers && <div className="muted" style={{ fontSize: 13 }}>In reply to “{e.answers.subject}”{e.answers.sentAt ? `, sent ${day(e.answers.sentAt)}` : ""}</div>}
      {!e.answers && e.how && <div className="muted" style={{ fontSize: 13 }}>{e.how}</div>}
      {e.trashed && <div className="muted em-trashed" style={{ fontSize: 13 }}><Icon name="trash" size={13} /> In the Trash since {day(e.trashed.at)}{e.trashed.by ? `, put there by ${e.trashed.by}` : ""}</div>}
      <div className={`em-msg-said${long && !all ? " clamp" : ""}`}>{e.said || <span className="muted">(no words)</span>}</div>
      {long && <div><button type="button" className="linkbtn" onClick={() => setAll(!all)}>{all ? "Show less" : "Show all of it"}</button></div>}
      {e.files.length > 0 && (
        <ul className="em-files">
          {e.files.map((f) => (
            <li key={f.id}>
              <a href={`${API_URL}/email-replies/${e.id}/files/${f.id}`} target="_blank" rel="noopener noreferrer">📎 {f.name}</a>
              <span className="muted"> · {size(f.sizeBytes)} · </span>
              <a href={`${API_URL}/email-replies/${e.id}/files/${f.id}?download=1`}>Save</a>
            </li>
          ))}
        </ul>
      )}
      {e.sent && e.sent.attached.length > 0 && <div className="muted" style={{ fontSize: 13 }}>📎 Went with {e.sent.attached.join(", ")}</div>}
      <div className="em-msg-tools">
        {!e.out && e.canReply && <button type="button" className="linkbtn" onClick={onReply}>Reply</button>}
        <button type="button" className="linkbtn" title={e.sent ? "The email as the customer got it." : "The whole email with the quoted thread, as their mail app formatted it. Moving it to another customer is there too."} onClick={onOpen}>Show full email</button>
        {e.sent?.link && <Link href={e.sent.link.href}>{e.sent.link.label}</Link>}
        {!e.out && !e.trashed && (e.status === "auto" || e.status === "spam") && <button type="button" className="linkbtn" disabled={busy} title="A person wrote it: onto the timeline, and into the inbox." onClick={onRestore}>Bring it back</button>}
        {!e.trashed
          ? <button type="button" className="linkbtn" disabled={busy} title="Moves it to the Trash: off the Emails page. It stays on the customer's timeline." onClick={onTrash}>Trash</button>
          : <button type="button" className="linkbtn" disabled={busy} onClick={onUntrash}>Take out of Trash</button>}
        {e.trashed && onDelete && <button type="button" className="linkbtn em-danger" disabled={busy} data-delete-email title={DELETE_TITLE} onClick={onDelete}>Delete</button>}
      </div>
    </article>
  );
}

function EmailConversation({ threadKey, filter, focus, version, dirty, leave, startNote, onBack, onChanged, onMoved, onTrashed, binned, onShowTrash }: {
  threadKey: string; filter: InboxFilter; /** The email to open at. */ focus: string | null; /** Changes when the list shows something new in this conversation. */ version?: string;
  /** Said under the conversation as it opens ("Sent to …", after a new email). */ startNote?: string | null;
  dirty: { current: boolean }; leave: (then: () => void) => void; onBack: () => void; onChanged: () => void; onMoved: (key: string) => void;
  /** The whole conversation went in the Trash, came out, or was deleted: it closes, and the list says so. */ onTrashed: (note: ListNote) => void;
  binned: (t: { key: string; name: string; customer: Who | null }, ids: string[]) => ListNote;
  /** Opens this conversation's emails in the Trash. */ onShowTrash: () => void;
}) {
  const path = `/email-replies/inbox/thread?key=${encodeURIComponent(threadKey)}&filter=${filter}`;
  const [state, setState] = useState<{ t: Thread; emails: ThreadEmail[]; earlier: boolean } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [replyTo, setReplyTo] = useState<string | null>(null);
  // A new email to this conversation's customer, written under it.
  const [starting, setStarting] = useState(false);
  const [dialog, setDialog] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [note, setNote] = useState<string | null>(startNote ?? null);
  const { busy, error, run } = useAction();
  const body = useRef<HTMLDivElement>(null);
  // The ones that were unread when the conversation was opened stay marked New while it's open.
  const fresh = useRef(new Set<string>());
  const placed = useRef(false);
  const toEnd = useRef(false);
  const keepFrom = useRef<number | null>(null);
  const told = useRef(onChanged);
  told.current = onChanged;
  const setDirty = useCallback((v: boolean) => { dirty.current = v; }, [dirty]);

  const load = useCallback(async () => {
    try {
      // Nothing is marked read while nobody is looking at the page.
      const t = await api<Thread>(`${path}${document.hidden ? "&peek=1" : ""}`);
      const had = t.emails.some((e) => e.unread);
      for (const e of t.emails) if (e.unread) fresh.current.add(e.id);
      setState((prev) => {
        // Emails already on screen from further back stay, so nothing jumps away when a new one comes in.
        const firstAt = t.emails[0]?.at;
        const before = prev && firstAt ? prev.emails.filter((x) => x.at < firstAt && !t.emails.some((e) => e.id === x.id)) : [];
        return { t, emails: [...before, ...t.emails], earlier: before.length ? prev!.earlier : t.earlier };
      });
      setLoadError(null);
      if (had && !document.hidden) told.current();
    } catch (e) { setLoadError((e as Error).message); }
  }, [path]);
  useEffect(() => { void load(); }, [load]);
  const seen = useRef(version);
  useEffect(() => { if (version && seen.current && version !== seen.current) void load(); if (version) seen.current = version; }, [version, load]);

  const emails = state?.emails ?? [];
  useLayoutEffect(() => {
    const el = body.current;
    if (!el || !emails.length) return;
    if (keepFrom.current != null) { el.scrollTop = el.scrollHeight - keepFrom.current; keepFrom.current = null; return; }
    if (placed.current && !toEnd.current) return;
    // Opens at the email a link asked for, else at the first unread one, else at the latest.
    const at = toEnd.current ? null : focus ?? emails.find((e) => fresh.current.has(e.id))?.id ?? null;
    const card = at ? el.querySelector<HTMLElement>(`[data-email="${at}"]`) : null;
    el.scrollTop = card ? Math.max(0, card.offsetTop - 8) : el.scrollHeight;
    placed.current = true; toEnd.current = false;
  }, [emails, focus]);

  if (loadError && !state) return <div className="txt-hello"><ErrorBox error={loadError} /><button type="button" className="btn" onClick={onBack}>Back</button></div>;
  if (!state) return <div className="txt-hello"><span className="muted">Loading…</span></div>;
  const t = state.t;
  const theirs = [...emails].reverse().filter((e) => !e.out);
  const latest = theirs.find((e) => e.canReply);
  const lastIn = theirs.find((e) => e.status === "received");
  const waiting = !t.customer && (filter === "all" || filter === "unread" || filter === "unmatched");
  // A new email can be started for the conversation's customer (not from the lists of what's kept off timelines).
  const canStart = !!t.customer && filter !== "auto" && filter !== "trash";
  const inTrash = filter === "trash";
  const n = state.earlier ? `${emails.length}+` : String(emails.length);
  const trashAll = () => leave(() => run(async () => {
    const r = await api<{ trashed: number; ids: string[] }>("/email-replies/inbox/trash", { body: { key: threadKey, filter } });
    onTrashed(binned({ key: threadKey, name: t.name, customer: t.customer }, r.ids));
  }));
  const untrashAll = () => run(async () => {
    const r = await api<{ restored: number }>("/email-replies/inbox/untrash", { body: { key: threadKey } });
    onTrashed({ text: `${r.restored} email${r.restored === 1 ? "" : "s"} with ${t.name} taken out of the Trash.` });
  });
  const deleteAll = () => {
    if (!confirm(deleteAsk(`${t.inTrash === 1 ? "the email" : `all ${t.inTrash} emails`} of this conversation in the Trash`, !!t.customer, t.inTrash !== 1))) return;
    void run(async () => {
      const r = await api<{ deleted: number }>("/email-replies/inbox/delete", { body: { key: threadKey } });
      onTrashed({ text: `${r.deleted} email${r.deleted === 1 ? "" : "s"} with ${t.name} deleted. ${r.deleted === 1 ? "It is" : "They are"} in the Recycle Bin.` });
    });
  };
  const deleteOne = (id: string) => {
    if (!confirm(deleteAsk("this email", !!t.customer))) return;
    void run(async () => { await api(`/email-replies/${id}`, { method: "DELETE" }); await after(id); });
  };
  const after = async (id?: string) => {
    if (id) setState((s) => (s ? { ...s, emails: s.emails.filter((e) => e.id !== id) } : s));
    await load();
    told.current();
  };
  const earlier = () => run(async () => {
    const el = body.current;
    const more = await api<Thread>(`${path}&peek=1&before=${encodeURIComponent(emails[0].at)}`);
    if (el) keepFrom.current = el.scrollHeight - el.scrollTop;
    setState((s) => (s ? { ...s, emails: [...more.emails.filter((m) => !s.emails.some((e) => e.id === m.id)), ...s.emails], earlier: more.earlier } : s));
  });
  return (
    <>
      <header className="txt-head">
        <button type="button" className="txt-back" onClick={onBack} aria-label="Back to conversations"><Icon name="left" size={18} /></button>
        <span className="txt-avatar" aria-hidden="true">{textInitials(t.name.includes("@") ? t.name.split("@")[0] : t.name)}</span>
        <div className="txt-head-who">
          {t.customer ? <Link href={`/customers/${t.customer.id}`}>{t.customer.name}</Link> : <strong>{t.name}</strong>}
          <span className="muted">{t.customer ? `${emails.length}${state.earlier ? "+" : ""} email${emails.length === 1 ? "" : "s"}` : `${t.address ?? ""} · no customer picked yet`}</span>
        </div>
        <div className="txt-head-tools">
          {waiting && <button type="button" className="btn sm primary" aria-expanded={picking} onClick={() => setPicking(!picking)}>Pick the customer</button>}
          {lastIn && filter !== "auto" && !inTrash && (
            <button type="button" className="btn sm" disabled={busy} title="Leaves it in Unread, for later or for someone else."
              onClick={() => leave(() => run(async () => { await api(`/email-replies/${lastIn.id}/unread`, { method: "POST" }); told.current(); onBack(); }))}>Mark unread</button>
          )}
          {!inTrash && emails.length > 0 && (
            <button type="button" className="btn sm" disabled={busy} onClick={trashAll} aria-label="Move this conversation to the Trash"
              title={`Moves ${t.customer ? `the ${n} email${n === "1" ? "" : "s"} shown here` : "it"} to the Trash: off the Emails page.${t.customer ? " They stay on the customer's timeline." : ""}`}><Icon name="trash" size={14} /> Trash</button>
          )}
          {inTrash && emails.length > 0 && <button type="button" className="btn sm" disabled={busy} onClick={untrashAll}>Take out of Trash</button>}
          {inTrash && emails.length > 0 && t.canDelete && <button type="button" className="btn sm danger" disabled={busy} data-delete-emails title={DELETE_TITLE} onClick={deleteAll}>Delete</button>}
        </div>
      </header>
      {picking && waiting && (
        <div className="em-pick">
          <CustomerPicker label={`Whose emails are these? (${t.address})`} onPick={(c) => run(async () => {
            const r = await api<{ key: string }>("/email-replies/inbox/assign", { body: { key: threadKey, customerId: c.id } });
            onMoved(r.key);
          })} />
          <p className="muted" style={{ margin: "6px 0 0", fontSize: 13 }}>Everything waiting from this address goes on that customer&apos;s timeline.</p>
        </div>
      )}
      <div className="em-thread" ref={body}>
        {state.earlier && <div style={{ textAlign: "center" }}><button type="button" className="btn sm" disabled={busy} onClick={earlier}>Show earlier emails</button></div>}
        {!inTrash && t.inTrash > 0 && (
          <p className="muted em-in-trash"><Icon name="trash" size={13} /> {t.inTrash === 1 ? "1 more email of this conversation is" : `${t.inTrash} more emails of this conversation are`} in the Trash. <button type="button" className="linkbtn" onClick={() => leave(onShowTrash)}>Show {t.inTrash === 1 ? "it" : "them"}</button></p>
        )}
        {!emails.length && <p className="muted" style={{ margin: "auto", textAlign: "center" }}>Nothing is left here. <button type="button" className="linkbtn" onClick={onBack}>Back to the list</button></p>}
        {emails.map((e) => (
          <EmailCard key={e.id} e={e} fresh={fresh.current.has(e.id)} focused={focus === e.id} busy={busy}
            onReply={() => leave(() => { setNote(null); setStarting(false); setReplyTo(e.id); })} onOpen={() => setDialog(e.id)}
            onTrash={() => run(async () => { await api(`/email-replies/${e.id}/trash`, { method: "POST" }); await after(e.id); })}
            onUntrash={() => run(async () => { await api(`/email-replies/${e.id}/untrash`, { method: "POST" }); await after(e.id); })}
            onDelete={t.canDelete ? () => deleteOne(e.id) : undefined}
            onRestore={() => run(async () => { await api(`/email-replies/${e.id}/restore`, { method: "POST" }); await after(e.id); })} />
        ))}
      </div>
      <footer className="em-foot">
        <ErrorBox error={error ?? (state ? loadError : null)} />
        {note && <p className="notice" style={{ margin: "0 0 8px" }} role="status">{note}</p>}
        {replyTo
          ? <ReplyTo key={replyTo} id={replyTo} onDirty={setDirty} onCancel={() => leave(() => setReplyTo(null))}
              onSent={async (to) => { dirty.current = false; setReplyTo(null); setNote(`Sent to ${to}.`); toEnd.current = true; await after(); }} />
          : starting && t.customer
            ? <NewEmailBox customerId={t.customer.id} onDirty={setDirty} onCancel={() => leave(() => setStarting(false))}
                onSent={async (to) => { dirty.current = false; setStarting(false); setNote(`Sent to ${to}.`); toEnd.current = true; await after(); }} />
            : (
              <div className="row" style={{ gap: 10, flexWrap: "wrap" }}>
                {latest && <button type="button" className="btn primary" onClick={() => { setNote(null); setReplyTo(latest.id); }}>Reply</button>}
                {canStart && <button type="button" className={`btn${latest ? "" : " primary"}`} title="A new email to this customer, under a subject of its own." onClick={() => { setNote(null); setStarting(true); }}>New email</button>}
                {latest
                  ? <span className="muted" style={{ fontSize: 13, overflowWrap: "anywhere" }}>Reply goes to {latest.from}, about “{latest.subject || "(no subject)"}”</span>
                  : <span className="muted" style={{ fontSize: 13 }}>{filter === "auto" ? "Bring an email back to answer it from here." : inTrash ? "Take an email out of the Trash to answer it from here." : waiting ? "Pick the customer to answer from here, so your answer and what they write back land on their timeline." : theirs[0]?.why ? `${theirs[0].why}.` : "Nothing here to answer."}</span>}
              </div>
            )}
      </footer>
      {dialog && <EmailDialog id={dialog} onClose={() => setDialog(null)} onChanged={() => { void after(); }} />}
    </>
  );
}

/**
 * Settings → Integrations → Email replies: the switch, the reply domain, the copy to the office, what to give the
 * mail service, and (under them) taking in the emails customers write to the office address and keeping the answers
 * the office sends from its own mail app.
 */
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
  const save = (body: SaveSettings, said?: string) => run(async () => {
    s.setData(await api<Settings>("/email-replies/settings", { method: "PUT", body }));
    setDomain(null);
    setNote(said ?? null);
  });
  // While watching for a mailbox's confirmation, look again every 15 seconds so its code shows up without a reload.
  const watching = !!d?.officeWatchUntil && admin;
  const reloadSettings = s.reload;
  useEffect(() => {
    if (!watching) return;
    const t = setInterval(() => { if (!document.hidden) void reloadSettings(); }, 15_000);
    return () => clearInterval(t);
  }, [watching, reloadSettings]);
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
              {d.on ? `Customer emails go out with a reply address at ${d.domain}.` : d.office ? "Replies go to your office address, as they always have, and come in from there with the rest of its mail (below)." : "Replies go to your office address, as they always have. Nothing comes into Crewdesk."}
              {d.lastAt ? ` Last email received ${when(d.lastAt)}.` : d.on ? " Nothing has been received yet." : ""}
            </span>
          </div>
          {d.unmatched > 0 && <p className="notice" style={{ margin: 0 }}><Link href="/email-replies?show=unmatched">{d.unmatched} email{d.unmatched === 1 ? "" : "s"} need{d.unmatched === 1 ? "s" : ""} a customer picked</Link>.</p>}
          {!d.unmatched && <p style={{ margin: 0 }}><Link href="/email-replies">Open the email inbox</Link></p>}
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
          <OfficeMail d={d} admin={admin} busy={busy} save={save} />
          <SentMail d={d} admin={admin} busy={busy} save={save} />
          {admin && <LeftOutList />}
        </>
      )}
    </div>
  );
}

/** A mailbox provider's message with its web addresses made into links (it's plain text: nothing in it runs). */
/** The code in a mailbox's confirmation, when it names one: "Confirmation code: 4815…", "verification code is AB12C9", or Gmail's "(#4815…)" subject. */
function forwardingCode(n: { subject: string; text: string }): string | null {
  return n.text.match(/(?:confirmation|verification)\s+code(?:\s+is)?\s*:?\s*(?=[A-Za-z]*\d)([A-Za-z0-9]{4,12})\b/i)?.[1] ?? n.subject.match(/#(\d{5,12})/)?.[1] ?? null;
}

function Linked({ text }: { text: string }) {
  return <>{text.split(/(https:\/\/[^\s<>"]+)/g).map((part, i) => (/^https:\/\//.test(part) ? <a key={i} href={part} target="_blank" rel="noopener noreferrer">{part}</a> : part))}</>;
}

/**
 * Emails customers write to the office address on their own. The office mailbox forwards a copy of its mail to an
 * address on the reply domain; what a customer sent lands on their timeline, and the rest stays in the mailbox only.
 */
function OfficeMail({ d, admin, busy, save }: {
  d: Settings; admin: boolean; busy: boolean; save: (body: SaveSettings, said?: string) => void;
}) {
  const [copied, setCopied] = useState(false);
  const office = d.officeEmail ?? "your office address";
  const notes = d.officeNotes ?? (d.officeNote ? [d.officeNote] : []);
  const week = d.officeWeek;
  const watchTime = d.officeWatchUntil ? new Date(d.officeWatchUntil).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }) : null;
  return (
    <div className="stack em-office" id="office-email">
      <div>
        <h3 className="em-h" style={{ fontSize: 16 }}>Emails written to your office address</h3>
        <p className="muted" style={{ margin: 0 }}>
          Customers also write to {office} on their own. Have that mailbox forward a copy of its mail to Crewdesk, and the emails your customers send land on their timelines and in the Email inbox, like replies do.
          Your office inbox keeps everything, as it does now. Mail from anyone who isn&apos;t a customer stays there only.
        </p>
      </div>
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        <span className={`badge ${d.office ? "ok" : ""}`} aria-label={`Office address emails: ${d.office ? "on" : "off"}`}>{d.office ? "On" : "Off"}</span>
        <span className="muted" style={{ fontSize: 13 }}>
          {d.office
            ? <>{d.officeLastAt ? `Last forwarded email arrived ${when(d.officeLastAt)}.` : "Nothing has been forwarded yet."} In the last 7 days: {week.taken} taken in, {week.leftOut} left in the office inbox only.</>
            : "Emails written to the office address stay in the office inbox only."}
        </span>
      </div>
      {admin && notes.length > 0 && (
        <div className="notice em-note" role="status">
          {notes.map((n, i) => {
            const gmail = /(^|<)forwarding-noreply@google\.com>?$/i.test(n.from);
            const code = forwardingCode(n);
            return (
              <div key={`${n.at}-${i}`} className="stack" style={{ gap: 4, ...(i ? { borderTop: "1px solid var(--border)", paddingTop: 10, marginTop: 6 } : {}) }}>
                <strong>{gmail ? "Gmail is asking you to confirm the forwarding." : "This looks like your mailbox asking you to confirm the forwarding."}</strong>
                {!gmail && <div>Check that it&apos;s from your mail provider before you open a link in it.</div>}
                {code && <div>Confirmation code: <strong className="em-code">{code}</strong> <span className="muted">(type it where the mailbox&apos;s settings ask, or open the link below)</span></div>}
                <div className="muted" style={{ fontSize: 13 }}>{n.subject} · from {n.from} · {when(n.at)}</div>
                <div className="em-note-text"><Linked text={n.text} /></div>
              </div>
            );
          })}
          <div><button type="button" className="btn" disabled={busy} onClick={() => save({ clearOfficeNote: true })}>{notes.length > 1 ? "Done, clear these" : "Done, clear this"}</button></div>
        </div>
      )}
      {admin && (
        <>
          <ol className="em-steps">
            <li>
              <strong>Turn it on.</strong> This uses the reply domain from the steps above: Postmark&apos;s Pro plan, the MX record and the webhook address have to be in place. Reply addresses themselves can stay off.
              <div className="row" style={{ gap: 8, marginTop: 6, flexWrap: "wrap" }}>
                {d.office
                  ? <button type="button" className="btn" disabled={busy} onClick={() => confirm("Stop taking in emails written to the office address? They'll stay in the office inbox only. Also remove the forwarding in the mailbox's settings.") && save({ office: false })}>Turn off</button>
                  : <button type="button" className="btn primary" disabled={busy || !d.domain} title={d.domain ? undefined : "Save the reply domain first"} onClick={() => save({ office: true }, "On. Now set the office mailbox to forward to the address in the next step.")}>Turn on</button>}
              </div>
            </li>
            <li>
              <strong>Forward the office mailbox.</strong> In the settings of {d.officeEmail ? <>the {d.officeEmail} mailbox</> : "your office mailbox"}, add automatic forwarding to this address, and choose to keep a copy in the mailbox.
              Keep the address to yourselves: Crewdesk trusts what arrives at it as having come through your mailbox.
              <div className="row" style={{ gap: 8, marginTop: 6, flexWrap: "wrap" }}>
                <input aria-label="Address to forward the office mailbox to" readOnly value={d.officeAddress ?? ""} placeholder="Save the reply domain first" onFocus={(e) => e.currentTarget.select()} style={{ flex: "1 1 260px", maxWidth: 380, fontFamily: "ui-monospace, monospace", fontSize: 13 }} />
                <button type="button" className="btn" disabled={!d.officeAddress} onClick={() => { navigator.clipboard?.writeText(d.officeAddress ?? "").then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); }, () => {}); }}>{copied ? "Copied" : "Copy"}</button>
              </div>
              <div className="row" style={{ gap: 8, marginTop: 8, flexWrap: "wrap", alignItems: "center" }}>
                {watchTime
                  ? <>
                      <span className="badge ok">Watching for a confirmation until {watchTime}</span>
                      <button type="button" className="btn" disabled={busy} onClick={() => save({ watchOffice: false }, "Stopped watching.")}>Stop watching</button>
                    </>
                  : <button type="button" className="btn" disabled={busy || !d.officeAddress} onClick={() => save({ watchOffice: true }, "Watching for 2 hours. Now add the forwarding in the mailbox's settings.")}>Watch for a confirmation</button>}
                <span className="muted" style={{ fontSize: 13, flex: "1 1 260px" }}>
                  Press this first when you set up forwarding with a provider other than Gmail, or move the office mailbox to a new one. Most providers email a code to this address before they forward anything: for the next 2 hours it shows up on this card.
                </span>
              </div>
              <ul className="em-how muted">
                <li><strong>Zoho Mail:</strong> press Watch for a confirmation above, then in mailadmin.zoho.com → Users → the person → Mailbox settings → Email forwarding, add this address and leave &quot;Delete Zoho Mail&apos;s copy&quot; off. Zoho emails a verification code to this address: it shows up on this card. Do it for each mailbox that should forward (the code for each comes separately).</li>
                <li><strong>Gmail or Google Workspace:</strong> Settings → See all settings → Forwarding and POP/IMAP → Add a forwarding address. Gmail emails a confirmation code to that address: it shows up on this card within a minute. Then choose &quot;Forward a copy of incoming mail&quot; and &quot;keep Gmail&apos;s copy in the Inbox&quot;.</li>
                <li><strong>Outlook or Microsoft 365:</strong> Settings → Mail → Forwarding → Enable forwarding, with &quot;Keep a copy of forwarded messages&quot; ticked. Microsoft 365 turns forwarding to outside addresses away unless your Microsoft 365 admin allows it, and the customer gets their email bounced back: have it allowed first.</li>
              </ul>
            </li>
            <li>
              <strong>Try it.</strong> Send an email to {office} from an address that is on a customer&apos;s file. It should be on their timeline within a minute or two.
            </li>
          </ol>
          <fieldset className="em-choice">
            <legend>Emails from an address no customer has</legend>
            <label className="row" style={{ gap: 8, alignItems: "flex-start" }}>
              <input type="radio" name="office-unknown" checked={d.officeUnknown === "leave"} disabled={busy} onChange={() => save({ officeUnknown: "leave" })} style={{ width: "auto", marginTop: 3 }} />
              <span>Leave them in the office inbox only<span className="muted" style={{ display: "block", fontSize: 13 }}>Suppliers, newsletters and everyone else. Crewdesk notes who each was from and its subject, nothing more.</span></span>
            </label>
            <label className="row" style={{ gap: 8, alignItems: "flex-start" }}>
              <input type="radio" name="office-unknown" checked={d.officeUnknown === "hold"} disabled={busy} onChange={() => save({ officeUnknown: "hold" })} style={{ width: "auto", marginTop: 3 }} />
              <span>Hold them under Needs a customer<span className="muted" style={{ display: "block", fontSize: 13 }}>An email a person wrote waits in the Email inbox for you to pick the customer or set it aside. Newsletters and spam still stay out.</span></span>
            </label>
          </fieldset>
          <p className="muted" style={{ margin: 0, fontSize: 13 }}>
            An email that reached someone another way can be passed on by hand: forward it to the address above from the office mailbox, or from the address a staff member signs in with, and it&apos;s filed under whoever wrote it.
          </p>
        </>
      )}
    </div>
  );
}

/**
 * Answers the office writes in its own mail app, not from Crewdesk. A copy of each goes (by Bcc) to an address on the
 * reply domain made for this, and what went to a customer is kept beside their emails.
 */
function SentMail({ d, admin, busy, save }: { d: Settings; admin: boolean; busy: boolean; save: (body: SaveSettings, said?: string) => void }) {
  const [copied, setCopied] = useState(false);
  const office = d.officeEmail ?? "your office address";
  return (
    <div className="stack em-office" id="sent-email">
      <div>
        <h3 className="em-h" style={{ fontSize: 16 }}>Answers sent from your mail app</h3>
        <p className="muted" style={{ margin: 0 }}>
          An answer written in Crewdesk (Reply, New email) is kept as it&apos;s sent. One written in the office&apos;s own mail app isn&apos;t, unless a copy comes here: put the address below in <strong>Bcc</strong>,
          and what you sent the customer is kept on their timeline and in their conversation in the Email inbox, with its files, marked &quot;Sent from the mail app&quot;.
        </p>
      </div>
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        <span className={`badge ${d.sent ? "ok" : ""}`} aria-label={`Mail app answers: ${d.sent ? "on" : "off"}`}>{d.sent ? "On" : "Off"}</span>
        <span className="muted" style={{ fontSize: 13 }}>
          {d.sent
            ? <>{d.sentLastAt ? `Last copy arrived ${when(d.sentLastAt)}.` : "No copy has arrived yet."} In the last 7 days: {d.officeWeek.sent} kept{d.officeWeek.sentLeftOut ? `, ${d.officeWeek.sentLeftOut} left out` : ""}.</>
            : "Answers sent from the mail app stay in its Sent folder only."}
        </span>
      </div>
      {admin && d.sentShown && (
        <div className="notice warn em-note" role="status">
          <strong>The Bcc address was put where a customer could see it.</strong>
          <div>On {when(d.sentShown.at)} it was in To or Cc of an email to {d.sentShown.to}, not in Bcc. The email was kept. Someone who has the address could send Crewdesk an email made to look like yours and have it kept as one you sent, so it&apos;s safest to change it.</div>
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            <button type="button" className="btn" disabled={busy} onClick={() => confirm("Give this a new address? The one in use now stops working at once, so put the new one in your mail app (and in any rule that adds it) straight away.") && save({ newSentAddress: true }, "New address made. Put it in your mail app in place of the old one.")}>Change the address</button>
            <button type="button" className="btn" disabled={busy} onClick={() => save({ clearSentShown: true })}>Keep it, clear this</button>
          </div>
        </div>
      )}
      {admin && (
        <ol className="em-steps">
          <li>
            <strong>Turn it on.</strong> This uses the reply domain from the steps at the top: Postmark&apos;s Pro plan, the MX record and the webhook address have to be in place. Reply addresses and the office mailbox&apos;s forwarding can stay off.
            <div className="row" style={{ gap: 8, marginTop: 6, flexWrap: "wrap" }}>
              {d.sent
                ? <button type="button" className="btn" disabled={busy} onClick={() => confirm("Stop keeping answers sent from the mail app? Copies sent to the address will be dropped. What's already kept stays.") && save({ sent: false })}>Turn off</button>
                : <button type="button" className="btn primary" disabled={busy || !d.domain} title={d.domain ? undefined : "Save the reply domain first"} onClick={() => save({ sent: true }, "On. Put the address in the next step in Bcc when you write to a customer from your mail app.")}>Turn on</button>}
            </div>
          </li>
          <li>
            <strong>Bcc this address.</strong> Always Bcc, never To or Cc: in Bcc the customer doesn&apos;t see it, and their answer can&apos;t go to it.
            <div className="row" style={{ gap: 8, marginTop: 6, flexWrap: "wrap" }}>
              <input aria-label="Address to Bcc from the mail app" readOnly value={d.sentAddress ?? ""} placeholder="Save the reply domain first" onFocus={(e) => e.currentTarget.select()} style={{ flex: "1 1 260px", maxWidth: 380, fontFamily: "ui-monospace, monospace", fontSize: 13 }} />
              <button type="button" className="btn" disabled={!d.sentAddress} onClick={() => { navigator.clipboard?.writeText(d.sentAddress ?? "").then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); }, () => {}); }}>{copied ? "Copied" : "Copy"}</button>
              {!d.sentShown && <button type="button" className="linkbtn" disabled={busy || !d.sentAddress} onClick={() => confirm("Give this a new address? The one in use now stops working at once, so put the new one in your mail app (and in any rule that adds it) straight away.") && save({ newSentAddress: true }, "New address made. Put it in your mail app in place of the old one.")}>Change the address</button>}
            </div>
            <ul className="em-how muted">
              <li><strong>By hand:</strong> add it to Bcc when you write to a customer or answer one. Saving it in the mail app&apos;s contacts under a name like &quot;Crewdesk copy&quot; makes it quick to pick.</li>
              <li><strong>From Crewdesk:</strong> <em>Answer in your mail app</em> on an email fills it in for you.</li>
              <li><strong>Microsoft 365, on its own:</strong> whoever looks after your Microsoft 365 can add a mail flow rule (Exchange admin center → Mail flow → Rules) that Bccs what the office mailbox sends to this address. A new rule can take half an hour to start working.</li>
              <li><strong>Google Workspace:</strong> ask whoever looks after it whether a Gmail routing rule can copy the mailbox&apos;s sent mail to this address. An ordinary Gmail account has no automatic Bcc, so there it&apos;s by hand.</li>
            </ul>
          </li>
          <li>
            <strong>What&apos;s kept.</strong> Only email sent from {office}, or from the address a staff member signs in to Crewdesk with, to an address that belongs to one customer: on their file, or one they&apos;ve written in from.
            An answer is tied to the email it answers. Anything else the copy brings (a note to a supplier, say) isn&apos;t kept: it&apos;s listed under what was left out, with who it went to and its subject.
          </li>
          <li>
            <strong>Try it.</strong> From your mail app, answer a customer&apos;s email with the address in Bcc. It should be in their conversation within a minute or two.
          </li>
        </ol>
      )}
    </div>
  );
}

/** Emails that reached Crewdesk and weren't taken in: who each was from (and, for one the office sent, who it went to) and its subject. */
function LeftOutList() {
  const [showLeft, setShowLeft] = useState(false);
  const left = useApi<LeftOut[]>(showLeft ? "/email-replies/office/left-out" : null);
  const sentTo = !!left.data?.some((l) => l.to);
  return (
    <div className="em-office" id="left-out">
      <button type="button" className="linkbtn" aria-expanded={showLeft} onClick={() => setShowLeft(!showLeft)}>{showLeft ? "Hide what was left out" : "Show what was left out (last 30 days)"}</button>
      {showLeft && (
        <div className="em-left">
          <ErrorBox error={left.error} />
          {left.data && !left.data.length && <p className="muted" style={{ margin: "6px 0 0" }}>Nothing was left out.</p>}
          {left.data && left.data.length > 0 && (
            <>
              <p className="muted" style={{ margin: "6px 0", fontSize: 13 }}>
                These are in the office mailbox (what the office sent, in its Sent folder). To have someone&apos;s emails come in from now on, add their address to the customer: their email, their bill to email, or a contact&apos;s.
              </p>
              <table className="em-left-table">
                <thead><tr><th>When</th><th>From</th>{sentTo && <th>To</th>}<th>Subject</th><th>Why</th></tr></thead>
                <tbody>
                  {left.data.map((l) => (
                    <tr key={l.id}><td>{when(l.at)}</td><td>{l.name ? `${l.name} <${l.from}>` : l.from}</td>{sentTo && <td>{l.to ?? ""}</td>}<td>{l.subject || "(no subject)"}</td><td>{WHY_LEFT[l.why] ?? l.why}</td></tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
        </div>
      )}
    </div>
  );
}
