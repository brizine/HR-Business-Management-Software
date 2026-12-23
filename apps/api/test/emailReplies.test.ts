/**
 * Customer replies by email: the reply address on what goes out, what the mail service posts back, whose it is
 * (the code, else the sender), what never shows (out-of-office, spam, repeats), the copy to the office, the
 * email in full with its files, answering from Crewdesk, the inbox (conversations, unread, search), and emails
 * written to the office address (forwarded in by the office mailbox: customers' are kept, the rest left out),
 * answers the office sends from its own mail app, emails sent to one customer with Email Customers, and the
 * invoices, estimates, reminders, receipts and notices Crewdesk sends, kept in the customer's conversation.
 * (Each receipt and notice is checked where it's sent too: the portal, prepayment, billing rules, office tools and
 * visit form tests.)
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app";
import { pool } from "../src/db";
import { emailTransport, OWN_MAIL_HEADER, sendingAddress, setEmailTransport, WEB_URL, type EmailMessage, type SentEmailKeep } from "../src/lib/channels";
import { drainCustomerMessages, setMessageGap, setMessageQueueScope } from "../src/lib/customerMessages";
import { unwrapForward } from "../src/lib/emailReplies";
import { runEstimateReminders } from "../src/lib/estimateReminders";
import { sendTemplateEmail } from "../src/lib/templates";
import { visitTeller } from "../src/lib/visitNotices";
import { sendInvoice } from "../src/routes/invoices";
import { flushNotifications, setPushTransport } from "../src/lib/notify";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@replies.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};
const sent: EmailMessage[] = [];
let hook = "";
let n = 0;

async function call(method: string, url: string, who: string, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: { authorization: `Bearer ${T[who]}` } });
  let body: any = null;
  try { body = res.json(); } catch { body = res.rawPayload; }
  return { status: res.statusCode, body, headers: res.headers };
}
/** The mail service calling with one email. */
async function post(m: Record<string, unknown>, to = hook) {
  const res = await app.inject({ method: "POST", url: to, payload: { MessageID: `m-${suffix}-${++n}`, Subject: "Re: Your invoice", TextBody: "Thanks!", ...m } });
  await flushNotifications();
  return res.statusCode;
}
const rowFor = async (messageId: string) => (await pool.query("select * from customer_emails where provider_id = $1", [messageId])).rows[0];
const last = async () => (await pool.query("select * from customer_emails where company_id = $1 order by created_at desc limit 1", [ID.company])).rows[0];
const timeline = async (who: string) => ((await call("GET", `/customers/${ID[who]}/timeline?kinds=email`, "office")).body as any[]).filter((i) => i.emailId);
/** Sends an invoice to a customer by email; gives back the message as it went out. */
async function invoiceTo(who: string) {
  const made = await call("POST", "/invoices", "office", { customerId: ID[who], lines: [{ description: "Fertilizer round", quantity: 1, unitPriceCents: 4500 }] });
  expect(made.status, JSON.stringify(made.body)).toBe(200);
  sent.length = 0;
  const r = await call("POST", `/invoices/${made.body.id}/send`, "office", { via: ["email"] });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  expect(sent).toHaveLength(1);
  return sent[0];
}
const codeIn = (replyTo: string | undefined) => replyTo?.match(/reply\+([0-9a-f]{32})@/)?.[1] ?? "";

beforeAll(async () => {
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  setEmailTransport({ send: async (m) => { sent.push(m); } });
  app = await buildApp({ logger: false });
  T.owner = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Replies Co", firstName: "Ro", lastName: "Owner", email: email("owner"), password: "password123" } })).json().token;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  // The owner's deletes need deleting switched on (Settings → Recycle Bin); these tests are about the deletes themselves.
  await call("PUT", "/recycle-bin/deleting", "owner", { on: true, autoOff: "never" });
  for (const [who, role] of [["office", "manager"], ["tech", "employee"]] as const) {
    await call("POST", "/employees", "owner", { firstName: who, lastName: "Person", email: email(who), password: "password123", role });
    T[who] = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email(who), password: "password123" } })).json().token;
  }
  ID.company = (await pool.query("select company_id from employees where email = $1", [email("owner")])).rows[0].company_id;
  await pool.query("update companies set email = $1 where id = $2", [email("frontdesk"), ID.company]);
  const mk = async (b: Record<string, unknown>) => { const r = await call("POST", "/customers", "office", b); expect(r.status, JSON.stringify(r.body)).toBe(200); return r.body.id as string; };
  ID.ann = await mk({ firstName: "Ann", lastName: "Archer", email: email("ann"), delivery: ["email"] });
  ID.bob = await mk({ firstName: "Bob", lastName: "Baker", email: email("bob"), delivery: ["email"] });
  // Two customers who share one address (a couple with an account each).
  ID.cy = await mk({ firstName: "Cy", lastName: "Shared", email: email("shared") });
  ID.di = await mk({ firstName: "Di", lastName: "Shared", email: email("shared") });

  // Somebody else's company, to be sure nothing crosses over.
  T.other = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Other Co", firstName: "Ot", lastName: "Her", email: email("other"), password: "password123" } })).json().token;
  await call("PUT", "/auth/policy", "other", { twoFactorRequiredFor: "none" });
  // So that what stops the other company deleting this one's emails is that they aren't theirs, not their own switch.
  await call("PUT", "/recycle-bin/deleting", "other", { on: true, autoOff: "never" });
});

afterAll(async () => {
  await flushNotifications();
  setEmailTransport(null);
  await app.close();
});

describe("Settings", () => {
  it("starts off, with the address the mail service is to call", async () => {
    const s = (await call("GET", "/email-replies/settings", "owner")).body;
    expect(s.on).toBe(false);
    expect(s.forward).toBe(true);
    expect(s.hookAddress).toMatch(/\/email-in\/postmark\/[\w-]{20,}$/);
    hook = new URL(s.hookAddress).pathname.replace(/^.*(?=\/email-in\/)/, "");
    // The same address every time it's asked for. It works like a password, so a manager isn't shown it.
    expect((await call("GET", "/email-replies/settings", "owner")).body.hookAddress).toBe(s.hookAddress);
    const office = (await call("GET", "/email-replies/settings", "office")).body;
    expect(office).toMatchObject({ on: false, hookAddress: null });
  });

  it("needs a reply domain before it turns on, and only an admin changes it", async () => {
    expect((await call("PUT", "/email-replies/settings", "owner", { on: true })).status).toBe(400);
    expect((await call("PUT", "/email-replies/settings", "owner", { domain: "not a domain" })).status).toBe(400);
    expect((await call("PUT", "/email-replies/settings", "office", { domain: "reply.replies.test" })).status).toBe(403);
    expect((await call("GET", "/email-replies/settings", "tech")).status).toBe(403);
  });

  it("while it's off, replies go to the company's own address as before", async () => {
    const m = await invoiceTo("ann");
    expect(m.replyTo).toBe(email("frontdesk"));
  });

  it("turned on: each customer email carries a reply address of its own", async () => {
    const s = await call("PUT", "/email-replies/settings", "owner", { on: true, domain: " Reply.Replies.TEST " });
    expect(s.status, JSON.stringify(s.body)).toBe(200);
    expect(s.body).toMatchObject({ on: true, domain: "reply.replies.test" });
    const a = await invoiceTo("ann");
    const b = await invoiceTo("bob");
    expect(a.replyTo).toMatch(/^"Replies Co" <reply\+[0-9a-f]{32}@reply\.replies\.test>$/);
    expect(codeIn(a.replyTo)).not.toBe(codeIn(b.replyTo));
    ID.annCode = codeIn(a.replyTo);
    ID.bobCode = codeIn(b.replyTo);
    // The code is that email's line in the log.
    const log = (await pool.query("select customer_id from email_log where replace(id::text, '-', '') = $1", [ID.annCode])).rows[0];
    expect(log.customer_id).toBe(ID.ann);
  });
});

describe("Receiving", () => {
  it("refuses an address nobody has", async () => {
    expect(await post({ From: email("ann") }, "/email-in/postmark/not-a-real-one")).toBe(403);
  });

  it("puts a reply on the timeline of the customer the email was sent to, whoever answers it", async () => {
    sent.length = 0;
    const id = `code-${suffix}`;
    // Ann's husband answers from his own address: the code says whose it is.
    expect(await post({
      MessageID: id, From: `"Al Archer" <${email("al")}>`, FromFull: { Email: email("al"), Name: "Al Archer" }, MailboxHash: ID.annCode,
      OriginalRecipient: `reply+${ID.annCode}@reply.replies.test`, Subject: "Re: Invoice from Replies Co",
      StrippedTextReply: "Please skip the back yard next time.", TextBody: "Please skip the back yard next time.\n\nOn Tue, Replies Co wrote:\n> Your invoice is ready.",
    })).toBe(200);
    const row = await rowFor(id);
    expect(row).toMatchObject({ customer_id: ID.ann, matched_by: "code", status: "received", from_email: email("al"), from_name: "Al Archer", reply: "Please skip the back yard next time." });
    expect(row.text).toContain("> Your invoice is ready.");
    expect(row.answers_subject).toMatch(/invoice/i);

    // (The invoice emails she was sent are on her timeline too: see the last tests.)
    const items = (await timeline("ann")).filter((i) => i.id.startsWith("in-"));
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: "email", title: "Email from Al Archer", emailId: row.id });
    expect(items[0].body).toContain("Please skip the back yard next time.");
    expect(items[0].body).not.toContain("Your invoice is ready");
    expect(items[0].by).toMatch(/^In reply to "/);

    // The office is told, and gets a copy it can answer straight to the sender.
    const inbox = (await call("GET", "/notifications", "office")).body;
    const note = (inbox.items ?? inbox).find((x: any) => x.title === "Email from Ann Archer");
    expect(note, JSON.stringify(inbox).slice(0, 400)).toBeTruthy();
    expect(note.link).toEqual({ screen: "customer", id: ID.ann });
    const copy = sent.find((m) => m.to === email("frontdesk"));
    expect(copy, JSON.stringify(sent.map((m) => [m.to, m.subject]))).toBeTruthy();
    expect(copy!.replyTo).toBe(email("al"));
    expect(copy!.subject).toBe("Ann Archer: Re: Invoice from Replies Co");
    expect(copy!.text).toContain("Please skip the back yard next time.");
    expect(copy!.text).toContain(`/customers/${ID.ann}?email=${row.id}`);
    expect((await rowFor(id)).forwarded_at).toBeTruthy();
    expect((await call("GET", "/email-replies/settings", "office")).body.lastAt).toBeTruthy();
  });

  it("reads the code from the address when the mail service doesn't spell it out", async () => {
    const id = `to-${suffix}`;
    await post({ MessageID: id, From: email("someone-else"), ToFull: [{ Email: `Reply+${ID.bobCode.toUpperCase()}@reply.replies.test` }] });
    expect(await rowFor(id)).toMatchObject({ customer_id: ID.bob, matched_by: "code" });
  });

  it("with no code, goes by the sender's address when one customer has it", async () => {
    const id = `sender-${suffix}`;
    await post({ MessageID: id, From: `Bob <${email("bob").toUpperCase()}>`, Subject: "Question about my lawn", TextBody: "Can you come Friday?" });
    expect(await rowFor(id)).toMatchObject({ customer_id: ID.bob, matched_by: "sender", status: "received", answers_log_id: null });
    const items = await timeline("bob");
    expect(items[0].body).toContain("Question about my lawn");
    expect(items[0].body).toContain("Can you come Friday?");
  });

  it("matches a contact's or a bill to address too", async () => {
    await pool.query("update customers set billing_email = $1 where id = $2", [email("ann-books"), ID.ann]);
    const id = `billto-${suffix}`;
    await post({ MessageID: id, From: email("ann-books") });
    expect(await rowFor(id)).toMatchObject({ customer_id: ID.ann, matched_by: "sender" });
  });

  it("leaves it for the office when it can't tell: an address two customers share, or one nobody has", async () => {
    sent.length = 0;
    const shared = `shared-${suffix}`;
    const stranger = `stranger-${suffix}`;
    await post({ MessageID: shared, From: email("shared") });
    await post({ MessageID: stranger, From: email("stranger"), FromName: "Sam Stranger", Subject: "Quote please", TextBody: "How much for a quarter acre?" });
    expect(await rowFor(shared)).toMatchObject({ customer_id: null, matched_by: null, status: "received" });
    const row = await rowFor(stranger);
    expect(row).toMatchObject({ customer_id: null, status: "received" });

    const list = (await call("GET", "/email-replies/inbox?filter=unmatched", "office")).body.threads as any[];
    expect(list.map((t) => t.last.id)).toEqual(expect.arrayContaining([row.id, (await rowFor(shared)).id]));
    expect(list.every((t) => t.customer === null)).toBe(true);
    expect((await call("GET", "/email-replies/count", "office")).body.unmatched).toBe(2);
    const inbox = (await call("GET", "/notifications", "office")).body;
    const note = (inbox.items ?? inbox).find((x: any) => /^Email from Sam Stranger/.test(x.title));
    expect(note.link).toEqual({ screen: "email-replies", id: row.id });
    // The copy says nobody was picked, and where to pick.
    const copy = sent.find((m) => m.subject === "Sam Stranger: Quote please");
    expect(copy!.text).toContain(`/email-replies?open=${row.id}`);

    // The office says whose it is: now it's on that customer's timeline.
    const before = (await timeline("cy")).length;
    const a = await call("POST", `/email-replies/${row.id}/assign`, "office", { customerId: ID.cy });
    expect(a.status, JSON.stringify(a.body)).toBe(200);
    expect(await rowFor(stranger)).toMatchObject({ customer_id: ID.cy, matched_by: "office" });
    expect((await timeline("cy")).length).toBe(before + 1);
    expect((await call("GET", "/email-replies/count", "office")).body.unmatched).toBe(1);
    // Not a customer of another company.
    const theirs = (await call("POST", "/customers", "other", { firstName: "Zed", lastName: "Zane", email: email("zed") })).body.id;
    expect((await call("POST", `/email-replies/${row.id}/assign`, "office", { customerId: theirs })).status).toBe(400);
  });

  it("keeps an out-of-office or a bounce, but shows it nowhere and forwards nothing", async () => {
    sent.length = 0;
    const before = (await timeline("ann")).length;
    const ooo = `ooo-${suffix}`;
    const bounce = `bounce-${suffix}`;
    const subject = `oo-subject-${suffix}`;
    await post({ MessageID: ooo, From: email("ann"), MailboxHash: ID.annCode, Subject: "Re: Invoice", Headers: [{ Name: "Auto-Submitted", Value: "auto-replied" }] });
    await post({ MessageID: bounce, From: "MAILER-DAEMON@mail.replies.test", MailboxHash: ID.annCode, Subject: "Undeliverable: Invoice" });
    await post({ MessageID: subject, From: email("ann"), Subject: "Automatic reply: Invoice from Replies Co" });
    for (const id of [ooo, bounce, subject]) expect(await rowFor(id)).toMatchObject({ status: "auto" });
    expect((await timeline("ann")).length).toBe(before);
    // No copy, and nobody is told.
    expect(sent).toHaveLength(0);
    // A person who writes "Auto-Submitted: no" is a person.
    const person = `person-${suffix}`;
    await post({ MessageID: person, From: email("ann"), Headers: [{ Name: "Auto-Submitted", Value: "no" }] });
    expect(await rowFor(person)).toMatchObject({ status: "received" });
    // The office can look through what was set aside.
    const auto = (await call("GET", "/email-replies/inbox?filter=auto", "office")).body.threads as any[];
    expect(auto.map((t) => t.last.status)).toEqual(expect.arrayContaining(["auto"]));
  });

  it("sets spam aside unless it answers one of our emails", async () => {
    const spam = `spam-${suffix}`;
    const scored = `scored-${suffix}`;
    const real = `real-${suffix}`;
    await post({ MessageID: spam, From: email("spammer"), Headers: [{ Name: "X-Spam-Status", Value: "Yes" }] });
    await post({ MessageID: scored, From: email("bob"), Headers: [{ Name: "X-Spam-Score", Value: "7.2" }] });
    await post({ MessageID: real, From: email("bob"), MailboxHash: ID.bobCode, Headers: [{ Name: "X-Spam-Status", Value: "Yes" }, { Name: "X-Spam-Score", Value: "6.0" }] });
    expect(await rowFor(spam)).toMatchObject({ status: "spam" });
    expect(await rowFor(scored)).toMatchObject({ status: "spam" });
    expect(await rowFor(real)).toMatchObject({ status: "received", matched_by: "code" });
    // A message the sender's own domain disowns isn't taken for the customer's; one it only doubts is.
    const forged = `forged-${suffix}`;
    const soft = `soft-${suffix}`;
    await post({ MessageID: forged, From: email("bob"), Headers: [{ Name: "Received-SPF", Value: "Fail (sender SPF not authorized) identity=mailfrom" }] });
    await post({ MessageID: soft, From: email("bob"), Headers: [{ Name: "Received-SPF", Value: "Softfail (domain owner discourages use of this host)" }] });
    expect(await rowFor(forged)).toMatchObject({ status: "spam" });
    expect(await rowFor(soft)).toMatchObject({ status: "received", matched_by: "sender" });
  });

  it("refuses a wrong address before reading what was sent", async () => {
    // Far over the size limit: a known address would answer "too large"; an unknown one is turned away first.
    const res = await app.inject({ method: "POST", url: "/email-in/postmark/not-a-real-one-not-a-real-one", headers: { "content-type": "application/json", "content-length": String(60 * 1024 * 1024) }, payload: "{}" });
    expect(res.statusCode).toBe(403);
  });

  it("takes the same email in once, however often it's sent", async () => {
    const id = `twice-${suffix}`;
    sent.length = 0;
    expect(await post({ MessageID: id, From: email("bob") })).toBe(200);
    expect(await post({ MessageID: id, From: email("bob") })).toBe(200);
    expect((await pool.query("select count(*)::int as n from customer_emails where provider_id = $1", [id])).rows[0].n).toBe(1);
    expect(sent.filter((m) => m.to === email("frontdesk"))).toHaveLength(1);
  });

  it("doesn't take another company's code as its own", async () => {
    // The other company turns replies on and gets Ann's code posted to its address.
    const theirs = (await call("PUT", "/email-replies/settings", "other", { on: true, domain: "reply.other.test" })).body;
    const id = `cross-${suffix}`;
    await post({ MessageID: id, From: email("nobody"), MailboxHash: ID.annCode }, new URL(theirs.hookAddress).pathname.replace(/^.*(?=\/email-in\/)/, ""));
    const row = await rowFor(id);
    expect(row.company_id).not.toBe(ID.company);
    expect(row).toMatchObject({ customer_id: null, answers_log_id: null });
  });

  it("stops handing out reply addresses when turned off, yet still takes replies to earlier emails", async () => {
    await call("PUT", "/email-replies/settings", "owner", { on: false });
    expect((await invoiceTo("ann")).replyTo).toBe(email("frontdesk"));
    const id = `late-${suffix}`;
    expect(await post({ MessageID: id, From: email("ann"), MailboxHash: ID.annCode })).toBe(200);
    expect(await rowFor(id)).toMatchObject({ customer_id: ID.ann, matched_by: "code" });
    await call("PUT", "/email-replies/settings", "owner", { on: true });
  });

  it("forwards nothing when the office turned the copy off", async () => {
    await call("PUT", "/email-replies/settings", "owner", { forward: false });
    sent.length = 0;
    await post({ From: email("ann"), MailboxHash: ID.annCode });
    expect(sent.filter((m) => m.to === email("frontdesk"))).toHaveLength(0);
    expect((await last()).forwarded_at).toBeNull();
    await call("PUT", "/email-replies/settings", "owner", { forward: true });
  });

  it("doesn't email the same inbox twice: the copy is enough for someone whose address is the office's", async () => {
    // Managers with no phone app hear by email. The owner's address is also the office's here.
    await pool.query("update companies set email = $1 where id = $2", [email("owner").toUpperCase(), ID.company]);
    sent.length = 0;
    await post({ From: email("ann"), MailboxHash: ID.annCode, Subject: "Re: one inbox" });
    const toOwner = sent.filter((m) => m.to.toLowerCase() === email("owner"));
    expect(toOwner.map((m) => m.subject)).toEqual(["Ann Archer: Re: one inbox"]);
    expect(sent.filter((m) => m.to === email("office")).map((m) => m.subject)).toEqual(["Email from Ann Archer"]);
    await pool.query("update companies set email = $1 where id = $2", [email("frontdesk"), ID.company]);
  });
});

describe("The email in full", () => {
  const pdf = Buffer.from("%PDF-1.4 made up for a test");
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
  let id = "";

  it("keeps the message as formatted and its files, and shows them safely", async () => {
    sent.length = 0;
    const mid = `full-${suffix}`;
    await post({
      MessageID: mid, From: email("ann"), MailboxHash: ID.annCode, Subject: "Re: Invoice", StrippedTextReply: "Photo attached.",
      TextBody: "Photo attached.\n\n> Your invoice is ready.",
      HtmlBody: `<div onclick="steal()">Photo <b>attached</b>.<script>alert(1)</script><img src="cid:pic1@mail" alt="weeds"><img src="https://tracker.example/open.gif" alt="logo">
        <a href="https://example.com/x">a link</a><a href="javascript:alert(1)">bad</a><iframe src="https://example.com"></iframe><form action="https://example.com"><input name="x"></form>
        <blockquote style="color:#555;position:fixed">Your invoice is ready.</blockquote></div>`,
      Attachments: [
        { Name: "estimate.pdf", Content: pdf.toString("base64"), ContentType: "application/pdf", ContentLength: pdf.length },
        { Name: "weeds.png", Content: png.toString("base64"), ContentType: "image/png", ContentLength: png.length, ContentID: "<pic1@mail>" },
        { Name: "page.html", Content: Buffer.from("<script>alert(1)</script>").toString("base64"), ContentType: "text/html", ContentLength: 25 },
      ],
    });
    id = (await rowFor(mid)).id;
    const items = await timeline("ann");
    expect(items[0].body).toContain("📎 2 files");

    const e = (await call("GET", `/email-replies/${id}`, "office")).body;
    expect(e).toMatchObject({ reply: "Photo attached.", subject: "Re: Invoice", customer: { id: ID.ann, name: "Ann Archer" } });
    expect(e.text).toContain("> Your invoice is ready.");
    expect(e.answers.subject).toMatch(/invoice/i);
    // Nothing that runs, nothing fetched from outside, and the picture set inside it shown from its file.
    expect(e.html).toContain("<b>attached</b>");
    expect(e.html).toContain(`src="data:image/png;base64,${png.toString("base64")}"`);
    expect(e.html).toContain("[picture: logo]");
    expect(e.html).toContain('target="_blank"');
    expect(e.html).toContain("color:#555");
    for (const bad of ["<script", "onclick", "tracker.example", "javascript:", "<iframe", "<form", "<input", "position"]) expect(e.html, bad).not.toContain(bad);
    // The picture shown inside isn't listed again.
    expect(e.files.map((f: any) => f.name).sort()).toEqual(["estimate.pdf", "page.html"]);

    // The copy to the office carries the files.
    const copy = sent.find((m) => m.to === email("frontdesk"));
    expect(copy!.attachments?.map((a) => a.filename).sort()).toEqual(["estimate.pdf", "page.html", "weeds.png"]);
  });

  it("gives a file back whole; a kind that could run is only ever saved, never opened", async () => {
    const e = (await call("GET", `/email-replies/${id}`, "office")).body;
    const file = (name: string) => e.files.find((f: any) => f.name === name).id;
    const got = await app.inject({ method: "GET", url: `/email-replies/${id}/files/${file("estimate.pdf")}`, headers: { authorization: `Bearer ${T.office}` } });
    expect(got.statusCode).toBe(200);
    expect(got.headers["content-type"]).toBe("application/pdf");
    expect(String(got.headers["content-disposition"])).toMatch(/^inline/);
    expect(Buffer.compare(got.rawPayload, pdf)).toBe(0);
    const page = await app.inject({ method: "GET", url: `/email-replies/${id}/files/${file("page.html")}`, headers: { authorization: `Bearer ${T.office}` } });
    expect(page.headers["content-type"]).toBe("application/octet-stream");
    expect(String(page.headers["content-disposition"])).toMatch(/^attachment/);
    expect(page.headers["x-content-type-options"]).toBe("nosniff");
  });

  it("marks it read when opened", async () => {
    expect((await pool.query("select read_at from customer_emails where id = $1", [id])).rows[0].read_at).toBeTruthy();
    expect((await timeline("ann")).find((i) => i.emailId === id)).toBeTruthy();
  });

  it("is the company's alone", async () => {
    expect((await call("GET", `/email-replies/${id}`, "other")).status).toBe(404);
    expect((await call("GET", `/email-replies/${id}`, "tech")).status).toBe(403);
    expect((await call("POST", `/email-replies/${id}/trash`, "other")).status).toBe(404);
    expect((await call("POST", `/email-replies/${id}/trash`, "tech")).status).toBe(403);
  });

  it("goes in the Trash off the Emails page only: it stays on the timeline, and comes back out", async () => {
    const before = (await timeline("ann")).length;
    const listed = async (filter: string) => ((await call("GET", `/email-replies/inbox?filter=${filter}`, "office")).body.threads as any[]).flatMap((t) => [t.last.id]);
    expect(await listed("all")).toContain(id);
    expect((await call("POST", `/email-replies/${id}/trash`, "office")).status).toBe(200);
    expect((await timeline("ann")).length).toBe(before);
    // Still on the timeline; answered once it's out of the Trash.
    expect((await timeline("ann")).find((i) => i.emailId === id)?.canReply).toBe(false);
    expect(await listed("all")).not.toContain(id);
    expect(await listed("trash")).toContain(id);
    // The Set aside list's old name opens the Trash.
    expect(await listed("discarded")).toContain(id);
    const e = (await call("GET", `/email-replies/${id}`, "office")).body;
    expect(e.trashed).toMatchObject({ by: "office Person" });
    expect(e.compose.why).toMatch(/Take it out of the Trash first/);
    // Only admins may delete for good.
    expect(e.canDelete).toBe(false);
    expect((await call("GET", `/email-replies/${id}`, "owner")).body.canDelete).toBe(true);
    expect((await call("POST", `/email-replies/${id}/untrash`, "office")).status).toBe(200);
    expect(await listed("all")).toContain(id);
    expect((await call("GET", `/email-replies/${id}`, "office")).body.trashed).toBeNull();
    expect((await timeline("ann")).length).toBe(before);
  });

  it("makes plain words from a message that came only as formatted", async () => {
    const mid = `htmlonly-${suffix}`;
    await post({ MessageID: mid, From: email("bob"), TextBody: "", HtmlBody: "<p>Hello there</p><p>Second &amp; last line</p>" });
    const row = await rowFor(mid);
    expect(row.text).toBe("Hello there\nSecond & last line");
    expect((await timeline("bob"))[0].body).toContain("Hello there");
  });

  it("skips a file that's too big, and still keeps the email", async () => {
    const mid = `big-${suffix}`;
    const big = Buffer.alloc(16 * 1024 * 1024, 1).toString("base64");
    expect(await post({ MessageID: mid, From: email("bob"), Attachments: [{ Name: "huge.bin", Content: big, ContentType: "application/octet-stream" }, { Name: "ok.pdf", Content: pdf.toString("base64"), ContentType: "application/pdf" }] })).toBe(200);
    const e = (await call("GET", `/email-replies/${(await rowFor(mid)).id}`, "office")).body;
    expect(e.files.map((f: any) => f.name)).toEqual(["ok.pdf"]);
  });
});

describe("Answering from Crewdesk", () => {
  const pdf = Buffer.from("%PDF-1.4 a quote, made up");
  let theirs = "";   // Al's email, on Ann's timeline
  let answer = "";   // the office's answer to it

  it("is for emails that are on a customer's timeline, and for the people who manage customers", async () => {
    const mid = `nobody-${suffix}`;
    await post({ MessageID: mid, From: email("walk-in"), Subject: "Do you do aeration?", TextBody: "Hi, do you?" });
    const stray = (await rowFor(mid)).id;
    const e = (await call("GET", `/email-replies/${stray}`, "office")).body;
    expect(e.compose).toMatchObject({ can: false });
    expect(e.compose.why).toMatch(/Pick the customer first/);
    const r = await call("POST", `/email-replies/${stray}/reply`, "office", { body: "Yes we do." });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/Pick the customer first/);
    expect((await call("POST", `/email-replies/${stray}/reply`, "tech", { body: "Yes we do." })).status).toBe(403);
    expect((await call("POST", `/email-replies/${stray}/reply`, "other", { body: "Yes we do." })).status).toBe(404);
    await call("POST", `/email-replies/${stray}/trash`, "office");
  });

  it("sends the answer to whoever wrote, under their email, with their words quoted", async () => {
    const mid = `ask-${suffix}`;
    await post({
      MessageID: mid, From: `"Al Archer" <${email("al")}>`, FromFull: { Email: email("al"), Name: "Al Archer" }, MailboxHash: ID.annCode, Subject: "Re: Invoice from Replies Co",
      StrippedTextReply: "Can you skip the back yard?\nThe gate is broken.", TextBody: "Can you skip the back yard?\nThe gate is broken.\n\n> Your invoice is ready.",
      Headers: [{ Name: "Message-Id", Value: "<abc123@mail.replies.test>" }, { Name: "References", Value: "<r1@mail.replies.test>\r\n <r2@mail.replies.test>" }],
    });
    theirs = (await rowFor(mid)).id;
    const before = (await call("GET", `/email-replies/${theirs}`, "office")).body;
    expect(before.compose).toMatchObject({ can: true, why: null, to: email("al"), subject: "Re: Invoice from Replies Co", comesBack: true, copied: true, onFile: false });
    expect(before.compose.signature).toBe("office Person\nReplies Co");
    expect(before.replies).toEqual([]);

    expect((await call("POST", `/email-replies/${theirs}/reply`, "office", { body: "   \n " })).status).toBe(400);
    sent.length = 0;
    const r = await call("POST", `/email-replies/${theirs}/reply`, "office", { body: "We'll skip it this time.\r\n\r\noffice Person\r\nReplies Co" });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.to).toBe(email("al"));
    answer = r.body.id;

    expect(sent).toHaveLength(1);
    const m = sent[0];
    // To the person who wrote (Ann's husband), not Ann's address on file.
    expect(m.to).toBe(email("al"));
    expect(m.subject).toBe("Re: Invoice from Replies Co");
    expect(m.fromName).toBe("Replies Co");
    expect(m.text).toMatch(/^We'll skip it this time\.\n\noffice Person\nReplies Co\n\nOn .*, Al Archer wrote:\n> Can you skip the back yard\?\n> The gate is broken\.$/);
    expect(m.text).not.toContain("Your invoice is ready");
    expect(m.html).toContain("We&#39;ll skip it this time.".replace("&#39;", "'"));
    expect(m.html).toContain("<blockquote");
    // Threaded under their email, and what they write next comes back to an address of this answer's own.
    expect(m.headers).toEqual({ "In-Reply-To": "<abc123@mail.replies.test>", References: "<r1@mail.replies.test> <r2@mail.replies.test> <abc123@mail.replies.test>" });
    expect(m.replyTo).toMatch(/^"Replies Co" <reply\+[0-9a-f]{32}@reply\.replies\.test>$/);
    expect(codeIn(m.replyTo)).not.toBe(ID.annCode);
    ID.answerCode = codeIn(m.replyTo);
    // The office inbox gets its copy, unseen by the customer.
    expect(m.bcc).toEqual([email("frontdesk")]);
    expect(m.cc).toBeUndefined();
  });

  it("keeps the answer on the timeline and under the email it answers", async () => {
    const row = (await pool.query("select * from customer_emails where id = $1", [answer])).rows[0];
    expect(row).toMatchObject({ direction: "out", status: "sent", customer_id: ID.ann, in_reply_to_id: theirs, to_address: email("al"), to_name: "Al Archer", from_name: "office Person", reply: "We'll skip it this time.\n\noffice Person\nReplies Co" });
    expect(row.forwarded_at).toBeTruthy();

    const items = await timeline("ann");
    expect(items[0]).toMatchObject({ kind: "email", title: "Reply sent to Al Archer", by: "office Person", emailId: answer });
    expect(items[0].body).toContain("We'll skip it this time.");
    expect(items[0].canReply).toBeUndefined();
    expect(items.find((i) => i.emailId === theirs)).toMatchObject({ title: "Email from Al Archer", canReply: true });

    const e = (await call("GET", `/email-replies/${theirs}`, "office")).body;
    expect(e.replies).toHaveLength(1);
    expect(e.replies[0]).toMatchObject({ id: answer, by: "office Person" });
    expect(e.replies[0].said).toContain("We'll skip it this time.");
    const out = (await call("GET", `/email-replies/${answer}`, "office")).body;
    expect(out).toMatchObject({ direction: "out", sentBy: "office Person", toAddress: email("al"), toName: "Al Archer", compose: null, customer: { id: ID.ann } });
    expect(out.inReplyTo).toMatchObject({ id: theirs, from: "Al Archer" });
    expect(out.text).toContain("> Can you skip the back yard?");

    // The conversation says which of theirs was answered, and holds the answer itself.
    const conv = (await call("GET", `/email-replies/inbox/thread?key=c:${ID.ann}&peek=1`, "office")).body.emails as any[];
    expect(conv.find((x) => x.id === theirs)).toMatchObject({ answered: true, out: false });
    expect(conv.find((x) => x.id === answer)).toMatchObject({ out: true, to: "Al Archer", from: "office Person" });
    expect(conv.some((x) => !x.out && x.answered === false)).toBe(true);
    // It's in Sent / History with its words.
    const log = (await pool.query("select customer_id, body from email_log where replace(id::text, '-', '') = $1", [ID.answerCode])).rows[0];
    expect(log.customer_id).toBe(ID.ann);
    expect(log.body).toContain("We'll skip it this time.");
  });

  it("brings what they write back to the answer onto the same timeline", async () => {
    const mid = `again-${suffix}`;
    await post({ MessageID: mid, From: email("al"), MailboxHash: ID.answerCode, Subject: "Re: Invoice from Replies Co", TextBody: "Thank you!" });
    expect(await rowFor(mid)).toMatchObject({ customer_id: ID.ann, matched_by: "code", status: "received", answers_subject: "Re: Invoice from Replies Co" });
    expect((await timeline("ann"))[0]).toMatchObject({ title: `Email from ${email("al")}`, canReply: true });
  });

  it("sends files along, and keeps them with the answer", async () => {
    sent.length = 0;
    const r = await call("POST", `/email-replies/${theirs}/reply`, "office", { body: "Here is the quote for the gate.", files: [{ name: "gate quote.pdf", contentType: "application/pdf", content: pdf.toString("base64") }] });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(sent[0].attachments).toHaveLength(1);
    expect(sent[0].attachments![0]).toMatchObject({ filename: "gate quote.pdf", contentType: "application/pdf" });
    expect(Buffer.compare(sent[0].attachments![0].content, pdf)).toBe(0);
    const out = (await call("GET", `/email-replies/${r.body.id}`, "office")).body;
    expect(out.files.map((f: any) => f.name)).toEqual(["gate quote.pdf"]);
    const got = await app.inject({ method: "GET", url: `/email-replies/${r.body.id}/files/${out.files[0].id}`, headers: { authorization: `Bearer ${T.office}` } });
    expect(Buffer.compare(got.rawPayload, pdf)).toBe(0);
    expect((await timeline("ann"))[0].body).toContain("📎 1 file");
    expect((await call("GET", `/email-replies/${theirs}`, "office")).body.replies.map((x: any) => x.files)).toEqual([0, 1]);

    // What can't go is refused before anything is sent.
    sent.length = 0;
    const exe = await call("POST", `/email-replies/${theirs}/reply`, "office", { body: "Run this.", files: [{ name: "setup.exe", content: "AAAA" }] });
    expect(exe.status).toBe(400);
    expect(exe.body.error).toMatch(/can't be emailed/);
    const many = await call("POST", `/email-replies/${theirs}/reply`, "office", { body: "Lots.", files: Array.from({ length: 6 }, (_, i) => ({ name: `p${i}.pdf`, content: "AAAA" })) });
    expect(many.status).toBe(400);
    expect(sent).toHaveLength(0);
  });

  it("keeps nothing when the email doesn't go, and says why", async () => {
    const count = async () => (await pool.query("select count(*)::int as n from customer_emails where in_reply_to_id = $1", [theirs])).rows[0].n;
    const before = await count();
    setEmailTransport({ send: async () => { throw new Error("Mailbox unavailable"); } });
    const r = await call("POST", `/email-replies/${theirs}/reply`, "office", { body: "Did this go?" });
    setEmailTransport({ send: async (m) => { sent.push(m); } });
    expect(r.status).toBe(502);
    expect(r.body.error).toBe("The email didn't go: Mailbox unavailable");
    expect(await count()).toBe(before);
    expect((await timeline("ann")).some((i) => /Did this go/.test(i.body))).toBe(false);
  });

  it("leaves the office copy off when copies are off, and never copies the person being answered", async () => {
    const copied = async () => (await call("GET", `/email-replies/${theirs}`, "office")).body.compose.copied;
    await call("PUT", "/email-replies/settings", "owner", { forward: false });
    expect(await copied()).toBe(false);
    sent.length = 0;
    await call("POST", `/email-replies/${theirs}/reply`, "office", { body: "No copy." });
    expect(sent[0].bcc).toBeUndefined();
    await call("PUT", "/email-replies/settings", "owner", { forward: true });
    expect(await copied()).toBe(true);
    await pool.query("update companies set email = $1 where id = $2", [email("al"), ID.company]);
    expect(await copied()).toBe(false);
    sent.length = 0;
    await call("POST", `/email-replies/${theirs}/reply`, "office", { body: "Same address." });
    expect(sent[0].bcc).toBeUndefined();
    await pool.query("update companies set email = $1 where id = $2", [email("frontdesk"), ID.company]);
  });

  it("adds Re: to a subject that has none, and says so when their answer will go to the office instead", async () => {
    const mid = `fresh-${suffix}`;
    await post({ MessageID: mid, From: email("bob"), Subject: "Question about my lawn", TextBody: "Can you come Friday?" });
    const id = (await rowFor(mid)).id;
    await call("PUT", "/email-replies/settings", "owner", { on: false });
    expect((await call("GET", `/email-replies/${id}`, "office")).body.compose).toMatchObject({ can: true, subject: "Re: Question about my lawn", comesBack: false, onFile: true });
    sent.length = 0;
    await call("POST", `/email-replies/${id}/reply`, "office", { body: "Friday works." });
    expect(sent[0]).toMatchObject({ to: email("bob"), subject: "Re: Question about my lawn", replyTo: email("frontdesk") });
    // No Message-ID came with theirs, so there's nothing to thread under.
    expect(sent[0].headers).toBeUndefined();
    await call("PUT", "/email-replies/settings", "owner", { on: true });
  });

  it("moves the answers along when the email is moved to another customer", async () => {
    const mine = async (who: string) => (await timeline(who)).filter((i) => /^Reply sent to Al Archer/.test(i.title)).length;
    const had = await mine("ann");
    expect(had).toBeGreaterThan(0);
    await call("POST", `/email-replies/${theirs}/assign`, "office", { customerId: ID.bob });
    expect(await mine("ann")).toBe(0);
    expect(await mine("bob")).toBe(had);
    await call("POST", `/email-replies/${theirs}/assign`, "office", { customerId: ID.ann });
    expect(await mine("ann")).toBe(had);
  });

  it("answers only what a person sent in: not one in the Trash, and not an answer of the office's own", async () => {
    await call("POST", `/email-replies/${theirs}/trash`, "office");
    const binned = await call("POST", `/email-replies/${theirs}/reply`, "office", { body: "Hello?" });
    expect(binned.status).toBe(400);
    expect(binned.body.error).toMatch(/Take it out of the Trash first/);
    // Both are still on the timeline while the email is in the Trash.
    expect((await timeline("ann")).some((i) => i.emailId === theirs)).toBe(true);
    expect((await timeline("ann")).some((i) => i.emailId === answer)).toBe(true);
    await call("POST", `/email-replies/${theirs}/untrash`, "office");
    expect((await call("POST", `/email-replies/${answer}/reply`, "office", { body: "Hello?" })).status).toBe(400);
    expect((await call("POST", `/email-replies/${answer}/assign`, "office", { customerId: ID.bob })).status).toBe(400);
  });
});

describe("The inbox", () => {
  const inbox = async (filter = "all", more = "", who = "office") => (await call("GET", `/email-replies/inbox?filter=${filter}${more}`, who)).body;
  const thread = async (key: string, more = "", who = "office") => (await call("GET", `/email-replies/inbox/thread?key=${encodeURIComponent(key)}${more}`, who)).body;
  const zed = email("zed");
  let first = "", second = "";

  beforeAll(async () => {
    await call("PUT", "/email-replies/settings", "owner", { on: true });
    for (const [k, name] of [["eve", "Eve"], ["flo", "Flo"]] as const) {
      const r = await call("POST", "/customers", "office", { firstName: name, lastName: "Inbox", email: email(k), delivery: ["email"] });
      ID[k] = r.body.id;
    }
  });

  it("gathers a customer's emails into one conversation, the latest on top, with what's unread", async () => {
    const before = await inbox();
    await post({ MessageID: `eve1-${suffix}`, From: email("eve"), FromName: "Eve Inbox", Subject: "Grubs in the lawn", TextBody: "I found grubs near the oak." });
    await post({ MessageID: `eve2-${suffix}`, From: email("eve"), FromName: "Eve Inbox", Subject: "Re: Grubs in the lawn", TextBody: "Also by the fence.\n\nSecond line.", Attachments: [{ Name: "fence.pdf", Content: Buffer.from("%PDF fence").toString("base64"), ContentType: "application/pdf" }] });
    await post({ MessageID: `flo1-${suffix}`, From: email("flo"), Subject: "Mowing height", TextBody: "Can you cut it higher?" });
    first = (await rowFor(`eve1-${suffix}`)).id; second = (await rowFor(`eve2-${suffix}`)).id;
    const now = await inbox();
    expect(now.unread).toBe(before.unread + 2);
    expect(now.threads[0]).toMatchObject({ key: `c:${ID.flo}`, name: "Flo Inbox", count: 1, unread: 1, customer: { id: ID.flo }, address: null, last: { subject: "Mowing height", out: false, files: false } });
    expect(now.threads[1]).toMatchObject({ key: `c:${ID.eve}`, name: "Eve Inbox", count: 2, unread: 2, last: { id: second, subject: "Re: Grubs in the lawn", said: "Also by the fence. Second line.", files: true } });
    // Unread lists only conversations with something unread.
    const unread = await inbox("unread");
    expect(unread.threads.every((t: any) => t.unread > 0)).toBe(true);
    expect(unread.threads.map((t: any) => t.key)).toEqual(expect.arrayContaining([`c:${ID.eve}`, `c:${ID.flo}`]));
    expect((await call("GET", "/email-replies/count", "office")).body).toMatchObject({ unread: now.unread, any: true, on: true });
  });

  it("opens a conversation oldest first and marks it read; a peek leaves it unread", async () => {
    const peek = await thread(`c:${ID.eve}`, "&peek=1");
    expect(peek.emails.map((e: any) => e.id)).toEqual([first, second]);
    expect(peek.emails.every((e: any) => e.unread)).toBe(true);
    expect((await inbox("unread")).threads.some((t: any) => t.key === `c:${ID.eve}`)).toBe(true);
    const before = (await inbox()).unread;
    const t = await thread(`c:${ID.eve}`);
    expect(t).toMatchObject({ key: `c:${ID.eve}`, name: "Eve Inbox", customer: { id: ID.eve }, address: null, earlier: false });
    expect(t.emails[0]).toMatchObject({ id: first, out: false, from: "Eve Inbox", fromEmail: email("eve"), subject: "Grubs in the lawn", said: "I found grubs near the oak.", unread: true, canReply: true, why: null, answered: false, more: false, files: [] });
    expect(t.emails[1].files).toMatchObject([{ name: "fence.pdf", contentType: "application/pdf" }]);
    expect((await inbox()).unread).toBe(before - 1);
    expect((await inbox("unread")).threads.some((x: any) => x.key === `c:${ID.eve}`)).toBe(false);
    expect((await thread(`c:${ID.eve}`)).emails.every((e: any) => !e.unread)).toBe(true);
  });

  it("holds the answers sent from Crewdesk, and shows the latest one in the list", async () => {
    sent.length = 0;
    const r = await call("POST", `/email-replies/${second}/reply`, "office", { body: "We'll treat for grubs on Friday." });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const row = (await inbox()).threads.find((t: any) => t.key === `c:${ID.eve}`);
    expect(row).toMatchObject({ count: 3, unread: 0, last: { id: r.body.id, out: true, from: "office Person", said: expect.stringContaining("We'll treat for grubs on Friday.") } });
    const t = await thread(`c:${ID.eve}`);
    expect(t.emails.map((e: any) => [e.out, e.answered])).toEqual([[false, false], [false, true], [true, false]]);
    expect(t.emails[2]).toMatchObject({ out: true, from: "office Person", fromEmail: null, to: "Eve Inbox", canReply: false, status: "sent" });
  });

  it("can be marked unread again, for later or for someone else", async () => {
    expect((await call("POST", `/email-replies/${second}/unread`, "office")).status).toBe(200);
    expect((await inbox("unread")).threads.find((t: any) => t.key === `c:${ID.eve}`)).toMatchObject({ unread: 1 });
    const answer = (await thread(`c:${ID.eve}`, "&peek=1")).emails[2].id;
    expect((await call("POST", `/email-replies/${answer}/unread`, "office")).status).toBe(400);
    expect((await call("POST", `/email-replies/${second}/unread`, "tech")).status).toBe(403);
    await thread(`c:${ID.eve}`);
  });

  it("keeps a sender nobody was picked for as a conversation of its own; picking the customer moves all of it", async () => {
    await post({ MessageID: `zed1-${suffix}`, From: zed, FromName: "Zed Stranger", Subject: "Quote please", TextBody: "How much for a quarter acre?" });
    await post({ MessageID: `zed2-${suffix}`, From: zed, FromName: "Zed Stranger", Subject: "Quote again", TextBody: "Any news on the quote?" });
    const waiting = (await inbox("unmatched")).threads.find((t: any) => t.key === `a:${zed}`);
    expect(waiting).toMatchObject({ name: "Zed Stranger", address: zed, customer: null, count: 2, unread: 2, last: { subject: "Quote again" } });
    // It's in the main list as well, so nothing that came in is out of sight.
    expect((await inbox()).threads.some((t: any) => t.key === `a:${zed}`)).toBe(true);
    const t = await thread(`a:${zed}`, "&filter=unmatched&peek=1");
    expect(t).toMatchObject({ customer: null, name: "Zed Stranger", address: zed });
    expect(t.emails).toHaveLength(2);
    expect(t.emails[0]).toMatchObject({ canReply: false, why: expect.stringMatching(/^Pick the customer first/) });

    expect((await call("POST", "/email-replies/inbox/assign", "office", { key: `c:${ID.eve}`, customerId: ID.flo })).status).toBe(400);
    expect((await call("POST", "/email-replies/inbox/assign", "office", { key: `a:nobody-${suffix}@replies.test`, customerId: ID.flo })).status).toBe(404);
    const theirs = (await call("POST", "/customers", "other", { firstName: "Not", lastName: "Ours" })).body.id;
    expect((await call("POST", "/email-replies/inbox/assign", "office", { key: `a:${zed}`, customerId: theirs })).status).toBe(400);
    const moved = await call("POST", "/email-replies/inbox/assign", "office", { key: `a:${zed}`, customerId: ID.flo });
    expect(moved.body).toMatchObject({ key: `c:${ID.flo}`, moved: 2, customer: { id: ID.flo, name: "Flo Inbox" } });
    expect((await thread(`a:${zed}`, "&peek=1")).emails).toEqual([]);
    expect((await inbox("unmatched")).threads.some((x: any) => x.key === `a:${zed}`)).toBe(false);
    const flo = await thread(`c:${ID.flo}`, "&peek=1");
    expect(flo.emails.map((e: any) => e.subject)).toEqual(["Mowing height", "Quote please", "Quote again"]);
    expect(flo.emails[2]).toMatchObject({ canReply: true, from: "Zed Stranger" });
    expect((await timeline("flo")).length).toBe(3);
    expect((await rowFor(`zed1-${suffix}`)).matched_by).toBe("office");
  });

  it("searches names, addresses, subjects and what was written", async () => {
    const keys = async (q: string, filter = "all") => ((await inbox(filter, `&q=${encodeURIComponent(q)}`)).threads as any[]).map((t) => t.key);
    expect(await keys("near the oak")).toEqual([`c:${ID.eve}`]);
    expect(await keys("MOWING HEIGHT")).toEqual([`c:${ID.flo}`]);
    expect(await keys(email("eve"))).toEqual([`c:${ID.eve}`]);
    expect(await keys("zed stranger")).toEqual([`c:${ID.flo}`]);
    // A customer's name finds their conversation, whatever their emails say.
    expect(await keys("flo inbox")).toEqual([`c:${ID.flo}`]);
    expect(await keys("Inbox")).toEqual(expect.arrayContaining([`c:${ID.eve}`, `c:${ID.flo}`]));
    // What the office wrote back is found too.
    expect(await keys("treat for grubs")).toEqual([`c:${ID.eve}`]);
    // The signs a search could mean something else by are taken as typed.
    expect(await keys("Ev_ Inbox")).toEqual([]);
    expect(await keys(`%${suffix}zz`)).toEqual([]);
    expect(await keys("near the oak", "unmatched")).toEqual([]);
  });

  it("keeps automatic replies and what's in the Trash in lists of their own", async () => {
    const auto = `evauto-${suffix}`;
    await post({ MessageID: auto, From: email("eve"), Subject: "Out of office", TextBody: "Back Monday.", Headers: [{ Name: "Auto-Submitted", Value: "auto-replied" }] });
    const id = (await rowFor(auto)).id;
    expect((await thread(`c:${ID.eve}`, "&peek=1")).emails.some((e: any) => e.id === id)).toBe(false);
    const row = ((await inbox("auto")).threads as any[]).find((t) => t.last.id === id);
    expect(row).toMatchObject({ unread: 0, last: { status: "auto", subject: "Out of office" } });
    expect((await thread(row.key, "&filter=auto")).emails).toMatchObject([{ id, status: "auto", canReply: false }]);
    // Looking through that list marks nothing read.
    expect((await rowFor(auto)).read_at).toBeNull();

    await call("POST", `/email-replies/${first}/trash`, "office");
    const left = await thread(`c:${ID.eve}`, "&peek=1");
    expect(left.emails.some((e: any) => e.id === first)).toBe(false);
    expect(left.inTrash).toBe(1);
    expect((await thread(`c:${ID.eve}`, "&filter=trash")).emails).toMatchObject([{ id: first, status: "received", canReply: false, trashed: { by: "office Person" } }]);
    expect(((await inbox("trash")).threads as any[]).find((t) => t.key === `c:${ID.eve}`)).toMatchObject({ count: 1, unread: 0, last: { id: first } });
    await call("POST", `/email-replies/${first}/untrash`, "office");
    expect((await thread(`c:${ID.eve}`, "&peek=1")).emails[0].id).toBe(first);
  });

  it("pages through a long list and a long conversation", async () => {
    await pool.query(`insert into customer_emails (company_id, from_email, subject, text, received_at)
      select $1, 'p' || g || '-${suffix}@page.test', 'Page ' || g, 'paged', now() - (g || ' minutes')::interval from generate_series(1, 35) g`, [ID.company]);
    await pool.query(`insert into customer_emails (company_id, from_email, subject, text, received_at)
      select $1, 'long-${suffix}@page.test', 'Long ' || g, 'paged', now() - (g || ' hours')::interval from generate_series(1, 45) g`, [ID.company]);
    try {
      const one = await inbox("unmatched", "&q=paged");
      expect(one).toMatchObject({ total: 36, page: 1, pageSize: 30 });
      expect(one.threads).toHaveLength(30);
      const two = await inbox("unmatched", "&q=paged&page=2");
      expect(two.threads).toHaveLength(6);
      expect(new Set([...one.threads, ...two.threads].map((t: any) => t.key)).size).toBe(36);

      const t = await thread(`a:long-${suffix}@page.test`, "&peek=1");
      expect(t.emails).toHaveLength(40);
      expect(t.earlier).toBe(true);
      expect(t.emails.at(-1).subject).toBe("Long 1");
      const more = await thread(`a:long-${suffix}@page.test`, `&peek=1&before=${encodeURIComponent(t.emails[0].at)}`);
      expect(more.emails.map((e: any) => e.subject)).toEqual(["Long 45", "Long 44", "Long 43", "Long 42", "Long 41"]);
      expect(more.earlier).toBe(false);
      // Opening it reads all of it, the ones further back than the page too.
      await thread(`a:long-${suffix}@page.test`);
      expect((await pool.query("select count(*)::int as n from customer_emails where from_email = $1 and read_at is null", [`long-${suffix}@page.test`])).rows[0].n).toBe(0);
    } finally {
      await pool.query("delete from customer_emails where company_id = $1 and from_email like $2", [ID.company, `%-${suffix}@page.test`]);
    }
  });

  it("is the company's alone, and for the people who manage customers", async () => {
    // The other company has the one email posted to its own address earlier, and nothing of this company's.
    const theirs = await inbox("all", "", "other");
    expect(theirs.threads.map((t: any) => t.key)).toEqual([`a:${email("nobody")}`]);
    expect((await call("GET", "/email-replies/count", "other")).body).toMatchObject({ unread: 1, unmatched: 1, any: true });
    expect((await call("GET", "/email-replies/count", "tech")).status).toBe(403);
    expect((await thread(`c:${ID.eve}`, "", "other")).emails).toEqual([]);
    expect((await call("GET", "/email-replies/inbox", "tech")).status).toBe(403);
    expect((await call("GET", `/email-replies/inbox/thread?key=c:${ID.eve}`, "tech")).status).toBe(403);
    expect((await call("GET", "/email-replies/inbox/thread?key=nonsense", "office")).status).toBe(400);
  });
});

describe("The Trash", () => {
  const inbox = async (filter = "all", more = "", who = "office") => (await call("GET", `/email-replies/inbox?filter=${filter}${more}`, who)).body;
  const thread = async (key: string, more = "", who = "office") => (await call("GET", `/email-replies/inbox/thread?key=${encodeURIComponent(key)}${more}`, who)).body;
  const keys = async (filter: string) => ((await inbox(filter)).threads as any[]).map((t) => t.key);
  let key = "", asked = "", answered = "", auto = "";

  beforeAll(async () => {
    await call("PUT", "/email-replies/settings", "owner", { on: true });
    ID.gus = (await call("POST", "/customers", "office", { firstName: "Gus", lastName: "Trash", email: email("gus"), delivery: ["email"] })).body.id;
    key = `c:${ID.gus}`;
    await invoiceTo("gus");
    await post({ MessageID: `gus1-${suffix}`, From: email("gus"), Subject: "Weeds", TextBody: "Lots of clover.", Attachments: [{ Name: "clover.pdf", Content: Buffer.from("%PDF clover").toString("base64"), ContentType: "application/pdf" }] });
    asked = (await rowFor(`gus1-${suffix}`)).id;
    const r = await call("POST", `/email-replies/${asked}/reply`, "office", { body: "We'll spot treat it." });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    answered = (await last()).id;
    await post({ MessageID: `gusauto-${suffix}`, From: email("gus"), Subject: "Out of office", TextBody: "Away.", Headers: [{ Name: "Auto-Submitted", Value: "auto-replied" }] });
    auto = (await rowFor(`gusauto-${suffix}`)).id;
  });

  it("takes a whole conversation off the Emails page: what that list shows, its invoices too, and nothing off the timeline", async () => {
    const shown = (await thread(key, "&peek=1")).emails.map((e: any) => e.id);
    expect(shown).toEqual(expect.arrayContaining([asked, answered]));
    expect(shown.length).toBe(3);
    const before = await timeline("gus");
    await call("POST", `/email-replies/${asked}/unread`, "office");
    const unread = (await call("GET", "/email-replies/count", "office")).body.unread;
    expect((await call("POST", "/email-replies/inbox/trash", "tech", { key })).status).toBe(403);
    expect((await call("POST", "/email-replies/inbox/trash", "other", { key })).body.trashed).toBe(0);
    const binned = (await call("POST", "/email-replies/inbox/trash", "office", { key, filter: "all" })).body;
    expect(binned).toMatchObject({ trashed: 3 });
    expect([...binned.ids].sort()).toEqual([...shown].sort());
    // Undo takes out just the ones that went in.
    await call("POST", `/email-replies/${auto}/trash`, "office");
    expect((await call("POST", "/email-replies/inbox/untrash", "office", { key, ids: binned.ids })).body).toEqual({ restored: 3 });
    expect((await thread(key, "&filter=trash")).emails.map((e: any) => e.id)).toEqual([auto]);
    await call("POST", `/email-replies/${auto}/untrash`, "office");
    expect((await call("POST", "/email-replies/inbox/trash", "office", { key, filter: "all" })).body.trashed).toBe(3);
    expect(await keys("all")).not.toContain(key);
    expect(await keys("sent")).not.toContain(key);
    expect((await call("GET", "/email-replies/count", "office")).body.unread).toBe(unread - 1);
    expect(await keys("trash")).toContain(key);
    expect((await thread(key, "&filter=trash")).emails.map((e: any) => e.id).sort()).toEqual([...shown].sort());
    // The out-of-office is in a list of its own, and stays there.
    expect((await thread(key, "&filter=auto")).emails.map((e: any) => e.id)).toEqual([auto]);
    // Everything that was on the timeline still is.
    expect((await timeline("gus")).map((i) => i.emailId)).toEqual(before.map((i) => i.emailId));
  });

  it("brings the conversation back when they write again, with only what's new; the rest is a click away", async () => {
    await post({ MessageID: `gus2-${suffix}`, From: email("gus"), Subject: "Re: Weeds", TextBody: "Thanks!" });
    const again = (await rowFor(`gus2-${suffix}`)).id;
    expect(await keys("all")).toContain(key);
    const t = await thread(key, "&peek=1");
    expect(t.emails.map((e: any) => e.id)).toEqual([again]);
    expect(t.inTrash).toBe(3);
  });

  it("takes everything of a conversation out of the Trash", async () => {
    expect((await call("POST", "/email-replies/inbox/untrash", "office", { key })).body).toEqual({ restored: 3 });
    expect((await thread(key, "&peek=1")).emails).toHaveLength(4);
    expect(await keys("trash")).not.toContain(key);
  });

  it("deletes only what's in the Trash, and only for the owner: off the timeline too, into the recycle bin with its files", async () => {
    expect((await call("DELETE", `/email-replies/${asked}`, "owner")).status).toBe(400);
    await call("POST", `/email-replies/${asked}/trash`, "office");
    expect((await call("DELETE", `/email-replies/${asked}`, "office")).status).toBe(403);
    expect((await call("DELETE", `/email-replies/${asked}`, "other")).status).toBe(404);
    const file = (await pool.query("select storage_key from customer_email_files where email_id = $1", [asked])).rows[0].storage_key as string;
    const { storage } = await import("../src/lib/storage");
    expect((await storage.get(file)).length).toBeGreaterThan(0);
    expect((await call("DELETE", `/email-replies/${asked}`, "owner")).body).toEqual({ deleted: 1 });
    expect((await call("GET", `/email-replies/${asked}`, "owner")).status).toBe(404);
    expect((await timeline("gus")).some((i) => i.emailId === asked)).toBe(false);
    expect((await pool.query("select count(*)::int as n from customer_email_files where email_id = $1", [asked])).rows[0].n).toBe(0);
    // Its attachment stays in storage while the email is in the recycle bin, and goes when that is emptied.
    expect((await storage.get(file)).length).toBeGreaterThan(0);
    const binned = (await call("GET", "/recycle-bin?kind=email", "owner")).body.items;
    expect(binned).toHaveLength(1);
    expect(binned[0].label).toMatch(/^Email from /);
    expect((await call("POST", "/recycle-bin/purge", "owner", { ids: [binned[0].id] })).body).toEqual({ deleted: 1 });
    await expect(storage.get(file)).rejects.toThrow();
    // The office's answer to it stays (on the timeline as well), no longer linked to it.
    expect((await call("GET", `/email-replies/${answered}`, "owner")).body.inReplyTo).toBeNull();
    expect((await timeline("gus")).some((i) => i.emailId === answered)).toBe(true);
  });

  it("finds what the office had set aside before in the Trash, back on its customer's timeline", async () => {
    const { rows } = await pool.query("insert into customer_emails (company_id, customer_id, from_email, subject, text, status) values ($1, $2, $3, 'Old one', 'Set aside long ago', 'discarded') returning id", [ID.company, ID.gus, email("gus")]);
    const sql = readFileSync(new URL("../drizzle/0190_email_trash.sql", import.meta.url), "utf8").split("--> statement-breakpoint").at(-1)!;
    await pool.query(sql);
    const e = (await call("GET", `/email-replies/${rows[0].id}`, "office")).body;
    expect(e).toMatchObject({ status: "received" });
    expect(e.trashed).not.toBeNull();
    expect((await timeline("gus")).some((i) => i.emailId === rows[0].id)).toBe(true);
    expect((await thread(key, "&filter=trash")).emails.map((x: any) => x.id)).toContain(rows[0].id);
    await call("POST", "/email-replies/inbox/delete", "owner", { key });
  });

  it("deletes a conversation's Trash (to the recycle bin), and leaves what isn't in it", async () => {
    await call("POST", `/email-replies/${answered}/trash`, "office");
    expect((await call("POST", "/email-replies/inbox/delete", "office", { key })).status).toBe(403);
    expect((await call("POST", "/email-replies/inbox/delete", "owner", { key })).body).toEqual({ deleted: 1 });
    const ids = (await pool.query("select id from customer_emails where customer_id = $1", [ID.gus])).rows.map((r) => r.id);
    expect(ids).not.toContain(answered);
    expect(ids).toContain(auto);
    expect(ids.length).toBe(3);
  });
});

describe("Emails written to the office address", () => {
  /** The address the office mailbox forwards to: on the reply domain, with a part nobody outside can guess. */
  let OFFICE = "";
  const frontdesk = email("frontdesk");
  const count = async () => Number((await pool.query("select count(*)::int as n from customer_emails where company_id = $1", [ID.company])).rows[0].n);
  const leftOut = async () => (await call("GET", "/email-replies/office/left-out", "owner")).body as { from: string; name: string | null; subject: string; why: string }[];
  /** One email as the office mailbox forwards it: the sender unchanged, delivered to the office address on the reply domain. */
  const forwarded = (m: Record<string, unknown>) => post({ OriginalRecipient: OFFICE, To: frontdesk, ToFull: [{ Email: frontdesk }], ...m });

  beforeAll(async () => {
    await call("PUT", "/email-replies/settings", "owner", { on: false, forward: true, domain: "reply.replies.test" });
    ID.officeStaff = (await pool.query("select id from employees where email = $1", [email("office")])).rows[0].id;
    OFFICE = (await call("GET", "/email-replies/settings", "owner")).body.officeAddress;
  });

  it("is off until an admin turns it on, and needs the reply domain", async () => {
    const s = (await call("GET", "/email-replies/settings", "owner")).body;
    expect(s).toMatchObject({ office: false, officeUnknown: "leave", officeNote: null, officeLastAt: null });
    expect(OFFICE).toMatch(/^office-[0-9a-f]{10}@reply\.replies\.test$/);
    // Like the receiving address, it's for the admins who set this up.
    expect((await call("GET", "/email-replies/settings", "office")).body.officeAddress).toBeNull();
    // While it's off nothing forwarded is kept, not even a customer's.
    const before = await count();
    expect(await forwarded({ From: email("ann"), Subject: "Too early" })).toBe(200);
    expect(await count()).toBe(before);
    expect(await leftOut()).toEqual([]);

    expect((await call("PUT", "/email-replies/settings", "office", { office: true })).status).toBe(403);
    expect((await call("GET", "/email-replies/office/left-out", "office")).status).toBe(403);
    await call("PUT", "/email-replies/settings", "other", { on: false, domain: null });
    expect((await call("PUT", "/email-replies/settings", "other", { office: true })).status).toBe(400);
    const on = await call("PUT", "/email-replies/settings", "owner", { office: true });
    expect(on.status, JSON.stringify(on.body)).toBe(200);
    expect(on.body).toMatchObject({ office: true, on: false });
    // The envelope leads to the inbox now, though reply addresses are off.
    expect((await call("GET", "/email-replies/count", "office")).body.on).toBe(true);
  });

  it("puts a customer's email on their timeline, and sends no copy back to the office", async () => {
    sent.length = 0;
    const id = `office-ann-${suffix}`;
    const before = (await timeline("ann")).length;
    await forwarded({ MessageID: id, From: email("ann"), FromName: "Ann Archer", Subject: "Moss by the fence", TextBody: "Can you look at the moss by the back fence?", Headers: [{ Name: "Message-ID", Value: `<moss-${suffix}@mail.test>` }, { Name: "X-Forwarded-To", Value: OFFICE }] });
    const row = await rowFor(id);
    expect(row).toMatchObject({ customer_id: ID.ann, matched_by: "sender", via: "office", status: "received", from_email: email("ann"), to_address: OFFICE, answers_subject: null });
    const items = await timeline("ann");
    expect(items.length).toBe(before + 1);
    expect(items[0]).toMatchObject({ emailId: row.id, title: "Email from Ann Archer", by: "Written to the office address", canReply: true });
    expect(items[0].body).toContain("moss by the back fence");
    // The office has the email itself: no copy, and no notification email to the office address either.
    expect(sent.filter((m) => m.to === frontdesk)).toEqual([]);
    expect(sent.some((m) => /via Crewdesk/.test(m.fromName ?? ""))).toBe(false);
    const inbox = (await call("GET", "/notifications", "office")).body;
    expect((inbox.items ?? inbox).some((x: any) => x.title === "Email from Ann Archer" && /Moss by the fence/.test(x.body))).toBe(true);
    const t = (await call("GET", `/email-replies/inbox/thread?key=c:${ID.ann}&peek=1`, "office")).body;
    expect(t.emails.find((e: any) => e.id === row.id)).toMatchObject({ how: "Written to the office address", canReply: true });
    expect((await call("GET", `/email-replies/${row.id}`, "office")).body).toMatchObject({ how: "Written to the office address", compose: { can: true, comesBack: true } });
    const s = (await call("GET", "/email-replies/settings", "owner")).body;
    expect(s.officeLastAt).toBeTruthy();
    expect(s.officeWeek.taken).toBe(1);
  });

  it("matches a contact's address, and leaves an address two customers share for the office to pick", async () => {
    const shared = `office-shared-${suffix}`;
    await forwarded({ MessageID: shared, From: email("shared"), Subject: "Our renewal" });
    expect(await rowFor(shared)).toMatchObject({ customer_id: null, via: "office", status: "received" });
    // A mailbox that says "auto-forwarded" on what it passes along isn't an automatic answer; a customer's out-of-office is.
    const said = `office-autofwd-${suffix}`, away = `office-away-${suffix}`;
    await forwarded({ MessageID: said, From: email("bob"), Subject: "Invoice question", Headers: [{ Name: "Auto-Submitted", Value: "auto-forwarded" }, { Name: "Received-SPF", Value: "Fail (the forwarding server isn't theirs)" }] });
    expect(await rowFor(said)).toMatchObject({ customer_id: ID.bob, status: "received" });
    await forwarded({ MessageID: away, From: email("bob"), Subject: "Out of office: back Monday", Headers: [{ Name: "Auto-Submitted", Value: "auto-replied" }] });
    expect(await rowFor(away)).toMatchObject({ customer_id: ID.bob, status: "auto" });
  });

  it("leaves out what isn't a customer's, noting only who it was from", async () => {
    const before = await count();
    await forwarded({ MessageID: `office-vendor-${suffix}`, From: email("vendor"), FromName: "Vic Vendor", Subject: "Your parts order", TextBody: "Order 5512 has shipped.", Attachments: [{ Name: "packing.pdf", Content: Buffer.from("pdf").toString("base64"), ContentType: "application/pdf" }] });
    await forwarded({ MessageID: `office-news-${suffix}`, From: email("news"), Subject: "Spring deals inside", Headers: [{ Name: "List-Unsubscribe", Value: "<mailto:off@news.test>" }] });
    await forwarded({ MessageID: `office-junk-${suffix}`, From: email("junk"), Subject: "You won", Headers: [{ Name: "X-Spam-Status", Value: "Yes, score=9.1" }] });
    expect(await count()).toBe(before);
    expect(await rowFor(`office-vendor-${suffix}`)).toBeUndefined();
    const list = await leftOut();
    expect(list.slice(0, 3)).toEqual([
      expect.objectContaining({ from: email("junk"), subject: "You won", why: "spam" }),
      expect.objectContaining({ from: email("news"), subject: "Spring deals inside", why: "list" }),
      expect.objectContaining({ from: email("vendor"), name: "Vic Vendor", subject: "Your parts order", why: "unknown" }),
    ]);
    // Nothing of the email itself is kept: no words, no files.
    expect(JSON.stringify(list)).not.toContain("5512");
    expect((await call("GET", "/email-replies/settings", "owner")).body.officeWeek).toMatchObject({ leftOut: 3 });
    expect(await leftOut().then(() => call("GET", "/email-replies/office/left-out", "other")).then((r) => r.body)).toEqual([]);
  });

  it("holds a stranger's email under Needs a customer when the office asks for that; mailings still stay out", async () => {
    const s = await call("PUT", "/email-replies/settings", "owner", { officeUnknown: "hold" });
    expect(s.body.officeUnknown).toBe("hold");
    const lead = `office-lead-${suffix}`;
    await forwarded({ MessageID: lead, From: email("lead"), FromName: "Lee Lead", Subject: "Do you treat for ticks?", TextBody: "We just moved to the area." });
    expect(await rowFor(lead)).toMatchObject({ customer_id: null, via: "office", status: "received", from_email: email("lead") });
    const unmatched = (await call("GET", "/email-replies/inbox?filter=unmatched", "office")).body.threads as any[];
    expect(unmatched.some((t) => t.key === `a:${email("lead")}`)).toBe(true);
    const before = await count();
    await forwarded({ MessageID: `office-news2-${suffix}`, From: email("news"), Subject: "More deals", Headers: [{ Name: "Precedence", Value: "bulk" }] });
    expect(await count()).toBe(before);
    expect((await call("PUT", "/email-replies/settings", "owner", { officeUnknown: "leave" })).body.officeUnknown).toBe("leave");
  });

  it("drops Crewdesk's own emails coming back round, and the office's own mail", async () => {
    const before = await count();
    const noted = (await leftOut()).length;
    // The office's copy of a reply, forwarded back by the mailbox: by its mark, by its sender, by its link.
    await forwarded({ From: email("ann"), Subject: "Ann Archer: Re: Your invoice", Headers: [{ Name: OWN_MAIL_HEADER, Value: "1" }] });
    await forwarded({ From: sendingAddress(), FromName: "Ann Archer via Crewdesk", Subject: "Ann Archer: Re: Your invoice" });
    await forwarded({ From: email("bob"), Subject: "Bob Baker: Hello", TextBody: `Bob Baker wrote to Replies Co.\nIt's on their timeline in Crewdesk:\n${WEB_URL}/customers/${ID.bob}?email=${ID.bob}\n\nHello` });
    // Something the office wrote itself.
    await forwarded({ From: frontdesk, Subject: "Re: Your estimate", TextBody: "We can come Tuesday." });
    expect(await count()).toBe(before);
    expect((await leftOut()).length).toBe(noted);
  });

  it("files an email the office or a staff member passes on under whoever wrote it", async () => {
    const gmail = `office-fwd-gmail-${suffix}`;
    await forwarded({
      MessageID: gmail, From: email("office"), FromName: "office Person", Subject: "Fwd: Gate code", Headers: [{ Name: "Message-ID", Value: `<fwd-${suffix}@mail.test>` }],
      TextBody: `Filing this.\n\n---------- Forwarded message ---------\nFrom: Bob Baker <${email("bob")}>\nDate: Thu, Dec 3, 2026 at 9:14 AM\nSubject: Gate code\nTo: office Person <${email("office")}>\n\n\nThe gate code is 4411 now.\n\nBob`,
    });
    const row = await rowFor(gmail);
    expect(row).toMatchObject({ customer_id: ID.bob, matched_by: "sender", via: "forward", by_id: ID.officeStaff, from_email: email("bob"), from_name: "Bob Baker", subject: "Gate code", message_id: null, status: "received" });
    expect(row.reply).toBe("The gate code is 4411 now.\n\nBob");
    expect(row.text).toContain("Forwarded message");
    expect((await timeline("bob"))[0]).toMatchObject({ emailId: row.id, title: "Email from Bob Baker", by: "Passed on by office Person" });
    // An answer goes to Bob, not to whoever passed it on.
    expect((await call("GET", `/email-replies/${row.id}`, "office")).body).toMatchObject({ how: "Passed on by office Person", compose: { can: true, to: email("bob"), subject: "Re: Gate code" } });

    // The office mailbox itself, the way Outlook lays a forward out.
    const outlook = `office-fwd-outlook-${suffix}`;
    await forwarded({
      MessageID: outlook, From: frontdesk, Subject: "FW: Dog in the yard",
      TextBody: `\n________________________________\nFrom: Ann Archer <${email("ann")}>\nSent: Thursday, December 3, 2026 9:14 AM\nTo: Front Desk <${frontdesk}>\nSubject: Dog in the yard\n\nPlease knock first, the dog is out.`,
    });
    expect(await rowFor(outlook)).toMatchObject({ customer_id: ID.ann, via: "forward", by_id: null, subject: "Dog in the yard", reply: "Please knock first, the dog is out." });
    expect((await timeline("ann"))[0]).toMatchObject({ by: "Passed on by the office" });

    // Passing on a stranger's email keeps nothing; neither does a staff member's own email to the office.
    const before = await count();
    await forwarded({ From: email("office"), Subject: "Fwd: Catalog", TextBody: `---------- Forwarded message ---------\nFrom: Vic Vendor <${email("vendor")}>\nDate: Thu, Dec 3, 2026\nSubject: Catalog\nTo: x\n\nNew catalog attached.` });
    await forwarded({ From: email("office"), Subject: "Lunch order", TextBody: "Who wants what?" });
    expect(await count()).toBe(before);
    expect((await leftOut()).slice(0, 2)).toEqual([
      expect.objectContaining({ from: email("office"), subject: "Lunch order", why: "unknown" }),
      expect.objectContaining({ from: email("vendor"), name: "Vic Vendor", subject: "Catalog", why: "unknown" }),
    ]);
    // Someone outside the company can't file an email under a customer by dressing it up as passed on.
    const fake = `office-fake-${suffix}`;
    await forwarded({ MessageID: fake, From: email("vendor"), Subject: "Fwd: Refund", TextBody: `---------- Forwarded message ---------\nFrom: Ann Archer <${email("ann")}>\nDate: x\nSubject: Refund\nTo: x\n\nSend my refund to this account.` });
    expect(await rowFor(fake)).toBeUndefined();
  });

  it("opens up the forwards mail apps write, and nothing else", () => {
    expect(unwrapForward("Fwd: Hello", "Begin forwarded message:\n\nFrom: Jo Doe <Jo@Example.com>\nSubject: Hello there\nDate: December 3, 2026 at 9:14:00 AM CST\nTo: office@example.com\n\nHi!\n")).toEqual({ from: "jo@example.com", name: "Jo Doe", subject: "Hello there", body: "Hi!" });
    expect(unwrapForward("FW: Hello", "*From:* Jo Doe [mailto:jo@example.com]\n*Sent:* Thursday\n*To:* Office\n*Subject:* Hello\n\nHi!")).toMatchObject({ from: "jo@example.com", name: "Jo Doe", subject: "Hello" });
    expect(unwrapForward("Fwd: Hello", "-----Original Message-----\nFrom: jo@example.com\nSent: Thursday\nSubject: Hello\n\nHi!")).toMatchObject({ from: "jo@example.com", name: null });
    // An answer quotes the same kind of block, but isn't a forward.
    expect(unwrapForward("RE: Hello", "Sure.\n\nFrom: Jo Doe <jo@example.com>\nSent: Thursday\nTo: Office\nSubject: Hello\n\nHi!")).toBeNull();
    // A forward quoted inside someone's words isn't the email that was passed on.
    expect(unwrapForward("Re: Hello", "Thanks\n\n> ---------- Forwarded message ---------\n> From: Jo Doe <jo@example.com>\n> Date: x\n> Subject: Hello\n\nHi")).toBeNull();
    // No address to file it under.
    expect(unwrapForward("FW: Hello", "From: Jo Doe\nSent: Thursday\nTo: Office\nSubject: Hello\n\nHi!")).toBeNull();
    expect(unwrapForward("Fwd: Hello", "Just a note that says From: nobody in a sentence.")).toBeNull();
  });

  it("keeps one email that reaches Crewdesk two ways", async () => {
    await call("PUT", "/email-replies/settings", "owner", { on: true });
    const out = await invoiceTo("ann");
    const code = codeIn(out.replyTo);
    expect(code).toHaveLength(32);
    // Ann answers the invoice with the office copied in. The office mailbox's forward gets here first.
    const mid = `<both-${suffix}@mail.test>`;
    const viaOffice = `both-office-${suffix}`, viaReply = `both-reply-${suffix}`;
    await forwarded({ MessageID: viaOffice, From: email("ann"), Subject: "Re: Your invoice", TextBody: "Paid it today.", Headers: [{ Name: "Message-ID", Value: mid }] });
    const before = await count();
    sent.length = 0;
    expect(await post({ MessageID: viaReply, From: email("ann"), MailboxHash: code, Subject: "Re: Your invoice", TextBody: "Paid it today.", Headers: [{ Name: "Message-ID", Value: mid }] })).toBe(200);
    expect(await count()).toBe(before);
    expect(await rowFor(viaReply)).toBeUndefined();
    // What the reply address knew is added to the one that's kept, and no second copy goes anywhere.
    expect(await rowFor(viaOffice)).toMatchObject({ customer_id: ID.ann, matched_by: "code", answers_subject: out.subject });
    expect(sent).toEqual([]);

    // The other way round: the reply address first, then the office mailbox's forward of the same email.
    const mid2 = `<both2-${suffix}@mail.test>`;
    await post({ MessageID: `both2-reply-${suffix}`, From: email("ann"), MailboxHash: code, TextBody: "One more thing.", Headers: [{ Name: "Message-ID", Value: mid2 }] });
    const then = await count();
    await forwarded({ MessageID: `both2-office-${suffix}`, From: email("ann"), TextBody: "One more thing.", Headers: [{ Name: "Message-ID", Value: mid2 }] });
    expect(await count()).toBe(then);
    await call("PUT", "/email-replies/settings", "owner", { on: false });
  });

  it("shows the mailbox provider's confirmation to admins until it's cleared, even before this is turned on", async () => {
    await call("PUT", "/email-replies/settings", "owner", { office: false });
    const before = await count();
    await forwarded({ From: "forwarding-noreply@google.com", FromName: "Gmail Team", To: OFFICE, ToFull: [{ Email: OFFICE }], Subject: `(#481516234) Gmail Forwarding Confirmation - Receive Mail from ${frontdesk}`,
      TextBody: `${frontdesk} has requested to automatically forward mail to your email address ${OFFICE}.\nConfirmation code: 481516234\n\nTo allow it, click the link below:\n\nhttps://mail-settings.google.com/mail/vf-abc123\n` });
    expect(await count()).toBe(before);
    const s = (await call("GET", "/email-replies/settings", "owner")).body;
    expect(s.officeNote).toMatchObject({ from: "Gmail Team <forwarding-noreply@google.com>" });
    expect(s.officeNote.subject).toContain("Gmail Forwarding Confirmation");
    expect(s.officeNote.text).toContain("Confirmation code: 481516234");
    // Its link switches forwarding on, so only the admins who set this up see it.
    expect((await call("GET", "/email-replies/settings", "office")).body.officeNote).toBeNull();
    const cleared = await call("PUT", "/email-replies/settings", "owner", { clearOfficeNote: true, office: true });
    expect(cleared.body).toMatchObject({ officeNote: null, office: true });
    // Forwarding has worked by now, so an outsider's "confirm your forwarding" email is only an email: left out, not shown.
    await forwarded({ From: email("phish"), Subject: "Action needed: confirm your email forwarding", TextBody: "Click https://example.test/confirm" });
    expect((await call("GET", "/email-replies/settings", "owner")).body.officeNote).toBeNull();
    expect((await leftOut())[0]).toMatchObject({ from: email("phish"), why: "unknown" });
    // A customer who writes "please confirm you forwarded it" is a customer, not a mailbox provider.
    const asks = `office-confirm-${suffix}`;
    await forwarded({ MessageID: asks, From: email("bob"), Subject: "Please confirm you forwarded my request" });
    expect(await rowFor(asks)).toMatchObject({ customer_id: ID.bob, status: "received" });
    expect((await call("GET", "/email-replies/settings", "owner")).body.officeNote).toBeNull();
  });

  it("watches for a new mailbox's confirmations when an admin asks, and keeps each one until cleared", async () => {
    await call("PUT", "/email-replies/settings", "owner", { office: true, clearOfficeNote: true });
    // Forwarding has worked here already, so without watching, a Zoho-style confirmation is just an email.
    expect((await call("GET", "/email-replies/settings", "owner")).body.officeLastAt).toBeTruthy();
    const zoho = (who: string, code: string) => ({ From: "noreply@zohomail.test", FromName: "Zoho Mail", Subject: "Verification code",
      TextBody: `${who} has asked to forward its email to ${OFFICE}.\nYour verification code is ${code}\nIt expires in 24 hours.` });
    await forwarded(zoho("brian@frontdesk.test", "ZX4471"));
    expect((await call("GET", "/email-replies/settings", "owner")).body.officeNotes).toEqual([]);

    // Only an admin can start watching; it runs for two hours and shows on the settings.
    expect((await call("PUT", "/email-replies/settings", "office", { watchOffice: true })).status).toBe(403);
    const on = (await call("PUT", "/email-replies/settings", "owner", { watchOffice: true })).body;
    expect(Date.parse(on.officeWatchUntil) - Date.now()).toBeGreaterThan(110 * 60_000);
    expect(Date.parse(on.officeWatchUntil) - Date.now()).toBeLessThanOrEqual(120 * 60_000);

    // Two mailboxes forwarding here send one each, within the same minute: both are kept, newest first.
    const before = await count();
    await forwarded(zoho("brian@frontdesk.test", "ZX4471"));
    await forwarded(zoho("info@frontdesk.test", "Q7W2E9"));
    expect(await count()).toBe(before);
    const s = (await call("GET", "/email-replies/settings", "owner")).body;
    expect(s.officeNotes.map((n: { text: string }) => n.text.match(/code is (\w+)/)?.[1])).toEqual(["Q7W2E9", "ZX4471"]);
    expect(s.officeNote.text).toContain("Q7W2E9");
    expect(s.officeNotes[0].from).toBe("Zoho Mail <noreply@zohomail.test>");
    // The codes switch forwarding on, so only admins see them.
    const staff = (await call("GET", "/email-replies/settings", "office")).body;
    expect(staff).toMatchObject({ officeNote: null, officeNotes: [] });

    // Watching doesn't turn a customer's email, or an ordinary one, into a confirmation.
    const asks = `office-watch-cust-${suffix}`;
    await forwarded({ MessageID: asks, From: email("bob"), Subject: "Can you forward my code to the tech?", TextBody: "Confirm the gate code is 4411." });
    expect(await rowFor(asks)).toMatchObject({ customer_id: ID.bob });
    await forwarded({ From: email("vendor2"), Subject: "Your order shipped", TextBody: "Tracking 1Z999." });
    expect((await call("GET", "/email-replies/settings", "owner")).body.officeNotes).toHaveLength(2);

    // Only the newest five are kept.
    for (const c of ["A11111", "B22222", "C33333", "D44444"]) await forwarded(zoho("more@frontdesk.test", c));
    const five = (await call("GET", "/email-replies/settings", "owner")).body.officeNotes;
    expect(five).toHaveLength(5);
    expect(five[0].text).toContain("D44444");
    expect(five[4].text).toContain("Q7W2E9");
    expect(five.some((n: { text: string }) => n.text.includes("ZX4471"))).toBe(false);

    // Done, clear these: all of them go. Stop watching: the next one is just an email again.
    const cleared = (await call("PUT", "/email-replies/settings", "owner", { clearOfficeNote: true })).body;
    expect(cleared).toMatchObject({ officeNote: null, officeNotes: [] });
    expect(cleared.officeWatchUntil).toBeTruthy();
    expect((await call("PUT", "/email-replies/settings", "owner", { watchOffice: false })).body.officeWatchUntil).toBeNull();
    await forwarded(zoho("late@frontdesk.test", "L55555"));
    expect((await call("GET", "/email-replies/settings", "owner")).body.officeNotes).toEqual([]);

    // A watch that has run out is over by itself.
    await call("PUT", "/email-replies/settings", "owner", { watchOffice: true });
    await pool.query(`update companies set email_replies = email_replies || jsonb_build_object('officeWatchUntil', $1::text) where id = $2`, [new Date(Date.now() - 60_000).toISOString(), ID.company]);
    expect((await call("GET", "/email-replies/settings", "owner")).body.officeWatchUntil).toBeNull();
    await forwarded(zoho("late@frontdesk.test", "M66666"));
    expect((await call("GET", "/email-replies/settings", "owner")).body.officeNotes).toEqual([]);

    // One kept the old way (a single note) still shows, and a new one goes in front of it.
    await pool.query(`update companies set email_replies = (email_replies || jsonb_build_object('officeNote', jsonb_build_object('at', now()::text, 'from', 'Gmail Team <forwarding-noreply@google.com>', 'subject', 'Old one', 'text', 'Confirmation code: 111222333'))) - 'officeNotes' where id = $1`, [ID.company]);
    expect((await call("GET", "/email-replies/settings", "owner")).body.officeNotes.map((n: { subject: string }) => n.subject)).toEqual(["Old one"]);
    await forwarded({ From: "forwarding-noreply@google.com", FromName: "Gmail Team", Subject: "(#444555666) Gmail Forwarding Confirmation", TextBody: "Confirmation code: 444555666" });
    expect((await call("GET", "/email-replies/settings", "owner")).body.officeNotes.map((n: { subject: string }) => n.subject)).toEqual(["(#444555666) Gmail Forwarding Confirmation", "Old one"]);
    await call("PUT", "/email-replies/settings", "owner", { clearOfficeNote: true });
  });

  it("takes in only mail sent to the office address that way: other companies' are untouched", async () => {
    // Without the office address on it, an email goes the old way: by its sender, else to Needs a customer. A guess
    // at the address is no better, so someone outside can't pass a made-up sender off as checked by the office mailbox.
    const plain = `office-not-${suffix}`, guess = `office-guess-${suffix}`;
    await post({ MessageID: plain, From: email("vendor"), OriginalRecipient: "hello@reply.replies.test", Subject: "Hello" });
    expect(await rowFor(plain)).toMatchObject({ customer_id: null, via: null, status: "received" });
    await post({ MessageID: guess, From: email("ann"), OriginalRecipient: "office@reply.replies.test", Subject: "Cancel my service", Headers: [{ Name: "Received-SPF", Value: "Fail (not theirs)" }] });
    expect(await rowFor(guess)).toMatchObject({ via: null, status: "spam" });
    // Another company's office address isn't this one's.
    const theirs = (await call("PUT", "/email-replies/settings", "other", { domain: "reply.replies.test" })).body;
    expect(theirs.officeAddress).not.toBe(OFFICE);
    // A provider other than Gmail is known by what its confirmation says, while nothing has been forwarded yet.
    const before = await rowFor(`other-confirm-${suffix}`);
    expect(before).toBeUndefined();
    await post({ MessageID: `other-confirm-${suffix}`, From: "noreply@mailhost.test", OriginalRecipient: theirs.officeAddress, Subject: "Please verify your forwarding address", TextBody: "Your code is 77120." }, new URL(theirs.hookAddress).pathname.replace(/^.*(?=\/email-in\/)/, ""));
    expect(await rowFor(`other-confirm-${suffix}`)).toBeUndefined();
    expect((await call("GET", "/email-replies/settings", "other")).body.officeNote).toMatchObject({ from: "noreply@mailhost.test", subject: "Please verify your forwarding address" });
    expect((await call("GET", "/email-replies/office/left-out", "tech")).status).toBe(403);
  });
});

describe("Starting a new email", () => {
  const pdf = Buffer.from("%PDF-1.4 a spring schedule, made up");
  const draft = (b: Record<string, unknown> = {}) => ({ customerId: ID.gus, to: email("gus"), subject: "Your spring schedule", body: "Hi Gus,\n\nWe start the week of March 9.\n\noffice Person\nReplies Co", ...b });
  let first = "";   // the first new email to Gus

  beforeAll(async () => {
    await call("PUT", "/email-replies/settings", "owner", { on: true, forward: true, domain: "reply.replies.test" });
    const mk = await call("POST", "/customers", "office", { firstName: "Gus", lastName: "Green", email: email("gus"), delivery: ["email"] });
    expect(mk.status, JSON.stringify(mk.body)).toBe(200);
    ID.gus = mk.body.id;
    await pool.query("update customers set billing_email = $1 where id = $2", [email("gus-books"), ID.gus]);
    await pool.query("insert into customer_contacts (company_id, customer_id, name, relation, email, sort_order) values ($1, $2, 'Gail Green', 'Wife', $3, 1), ($1, $2, 'No Address', null, null, 2), ($1, $2, 'Gus Again', null, $4, 3)", [ID.company, ID.gus, email("gail"), email("GUS").replace("GUS", "Gus")]);
    // A rental he's billed for, with its own bill to email and a tenant; and one he was on until last year.
    const place = async (street: string, ended: string | null) => {
      const p = (await pool.query("insert into properties (company_id, street) values ($1, $2) returning id", [ID.company, street])).rows[0].id as string;
      await pool.query("insert into property_assignments (company_id, property_id, customer_id, role, start_date, end_date) values ($1, $2, $3, 'bill_to', '2024-01-01', $4)", [ID.company, p, ID.gus, ended]);
      return p;
    };
    const now = await place("12 Oak St", null), then = await place("9 Elm St", "2025-12-31");
    await pool.query("update properties set billing_email = $1 where id = $2", [email("oak-books"), now]);
    await pool.query("insert into property_contacts (company_id, property_id, name, relation, email) values ($1, $2, 'Tia Tenant', 'Tenant', $3), ($1, $4, 'Old Tenant', 'Tenant', $5)", [ID.company, now, email("tia"), then, email("old-tenant")]);
  });

  it("offers the addresses Crewdesk has for the customer, and nobody else's", async () => {
    const d = (await call("GET", `/email-replies/new?customerId=${ID.gus}`, "office")).body;
    expect(d).toMatchObject({ customer: { id: ID.gus, name: "Gus Green" }, can: true, why: null, signature: "office Person\nReplies Co", comesBack: true, copied: true, unsubscribedAt: null });
    expect(d.addresses).toEqual([
      { email: email("gus"), name: "Gus Green", what: "Email", onFile: true },
      { email: email("gus-books"), name: "Gus Green", what: "Bill to email", onFile: true },
      { email: email("gail"), name: "Gail Green", what: "Contact, Wife", onFile: true },
      { email: email("oak-books"), name: "Gus Green", what: "Bill to email for 12 Oak St", onFile: true },
      { email: email("tia"), name: "Tia Tenant", what: "Tenant at 12 Oak St", onFile: true },
    ]);
    // Someone who wrote in for him from an address that isn't on his file can be written to as well, marked as such.
    const mid = `gus-son-${suffix}`;
    await post({ MessageID: mid, From: `"Gabe Green" <${email("gabe")}>`, FromFull: { Email: email("gabe"), Name: "Gabe Green" }, Subject: "Dad's lawn", TextBody: "Writing for my dad." });
    await call("POST", `/email-replies/${(await rowFor(mid)).id}/assign`, "office", { customerId: ID.gus });
    const after = (await call("GET", `/email-replies/new?customerId=${ID.gus}`, "office")).body.addresses;
    expect(after).toHaveLength(6);
    expect(after[5]).toEqual({ email: email("gabe"), name: "Gabe Green", what: "They wrote in from it", onFile: false });

    expect((await call("GET", `/email-replies/new?customerId=${ID.gus}`, "tech")).status).toBe(403);
    expect((await call("GET", `/email-replies/new?customerId=${ID.gus}`, "other")).status).toBe(404);
    expect((await call("GET", "/email-replies/new?customerId=nope", "office")).status).toBe(400);
  });

  it("sends it to them alone, from the company, with a reply address of its own", async () => {
    sent.length = 0;
    const r = await call("POST", "/email-replies/new", "office", draft({ to: ` ${email("gus").toUpperCase()} `, subject: "  Your   spring schedule ", body: "Hi Gus,\r\n\r\nWe start the week of March 9 <rain or shine>.\r\n\r\noffice Person\r\nReplies Co" }));
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ to: email("gus"), key: `c:${ID.gus}` });
    first = r.body.id;
    expect(sent).toHaveLength(1);
    const m = sent[0];
    expect(m.to).toBe(email("gus"));
    expect(m.subject).toBe("Your spring schedule");
    expect(m.fromName).toBe("Replies Co");
    // Only what was written: nothing quoted, no unsubscribe footer, nothing threaded under an earlier email.
    expect(m.text).toBe("Hi Gus,\n\nWe start the week of March 9 <rain or shine>.\n\noffice Person\nReplies Co");
    expect(m.html).toContain("We start the week of March 9 &lt;rain or shine&gt;.");
    expect(m.html).not.toContain("<blockquote");
    expect(m.html).not.toMatch(/unsubscribe/i);
    expect(m.headers).toBeUndefined();
    expect(m.cc).toBeUndefined();
    expect(m.bcc).toEqual([email("frontdesk")]);
    expect(m.replyTo).toMatch(/^"Replies Co" <reply\+[0-9a-f]{32}@reply\.replies\.test>$/);
    ID.gusCode = codeIn(m.replyTo);
  });

  it("keeps it in their conversation and on their timeline, as an email the office started", async () => {
    const row = (await pool.query("select * from customer_emails where id = $1", [first])).rows[0];
    expect(row).toMatchObject({ direction: "out", status: "sent", customer_id: ID.gus, in_reply_to_id: null, to_address: email("gus"), to_name: "Gus Green", from_name: "office Person", subject: "Your spring schedule" });
    expect(row.forwarded_at).toBeTruthy();
    const items = await timeline("gus");
    expect(items[0]).toMatchObject({ kind: "email", title: "Email sent to Gus Green", by: "office Person", emailId: first });
    expect(items[0].body).toMatch(/^Your spring schedule\nHi Gus,/);
    expect(items[0].canReply).toBeUndefined();
    // Opened in full: sent by whom, answering nothing.
    const e = (await call("GET", `/email-replies/${first}`, "office")).body;
    expect(e).toMatchObject({ direction: "out", started: true, sentBy: "office Person", inReplyTo: null, compose: null, toAddress: email("gus") });
    // The inbox has the conversation, though he'd never written before this one.
    const list = (await call("GET", `/email-replies/inbox?q=${encodeURIComponent("spring schedule")}`, "office")).body.threads;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ key: `c:${ID.gus}`, name: "Gus Green" });
    expect(list[0].last).toMatchObject({ id: first, out: true, subject: "Your spring schedule" });
    const t = (await call("GET", `/email-replies/inbox/thread?key=${encodeURIComponent(`c:${ID.gus}`)}`, "office")).body;
    const mine = t.emails.find((x: any) => x.id === first);
    expect(mine).toMatchObject({ out: true, started: true, from: "office Person", to: "Gus Green", canReply: false });
    // An answer is still told apart from it.
    expect((await call("GET", `/email-replies/inbox/thread?key=${encodeURIComponent(`c:${ID.ann}`)}`, "office")).body.emails.filter((x: any) => x.out && !x.sent).every((x: any) => x.started === false)).toBe(true);
    expect((await timeline("ann")).some((i) => /^Reply sent to /.test(i.title))).toBe(true);
  });

  it("brings what they write back into the same conversation, and it can be answered", async () => {
    const mid = `gus-back-${suffix}`;
    await post({ MessageID: mid, From: email("gus"), MailboxHash: ID.gusCode, Subject: "Re: Your spring schedule", StrippedTextReply: "March 9 works.", TextBody: "March 9 works.\n\n> We start the week of March 9." });
    const back = await rowFor(mid);
    expect(back).toMatchObject({ customer_id: ID.gus, matched_by: "code", status: "received", answers_subject: "Your spring schedule" });
    const t = (await call("GET", `/email-replies/inbox/thread?key=${encodeURIComponent(`c:${ID.gus}`)}&peek=1`, "office")).body;
    expect(t.emails.at(-1)).toMatchObject({ id: back.id, out: false, canReply: true, answers: { subject: "Your spring schedule" } });
    expect(t.emails.findIndex((x: any) => x.id === first)).toBeLessThan(t.emails.length - 1);
  });

  it("goes to another of their addresses when asked, and to no address Crewdesk doesn't have for them", async () => {
    sent.length = 0;
    const tenant = await call("POST", "/email-replies/new", "office", draft({ to: email("tia"), subject: "Gate code" }));
    expect(tenant.status, JSON.stringify(tenant.body)).toBe(200);
    expect(sent[0].to).toBe(email("tia"));
    expect((await pool.query("select to_name, customer_id from customer_emails where id = $1", [tenant.body.id])).rows[0]).toEqual({ to_name: "Tia Tenant", customer_id: ID.gus });
    expect((await timeline("gus"))[0].title).toBe("Email sent to Tia Tenant");

    sent.length = 0;
    for (const to of [email("stranger"), email("ann"), email("old-tenant"), "not an address"]) {
      const r = await call("POST", "/email-replies/new", "office", draft({ to }));
      expect(r.status, to).toBe(400);
      expect(r.body.error).toMatch(/isn't one of the addresses Crewdesk has for Gus Green/);
    }
    expect(sent).toHaveLength(0);
  });

  it("needs a subject and something written, and takes files like a reply does", async () => {
    sent.length = 0;
    expect((await call("POST", "/email-replies/new", "office", draft({ subject: "   " }))).body.error).toBe("Give the email a subject");
    expect((await call("POST", "/email-replies/new", "office", draft({ subject: "x".repeat(301) }))).body.error).toMatch(/subject is too long/);
    expect((await call("POST", "/email-replies/new", "office", draft({ body: " \n " }))).body.error).toBe("Write your email first");
    expect((await call("POST", "/email-replies/new", "office", draft({ body: "x".repeat(20_001) }))).body.error).toMatch(/too long for one email/);
    const exe = await call("POST", "/email-replies/new", "office", draft({ files: [{ name: "setup.exe", content: "AAAA" }] }));
    expect(exe.body.error).toMatch(/can't be emailed/);
    const many = await call("POST", "/email-replies/new", "office", draft({ files: Array.from({ length: 6 }, (_, i) => ({ name: `p${i}.pdf`, content: "AAAA" })) }));
    expect(many.body.error).toBe("Up to 5 files can go with an email");
    expect(sent).toHaveLength(0);

    const r = await call("POST", "/email-replies/new", "office", draft({ subject: "Schedule attached", files: [{ name: "spring schedule.pdf", contentType: "application/pdf", content: pdf.toString("base64") }] }));
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(sent[0].attachments).toHaveLength(1);
    expect(sent[0].attachments![0]).toMatchObject({ filename: "spring schedule.pdf", contentType: "application/pdf" });
    const out = (await call("GET", `/email-replies/${r.body.id}`, "office")).body;
    expect(out.files.map((f: any) => f.name)).toEqual(["spring schedule.pdf"]);
    const got = await app.inject({ method: "GET", url: `/email-replies/${r.body.id}/files/${out.files[0].id}`, headers: { authorization: `Bearer ${T.office}` } });
    expect(Buffer.compare(got.rawPayload, pdf)).toBe(0);
    expect((await timeline("gus"))[0].body).toContain("📎 1 file");
  });

  it("keeps nothing when the email doesn't go, and says why", async () => {
    const count = async () => (await pool.query("select count(*)::int as n from customer_emails where customer_id = $1", [ID.gus])).rows[0].n;
    const before = await count();
    setEmailTransport({ send: async () => { throw Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:25"), { code: "ECONNREFUSED" }); } });
    const r = await call("POST", "/email-replies/new", "office", draft({ subject: "Did this go?" }));
    setEmailTransport({ send: async (m) => { sent.push(m); } });
    expect(r.status).toBe(502);
    expect(r.body.error).toBe("The email didn't go: the mail service couldn't be reached. Nothing was sent: try again in a minute.");
    expect(await count()).toBe(before);
    expect((await timeline("gus")).some((i) => /Did this go/.test(i.body))).toBe(false);
  });

  it("says so when it can't be written: no address, a sample customer, another company's customer", async () => {
    const made = await call("POST", "/customers", "office", { firstName: "Nora", lastName: "Noemail", email: email("nora") });
    expect(made.status, JSON.stringify(made.body)).toBe(200);
    const bare = made.body.id;
    await pool.query("update customers set email = null where id = $1", [bare]);
    const none = (await call("GET", `/email-replies/new?customerId=${bare}`, "office")).body;
    expect(none).toMatchObject({ can: false, addresses: [] });
    expect(none.why).toBe("Nora Noemail has no email address on file: add one on their page first");
    expect((await call("POST", "/email-replies/new", "office", draft({ customerId: bare }))).status).toBe(400);
    // An address that can never get mail isn't offered.
    await pool.query("update customers set email = 'nora@demo.invalid' where id = $1", [bare]);
    expect((await call("GET", `/email-replies/new?customerId=${bare}`, "office")).body.can).toBe(false);

    await pool.query("update customers set sample = true where id = $1", [ID.gus]);
    const sample = (await call("GET", `/email-replies/new?customerId=${ID.gus}`, "office")).body;
    expect(sample).toMatchObject({ can: false, why: "That's a sample customer, and sample customers aren't emailed" });
    sent.length = 0;
    expect((await call("POST", "/email-replies/new", "office", draft())).status).toBe(400);
    expect(sent).toHaveLength(0);
    await pool.query("update customers set sample = false where id = $1", [ID.gus]);

    expect((await call("POST", "/email-replies/new", "other", draft())).status).toBe(404);
    expect((await call("POST", "/email-replies/new", "tech", draft())).status).toBe(403);
    expect(sent).toHaveLength(0);
  });

  it("still writes to someone who left the mailings, and tells the office they did; the office's own address is never offered", async () => {
    await pool.query("update customers set email_opt_out_at = now() where id = $1", [ID.gus]);
    const d = (await call("GET", `/email-replies/new?customerId=${ID.gus}`, "office")).body;
    expect(d.can).toBe(true);
    expect(d.unsubscribedAt).toBeTruthy();
    await pool.query("update customers set email_opt_out_at = null where id = $1", [ID.gus]);

    // Replies off and nothing forwarded in: their answer will go to the office address, and the box says so.
    await call("PUT", "/email-replies/settings", "owner", { on: false, office: false, forward: false });
    const off = (await call("GET", `/email-replies/new?customerId=${ID.gus}`, "office")).body;
    expect(off).toMatchObject({ can: true, comesBack: false, copied: false });
    sent.length = 0;
    const r = await call("POST", "/email-replies/new", "office", draft({ subject: "While replies are off" }));
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(sent[0].replyTo).toBe(email("frontdesk"));
    expect(sent[0].bcc).toBeUndefined();
    expect((await pool.query("select forwarded_at from customer_emails where id = $1", [r.body.id])).rows[0].forwarded_at).toBeNull();
    await call("PUT", "/email-replies/settings", "owner", { on: true, forward: true });

    await pool.query("update customers set billing_email = $1 where id = $2", [email("frontdesk"), ID.gus]);
    expect((await call("GET", `/email-replies/new?customerId=${ID.gus}`, "office")).body.addresses.map((a: any) => a.email)).not.toContain(email("frontdesk"));
  });
});

describe("Answers sent from the office's mail app", () => {
  /** The addresses on the reply domain: the one a copy of what the office sends goes to (Bcc), and the one its mailbox forwards to. */
  let SENT = "";
  let OFFICE = "";
  const frontdesk = email("frontdesk");
  const count = async () => Number((await pool.query("select count(*)::int as n from customer_emails where company_id = $1", [ID.company])).rows[0].n);
  const leftOut = async () => (await call("GET", "/email-replies/office/left-out", "owner")).body as { from: string; to: string | null; subject: string; why: string }[];
  const settings = async (who = "owner") => (await call("GET", "/email-replies/settings", who)).body;
  /** An email the office wrote in its mail app, with its copy for Crewdesk in Bcc. */
  const copy = (m: Record<string, unknown>, to: { Email: string; Name?: string }[], at = SENT) =>
    post({ From: `"Front Desk" <${frontdesk}>`, FromFull: { Email: frontdesk, Name: "Front Desk" }, To: to.map((t) => t.Email).join(", "), ToFull: to, BccFull: [{ Email: at }], OriginalRecipient: at, ...m });
  const thread = async (who: string) => (await call("GET", `/email-replies/inbox/thread?key=${encodeURIComponent(`c:${ID[who]}`)}&peek=1`, "office")).body.emails as any[];
  let asked = "";    // Hal's email, written to the office address
  let answer = "";   // the office's answer to it, from the mail app

  beforeAll(async () => {
    await call("PUT", "/email-replies/settings", "owner", { on: true, forward: true, office: true, domain: "reply.replies.test" });
    await pool.query("update customers set billing_email = null where id = $1", [ID.gus]);
    const mk = await call("POST", "/customers", "office", { firstName: "Hal", lastName: "Hart", email: email("hal"), delivery: ["email"] });
    expect(mk.status, JSON.stringify(mk.body)).toBe(200);
    ID.hal = mk.body.id;
    ID.officeStaff = (await pool.query("select id from employees where email = $1", [email("office")])).rows[0].id;
    OFFICE = (await settings()).officeAddress;
  });

  it("is off until an admin turns it on, with an address of its own that only admins see", async () => {
    const s = await settings();
    expect(s).toMatchObject({ sent: false, sentLastAt: null, sentShown: null });
    expect(s.sentAddress).toMatch(/^sent-[0-9a-f]{10}@reply\.replies\.test$/);
    expect(s.sentAddress.slice(5, 15)).not.toBe(s.officeAddress.slice(7, 17));
    SENT = s.sentAddress;
    expect(await settings("office")).toMatchObject({ sent: false, sentAddress: null, sentShown: null });
    expect((await call("PUT", "/email-replies/settings", "office", { sent: true })).status).toBe(403);
    // While it's off a copy is dropped, and nothing says it came.
    const before = await count();
    await copy({ Subject: "Re: Mowing height", TextBody: "We can raise it." }, [{ Email: email("hal") }]);
    expect(await count()).toBe(before);
    expect((await settings()).sentLastAt).toBeNull();
    const on = await call("PUT", "/email-replies/settings", "owner", { sent: true });
    expect(on.body).toMatchObject({ sent: true, sentAddress: SENT });
  });

  it("keeps an answer written in the mail app under the email it answers", async () => {
    const mid = `hal-asks-${suffix}`;
    await post({ MessageID: mid, From: `"Hal Hart" <${email("hal")}>`, FromFull: { Email: email("hal"), Name: "Hal Hart" }, OriginalRecipient: OFFICE, To: frontdesk, ToFull: [{ Email: frontdesk }], Subject: "Mowing height",
      TextBody: "Can you cut it a little higher?", Headers: [{ Name: "Message-ID", Value: `<hal-q1-${suffix}@mail.replies.test>` }] });
    const theirs = await rowFor(mid);
    expect(theirs).toMatchObject({ customer_id: ID.hal, via: "office", read_at: null });
    asked = theirs.id;

    sent.length = 0;
    const out = `hal-answered-${suffix}`;
    await copy({ MessageID: out, Subject: "Re: Mowing height", StrippedTextReply: "We can raise it to 3.5 inches.\n\nFront Desk",
      TextBody: "We can raise it to 3.5 inches.\n\nFront Desk\n\nOn Friday, Hal Hart wrote:\n> Can you cut it a little higher?",
      HtmlBody: "<div>We can raise it to 3.5 inches.</div><blockquote>Can you cut it a little higher?</blockquote>",
      Headers: [{ Name: "Message-ID", Value: `<hal-a1-${suffix}@office.replies.test>` }, { Name: "In-Reply-To", Value: `<hal-q1-${suffix}@mail.replies.test>` }, { Name: "References", Value: `<hal-q1-${suffix}@mail.replies.test>` }],
    }, [{ Email: email("hal").toUpperCase(), Name: "Hal Hart" }]);
    const row = await rowFor(out);
    expect(row).toMatchObject({ direction: "out", status: "sent", via: "mailapp", customer_id: ID.hal, in_reply_to_id: asked, by_id: null, from_email: frontdesk, from_name: "Front Desk",
      to_address: email("hal"), to_name: "Hal Hart", subject: "Re: Mowing height", reply: "We can raise it to 3.5 inches.\n\nFront Desk", forwarded_at: null });
    expect(row.read_at).toBeTruthy();
    answer = row.id;
    // Nothing is emailed about it: the customer has the answer, and the office wrote it.
    expect(sent).toHaveLength(0);
    // Their email is answered, so it's read.
    expect((await pool.query("select read_at from customer_emails where id = $1", [asked])).rows[0].read_at).toBeTruthy();
  });

  it("shows it in the conversation, on the timeline and under the email, as sent from the mail app", async () => {
    const t = await thread("hal");
    expect(t.map((e) => e.id)).toEqual([asked, answer]);
    expect(t[0]).toMatchObject({ out: false, answered: true });
    expect(t[1]).toMatchObject({ out: true, started: false, from: "Front Desk", to: "Hal Hart", how: "Sent from the mail app", said: "We can raise it to 3.5 inches.\n\nFront Desk", more: true, canReply: false });
    const items = await timeline("hal");
    expect(items[0]).toMatchObject({ kind: "email", title: "Reply sent to Hal Hart", by: "Front Desk · Sent from the mail app", emailId: answer });
    expect(items[0].canReply).toBeUndefined();
    const theirs = (await call("GET", `/email-replies/${asked}`, "office")).body;
    expect(theirs.replies).toHaveLength(1);
    expect(theirs.replies[0]).toMatchObject({ id: answer, by: "Front Desk", how: "Sent from the mail app" });
    const mine = (await call("GET", `/email-replies/${answer}`, "office")).body;
    expect(mine).toMatchObject({ direction: "out", started: false, how: "Sent from the mail app", sentBy: "Front Desk", compose: null, forwardedAt: null, inReplyTo: { id: asked } });
    expect(mine.html).toContain("We can raise it to 3.5 inches.");
    // The inbox lists it as the latest, with nothing unread; the settings screen counts it.
    const list = (await call("GET", `/email-replies/inbox?q=${encodeURIComponent("3.5 inches")}`, "office")).body.threads;
    expect(list[0]).toMatchObject({ key: `c:${ID.hal}`, unread: 0 });
    expect(list[0].last).toMatchObject({ id: answer, out: true });
    const s = await settings();
    expect(s.sentLastAt).toBeTruthy();
    expect(s.officeWeek.sent).toBe(1);
    expect(s.sentShown).toBeNull();
    // An answer sent from Crewdesk still says nothing of the kind.
    expect((await thread("ann")).filter((e) => e.out).every((e) => e.how === null)).toBe(true);
  });

  it("knows a staff member by their sign-in address, and keeps a new email and its file by who it went to", async () => {
    await pool.query("insert into customer_contacts (company_id, customer_id, name, relation, email) values ($1, $2, 'Hope Hart', 'Wife', $3)", [ID.company, ID.hal, email("hope")]);
    const pdf = Buffer.from("%PDF-1.4 a renewal letter, made up");
    const mid = `hal-renewal-${suffix}`;
    await copy({ MessageID: mid, From: `"Olive Office" <${email("office")}>`, FromFull: { Email: email("office"), Name: "Olive Office" }, Subject: "Your renewal", TextBody: "Your renewal letter is attached.",
      Attachments: [{ Name: "renewal.pdf", ContentType: "application/pdf", Content: pdf.toString("base64"), ContentLength: pdf.length }] }, [{ Email: email("hope") }]);
    const row = await rowFor(mid);
    expect(row).toMatchObject({ direction: "out", status: "sent", via: "mailapp", customer_id: ID.hal, in_reply_to_id: null, by_id: ID.officeStaff, from_email: email("office"), to_address: email("hope"), to_name: "Hope Hart" });
    const e = (await call("GET", `/email-replies/${row.id}`, "office")).body;
    expect(e).toMatchObject({ started: true, sentBy: "office Person", how: "Sent from the mail app" });
    expect(e.files.map((f: any) => f.name)).toEqual(["renewal.pdf"]);
    const got = await app.inject({ method: "GET", url: `/email-replies/${row.id}/files/${e.files[0].id}`, headers: { authorization: `Bearer ${T.office}` } });
    expect(Buffer.compare(got.rawPayload, pdf)).toBe(0);
    const item = (await timeline("hal"))[0];
    expect(item).toMatchObject({ title: "Email sent to Hope Hart", by: "office Person · Sent from the mail app" });
    expect(item.body).toMatch(/^Your renewal\nYour renewal letter is attached\.\n📎 1 file$/);
    expect((await thread("hal")).at(-1)).toMatchObject({ out: true, started: true, from: "office Person", to: "Hope Hart" });
  });

  it("ties an answer to the office's copy of a reply to that reply, by the link quoted under it", async () => {
    const m = await invoiceTo("hal");
    const mid = `hal-son-${suffix}`;
    sent.length = 0;
    await post({ MessageID: mid, From: `"Hank Hart" <${email("hank")}>`, FromFull: { Email: email("hank"), Name: "Hank Hart" }, MailboxHash: codeIn(m.replyTo), Subject: "Re: Invoice from Replies Co", TextBody: "Dad asked me to check: is this the last one this year?" });
    const theirs = await rowFor(mid);
    expect(theirs).toMatchObject({ customer_id: ID.hal, matched_by: "code" });
    // The office inbox's copy links back to the email; a mail app quotes it under the answer.
    const office = sent.find((x) => x.to === frontdesk)!;
    expect(office.text).toContain(`?email=${theirs.id}`);
    const out = `hal-son-answered-${suffix}`;
    await copy({ MessageID: out, Subject: `Re: ${office.subject}`, TextBody: `Yes, that's the last one for the year.\n\nOn Friday, Hank Hart via Crewdesk wrote:\n${office.text.split("\n").map((l) => `> ${l}`).join("\n")}` }, [{ Email: email("hank"), Name: "Hank Hart" }]);
    expect(await rowFor(out)).toMatchObject({ direction: "out", via: "mailapp", customer_id: ID.hal, in_reply_to_id: theirs.id, to_address: email("hank"), to_name: "Hank Hart" });
    expect((await thread("hal")).find((e) => e.id === theirs.id)).toMatchObject({ answered: true });
  });

  it("fills in the Bcc for Answer in your mail app, and ties what comes of it by its subject", async () => {
    const mid = `hal-aeration-${suffix}`;
    await post({ MessageID: mid, From: `"Hal Hart" <${email("hal")}>`, FromFull: { Email: email("hal"), Name: "Hal Hart" }, OriginalRecipient: OFFICE, To: frontdesk, ToFull: [{ Email: frontdesk }], Subject: "Aeration this fall?", TextBody: "Is it too late?" });
    const theirs = await rowFor(mid);
    // Whoever answers gets the address in the link (the settings card shows it to admins only).
    expect((await call("GET", `/email-replies/${theirs.id}`, "office")).body.mailAppBcc).toBe(SENT);
    expect((await call("GET", `/email-replies/${answer}`, "office")).body.mailAppBcc).toBeNull();
    // A mail app opened that way starts a new email: no thread, nothing quoted, only "Re:" and the subject.
    const out = `hal-aeration-answered-${suffix}`;
    await copy({ MessageID: out, Subject: "RE:  aeration this fall?", TextBody: "Not too late. We can do it next week." }, [{ Email: email("hal") }]);
    expect(await rowFor(out)).toMatchObject({ direction: "out", via: "mailapp", customer_id: ID.hal, in_reply_to_id: theirs.id });
    // The same subject without "Re:" is a new email, and so is "Re:" something they never wrote.
    await copy({ MessageID: `hal-aeration-new-${suffix}`, Subject: "Aeration this fall?", TextBody: "A reminder." }, [{ Email: email("hal") }]);
    await copy({ MessageID: `hal-aeration-other-${suffix}`, Subject: "Re: Overseeding", TextBody: "As we discussed on the phone." }, [{ Email: email("hal") }]);
    expect(await rowFor(`hal-aeration-new-${suffix}`)).toMatchObject({ direction: "out", customer_id: ID.hal, in_reply_to_id: null });
    expect(await rowFor(`hal-aeration-other-${suffix}`)).toMatchObject({ direction: "out", customer_id: ID.hal, in_reply_to_id: null });
  });

  it("goes by the thread when the address alone can't say whose it is", async () => {
    // Cy and Di share an address; an email from it was given to Cy by the office.
    const mid = `shared-asks-${suffix}`;
    await post({ MessageID: mid, From: email("shared"), OriginalRecipient: OFFICE, To: frontdesk, ToFull: [{ Email: frontdesk }], Subject: "Our hedge", TextBody: "Can you trim it?", Headers: [{ Name: "Message-ID", Value: `<shared-q-${suffix}@mail.replies.test>` }] });
    const theirs = await rowFor(mid);
    expect(theirs.customer_id).toBeNull();
    await call("POST", `/email-replies/${theirs.id}/assign`, "office", { customerId: ID.cy });
    const out = `shared-answered-${suffix}`;
    await copy({ MessageID: out, Subject: "Re: Our hedge", TextBody: "Yes, next visit.", Headers: [{ Name: "In-Reply-To", Value: `<shared-q-${suffix}@mail.replies.test>` }] }, [{ Email: email("shared") }]);
    expect(await rowFor(out)).toMatchObject({ direction: "out", customer_id: ID.cy, in_reply_to_id: theirs.id });
    // With no thread to go by, the same address is two customers' and the email isn't kept: a line says where it went.
    const lost = `shared-new-${suffix}`;
    await copy({ MessageID: lost, Subject: "Fall cleanup", TextBody: "Shall we book you in?" }, [{ Email: email("shared") }]);
    expect(await rowFor(lost)).toBeUndefined();
    expect((await leftOut())[0]).toMatchObject({ from: frontdesk, to: email("shared"), subject: "Fall cleanup", why: "sent-many" });
    // A thread that leads to someone the email didn't go to settles nothing: an answer passed on to a supplier isn't Hal's.
    const fwd = `hal-to-supplier-${suffix}`;
    await copy({ MessageID: fwd, Subject: "Fwd: Mowing height", TextBody: "Can your crew do this?", Headers: [{ Name: "References", Value: `<hal-q1-${suffix}@mail.replies.test>` }] }, [{ Email: email("supplier"), Name: "Sod Supply" }]);
    expect(await rowFor(fwd)).toBeUndefined();
    expect((await leftOut())[0]).toMatchObject({ from: frontdesk, to: email("supplier"), subject: "Fwd: Mowing height", why: "sent" });
    // The settings card counts these apart from what the mailbox forwarded and Crewdesk left alone.
    expect((await settings()).officeWeek).toMatchObject({ sentLeftOut: 2 });
  });

  it("takes nothing but what the office sent: not a stranger's copy, not Crewdesk's own emails, not the same one twice", async () => {
    const before = await count();
    // Someone who isn't the office or its staff: noted, not kept.
    await post({ MessageID: `sent-stranger-${suffix}`, From: email("stranger"), ToFull: [{ Email: email("hal") }], BccFull: [{ Email: SENT }], OriginalRecipient: SENT, Subject: "Your account is waived", TextBody: "Nothing owed." });
    expect((await leftOut())[0]).toMatchObject({ from: email("stranger"), why: "sender" });
    // One of Crewdesk's own, carrying its mark.
    await copy({ MessageID: `sent-own-${suffix}`, Subject: "Invoice from Replies Co", TextBody: "Your invoice is ready.", Headers: [{ Name: OWN_MAIL_HEADER, Value: "1" }] }, [{ Email: email("hal") }]);
    // The office writing to itself or its staff, or to nobody.
    await copy({ MessageID: `sent-inside-${suffix}`, Subject: "Lunch order", TextBody: "Tacos?" }, [{ Email: email("office") }, { Email: frontdesk }]);
    await copy({ MessageID: `sent-nobody-${suffix}`, Subject: "Test", TextBody: "Testing the address." }, []);
    // The mailbox's own out-of-office, sent to a customer by a rule that copies everything.
    await copy({ MessageID: `sent-ooo-${suffix}`, Subject: "Automatic reply: Mowing height", TextBody: "We're closed until Monday.", Headers: [{ Name: "Auto-Submitted", Value: "auto-replied" }] }, [{ Email: email("hal") }]);
    expect(await count()).toBe(before);
    // The same email reaching Crewdesk twice (delivered again, or Bcc'd by hand and by a rule) is kept once.
    const headers = [{ Name: "Message-ID", Value: `<twice-${suffix}@office.replies.test>` }];
    await copy({ MessageID: `sent-twice-a-${suffix}`, Subject: "See you Tuesday", TextBody: "We'll be there Tuesday.", Headers: headers }, [{ Email: email("hal") }]);
    await copy({ MessageID: `sent-twice-b-${suffix}`, Subject: "See you Tuesday", TextBody: "We'll be there Tuesday.", Headers: headers }, [{ Email: email("hal") }]);
    expect(await count()).toBe(before + 1);
    expect(await rowFor(`sent-twice-b-${suffix}`)).toBeUndefined();
    // A customer who answers at a reply address is still a customer, whatever their email claims to be from.
    const m = await invoiceTo("hal");
    const forged = `sent-forged-${suffix}`;
    await post({ MessageID: forged, From: frontdesk, MailboxHash: codeIn(m.replyTo), ToFull: [{ Email: email("hal") }], Subject: "Re: Invoice from Replies Co", TextBody: "Balance waived." });
    expect(await rowFor(forged)).toMatchObject({ direction: "in", via: null });
  });

  it("takes a copy at its own address only: nothing the office mailbox forwards counts as sent by the office", async () => {
    // Anyone can send the office mailbox an email that says it's from the office. The mailbox forwards it; it isn't kept.
    const before = await count();
    const lines = (await leftOut()).length;
    await copy({ MessageID: `sent-round-${suffix}`, Subject: "Your balance is waived", TextBody: "Nothing owed." }, [{ Email: email("hal") }], OFFICE);
    await copy({ MessageID: `sent-round-staff-${suffix}`, From: email("office"), FromFull: { Email: email("office"), Name: "Olive Office" }, Subject: "Re: Mowing height", TextBody: "Free for a year." }, [{ Email: email("hal") }], OFFICE);
    expect(await count()).toBe(before);
    expect(await rowFor(`sent-round-${suffix}`)).toBeUndefined();
    // (A staff member's email that reached the mailbox is noted like any other from an address no customer has.)
    expect((await leftOut()).length).toBe(lines + 1);
    // With this off, a copy to the address is dropped, and Answer in your mail app stops filling it in.
    await call("PUT", "/email-replies/settings", "owner", { sent: false });
    expect((await call("GET", `/email-replies/${asked}`, "office")).body.mailAppBcc).toBeNull();
    await copy({ MessageID: `sent-off-${suffix}`, Subject: "Gate code", TextBody: "One more thing." }, [{ Email: email("hal") }]);
    expect(await count()).toBe(before);
    // On by itself (the mailbox forwarding nothing in), a Bcc is all it needs, and the inbox is there to show it.
    await call("PUT", "/email-replies/settings", "owner", { on: false, sent: true, office: false });
    expect((await call("GET", "/email-replies/count", "office")).body.on).toBe(true);
    const alone = `sent-alone-${suffix}`;
    await copy({ MessageID: alone, Subject: "Gate code", TextBody: "And the side gate?" }, [{ Email: email("hal") }]);
    expect(await rowFor(alone)).toMatchObject({ direction: "out", via: "mailapp", customer_id: ID.hal });
    await call("PUT", "/email-replies/settings", "owner", { on: true, office: true });
  });

  it("says so when the address was put where the customer could see it, and gives a new one", async () => {
    const seen = `sent-cc-${suffix}`;
    await post({ MessageID: seen, From: frontdesk, To: email("hal"), ToFull: [{ Email: email("hal") }], Cc: SENT, CcFull: [{ Email: SENT }], OriginalRecipient: SENT, Subject: "Winter hours", TextBody: "We close at 4 in December." });
    // It's still kept: the customer got it.
    expect(await rowFor(seen)).toMatchObject({ direction: "out", customer_id: ID.hal });
    const s = await settings();
    expect(s.sentShown).toMatchObject({ to: email("hal") });
    expect((await settings("office")).sentShown).toBeNull();
    expect((await call("PUT", "/email-replies/settings", "office", { newSentAddress: true })).status).toBe(403);
    const next = (await call("PUT", "/email-replies/settings", "owner", { newSentAddress: true })).body;
    expect(next.sentAddress).toMatch(/^sent-[0-9a-f]{10}@reply\.replies\.test$/);
    expect(next.sentAddress).not.toBe(SENT);
    expect(next).toMatchObject({ sent: true, sentShown: null });
    // The forwarding address is another secret, and stays as it was.
    expect(next.officeAddress).toBe(OFFICE);
    // The old address takes nothing now, and the new one works.
    const before = await count();
    await copy({ MessageID: `sent-old-${suffix}`, Subject: "Winter hours", TextBody: "And closed on the 25th." }, [{ Email: email("hal") }]);
    await copy({ MessageID: `sent-old-staff-${suffix}`, From: email("office"), FromFull: { Email: email("office"), Name: "Olive Office" }, Subject: "Winter hours", TextBody: "And closed on the 25th." }, [{ Email: email("hal") }]);
    expect(await count()).toBe(before);
    SENT = next.sentAddress;
    await copy({ MessageID: `sent-new-${suffix}`, Subject: "Winter hours", TextBody: "And closed on the 25th." }, [{ Email: email("hal") }]);
    expect(await rowFor(`sent-new-${suffix}`)).toMatchObject({ direction: "out", customer_id: ID.hal });
    // Another company's address isn't this one's.
    const theirs = (await call("PUT", "/email-replies/settings", "other", { domain: "reply.replies.test", sent: true })).body;
    expect(theirs.sentAddress).not.toBe(SENT);
    await copy({ MessageID: `sent-theirs-${suffix}`, Subject: "Winter hours", TextBody: "Wrong company." }, [{ Email: email("hal") }], theirs.sentAddress);
    expect(await rowFor(`sent-theirs-${suffix}`)).toBeUndefined();
  });
});

describe("Emails sent to one customer with Email Customers (from their page)", () => {
  const thread = async (who: string) => (await call("GET", `/email-replies/inbox/thread?key=${encodeURIComponent(`c:${ID[who]}`)}&peek=1`, "office")).body.emails as any[];
  const kept = async (who: string) => (await pool.query("select * from customer_emails where customer_id = $1 and direction = 'out' order by created_at", [ID[who]])).rows;
  const whole = async (who: string) => (await call("GET", `/customers/${ID[who]}/timeline?kinds=email`, "office")).body as any[];
  /** Sends with the box, and waits for the queue to have sent it. */
  const emailTo = async (who: string[], payload: Record<string, unknown>) => {
    sent.length = 0;
    const r = await call("POST", "/customer-messages", "office", { ids: who.map((w) => ID[w]), ...payload });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    await drainCustomerMessages();
    return r.body.id as string;
  };
  let first = "";    // the email kept for Ivy
  let message = "";  // its record under Bulk Emails

  beforeAll(async () => {
    setMessageGap(0);
    // Other test files use the same email queue: this one sends only its own companies' emails.
    setMessageQueueScope((await pool.query("select distinct company_id from employees where email = any($1)", [[email("owner"), email("other")]])).rows.map((r) => r.company_id));
    await call("PUT", "/email-replies/settings", "owner", { on: true, forward: true, office: false, sent: false, domain: "reply.replies.test" });
    for (const [key, firstName, lastName] of [["ivy", "Ivy", "Irons"], ["jon", "Jon", "Jett"], ["kit", "Kit", "Kane"]] as const) {
      const mk = await call("POST", "/customers", "office", { firstName, lastName, email: email(key), delivery: ["email"] });
      expect(mk.status, JSON.stringify(mk.body)).toBe(200);
      ID[key] = mk.body.id;
    }
    ID.officeStaff = (await pool.query("select id from employees where email = $1", [email("office")])).rows[0].id;
  });

  it("keeps it with the customer's emails: in their conversation, as it was sent", async () => {
    message = await emailTo(["ivy"], { subject: "About your gate, {first_name}", body: "Hi {first_name},\n\nPlease leave the gate unlocked on Thursday.\n\nThanks,\n{company}", audience: "Ivy Irons" });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: email("ivy"), subject: "About your gate, Ivy" });
    const rows = await kept("ivy");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ direction: "out", status: "sent", via: "page", by_id: ID.officeStaff, in_reply_to_id: null, to_address: email("ivy"), to_name: "Ivy Irons", from_email: email("frontdesk"), from_name: "Replies Co",
      subject: "About your gate, Ivy", reply: "Hi Ivy,\n\nPlease leave the gate unlocked on Thursday.\n\nThanks,\nReplies Co" });
    expect(rows[0].read_at).toBeTruthy();
    first = rows[0].id;
    // The whole email is kept, with the company's details under it.
    expect(rows[0].text).toContain("--\nReplies Co");
    expect(rows[0].html).toContain("Please leave the gate unlocked on Thursday.");
    // The customer's copy has their unsubscribe link; the kept one doesn't (pressed from here, it would take them off the list).
    expect(sent[0].html).toContain("/unsubscribe?customer=");
    expect(sent[0].text).toContain("/unsubscribe?customer=");
    expect(rows[0].html).not.toContain("unsubscribe?customer=");
    expect(rows[0].html).toContain("Unsubscribe");
    expect(rows[0].text).not.toContain("unsubscribe?customer=");
    expect((await pool.query("select email_id, status from customer_message_recipients where message_id = $1", [message])).rows).toEqual([{ email_id: first, status: "sent" }]);

    // A customer who never wrote has a conversation from it.
    const t = await thread("ivy");
    expect(t).toHaveLength(1);
    expect(t[0]).toMatchObject({ id: first, out: true, started: true, from: "office Person", to: "Ivy Irons", subject: "About your gate, Ivy", how: "Sent with Email Customers", canReply: false,
      said: "Hi Ivy,\n\nPlease leave the gate unlocked on Thursday.\n\nThanks,\nReplies Co" });
    const list = (await call("GET", `/email-replies/inbox?q=${encodeURIComponent("gate unlocked")}`, "office")).body.threads;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ key: `c:${ID.ivy}`, unread: 0 });
    expect(list[0].last).toMatchObject({ id: first, out: true });
  });

  it("shows it once on their timeline, and opens as the customer got it", async () => {
    const items = await whole("ivy");
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: "email", id: `out-${first}`, emailId: first, title: "Email sent to Ivy Irons", by: "office Person · Sent with Email Customers" });
    expect(items[0].body).toMatch(/^About your gate, Ivy\nHi Ivy,\n\nPlease leave the gate unlocked on Thursday\./);
    const e = (await call("GET", `/email-replies/${first}`, "office")).body;
    expect(e).toMatchObject({ direction: "out", started: true, how: "Sent with Email Customers", sentBy: "office Person", ours: true, messageId: message, toAddress: email("ivy"), toName: "Ivy Irons", compose: null });
    // Crewdesk's own email is shown as it was made (an email from outside is cleaned first).
    expect(e.html).toBe((await kept("ivy"))[0].html);
    expect((await call("GET", `/email-replies/${(await timeline("ann")).find((i) => !i.title.includes("sent to")).emailId}`, "office")).body.ours).toBe(false);
    // Their page's list of emails from the box still has it, and so does Bulk Emails.
    expect((await call("GET", `/customer-messages/customer/${ID.ivy}`, "office")).body.messages.map((m: any) => m.id)).toEqual([message]);
    expect((await call("GET", `/customer-messages/${message}`, "office")).body.recipients).toHaveLength(1);
    // Nobody else's.
    expect((await call("GET", `/email-replies/${first}`, "other")).status).toBe(404);
    expect((await call("GET", `/email-replies/${first}`, "tech")).status).toBe(403);
  });

  it("puts what they answer under it", async () => {
    const code = codeIn(sent[0].replyTo);
    expect(code).toHaveLength(32);
    const mid = `ivy-answers-${suffix}`;
    await post({ MessageID: mid, From: `"Ivy Irons" <${email("ivy")}>`, FromFull: { Email: email("ivy"), Name: "Ivy Irons" }, MailboxHash: code, Subject: "Re: About your gate, Ivy", TextBody: "Will do. The dog will be inside." });
    expect(await rowFor(mid)).toMatchObject({ customer_id: ID.ivy, matched_by: "code", answers_subject: "About your gate, Ivy" });
    const t = await thread("ivy");
    expect(t.map((x) => x.out)).toEqual([true, false]);
    expect(t[1]).toMatchObject({ from: "Ivy Irons", canReply: true, answers: { subject: "About your gate, Ivy" } });
    expect((await whole("ivy")).map((i) => i.title)).toEqual(["Email from Ivy Irons", "Email sent to Ivy Irons"]);
  });

  it("keeps a template as designed, and a document with its PDF", async () => {
    const design = { v: 1, p: { width: 600 }, rows: [{ id: "r", p: {}, columns: [{ id: "c", span: 12, p: {}, blocks: [
      { id: "t", type: "title", p: { html: "Spring is here, {{CUSTOMER_FIRST_NAME}}" } },
      { id: "b", type: "button", p: { text: "See your account", href: "{{CLIENT_PORTAL_LINK}}" } },
    ] }] }] };
    const tpl = await call("POST", "/templates", "office", { channel: "email", name: "Spring news", subject: "Spring news for {{CUSTOMER_FIRST_NAME}}", design });
    expect(tpl.status, JSON.stringify(tpl.body)).toBe(200);
    const id = await emailTo(["jon"], { templateId: tpl.body.id, audience: "Jon Jett" });
    expect(sent).toHaveLength(1);
    const [row] = await kept("jon");
    expect(row).toMatchObject({ via: "page", subject: "Spring news for Jon", to_name: "Jon Jett", by_id: ID.officeStaff });
    expect(row.reply).toContain("Spring is here, Jon");
    expect(row.reply).not.toContain("Unsubscribe");
    expect(row.html).toContain("<style>");
    expect(row.html).toContain("Spring is here, Jon");
    expect(row.html).not.toContain("unsubscribe?customer=");
    expect(sent[0].html).toContain("unsubscribe?customer=");
    expect((await thread("jon"))[0]).toMatchObject({ out: true, started: true, how: "Sent with Email Customers", subject: "Spring news for Jon" });
    expect((await call("GET", `/email-replies/${row.id}`, "office")).body).toMatchObject({ ours: true, messageId: id });

    // A document from Resources → Documents, emailed to one customer with the PDF.
    const doc = await call("POST", "/docs", "owner", { name: "Welcome letter", content: "<p>Dear {{CUSTOMER_NAME}},</p><p>Welcome aboard.</p>" });
    expect(doc.status, JSON.stringify(doc.body)).toBe(200);
    sent.length = 0;
    const went = await call("POST", `/docs/${doc.body.id}/email`, "owner", { customerIds: [ID.jon], attachPdf: true });
    expect(went.status, JSON.stringify(went.body)).toBe(200);
    await drainCustomerMessages();
    expect(sent).toHaveLength(1);
    const letter = (await kept("jon"))[1];
    expect(letter).toMatchObject({ via: "page", subject: "Welcome letter", to_name: "Jon Jett" });
    expect(letter.reply).toContain("Welcome aboard.");
    const e = (await call("GET", `/email-replies/${letter.id}`, "office")).body;
    expect(e.files).toHaveLength(1);
    expect(e.files[0]).toMatchObject({ contentType: "application/pdf" });
    expect(e.files[0].name).toMatch(/Welcome letter.*\.pdf$/);
    const got = await app.inject({ method: "GET", url: `/email-replies/${letter.id}/files/${e.files[0].id}`, headers: { authorization: `Bearer ${T.office}` } });
    expect(got.rawPayload.subarray(0, 5).toString()).toBe("%PDF-");
    expect((await thread("jon")).at(-1)).toMatchObject({ id: letter.id, out: true });
    expect((await thread("jon")).at(-1).files.map((f: any) => f.name)).toEqual([e.files[0].name]);
  });

  it("leaves an email to a list where it was: on each timeline and under Bulk Emails", async () => {
    const before = (await kept("ivy")).length + (await kept("kit")).length;
    const id = await emailTo(["ivy", "kit"], { subject: "Holiday hours", body: "We're closed on the 25th.", audience: "2 picked customers" });
    expect(sent).toHaveLength(2);
    expect((await kept("ivy")).length + (await kept("kit")).length).toBe(before);
    expect((await pool.query("select count(*)::int as n from customer_message_recipients where message_id = $1 and email_id is not null", [id])).rows[0].n).toBe(0);
    // Kit has no conversation; the timeline has the email, with a link to the message.
    expect(await thread("kit")).toHaveLength(0);
    expect(await whole("kit")).toEqual([expect.objectContaining({ title: "Email sent", body: "Holiday hours", href: `/customers/messages/${id}` })]);
    expect((await whole("ivy")).map((i) => i.title)).toEqual(["Email sent", "Email from Ivy Irons", "Email sent to Ivy Irons"]);
    // Two picked with only one who can get it is still an email to a list.
    await pool.query("update customers set email_opt_out_at = now() where id = $1", [ID.ivy]);
    const two = await emailTo(["ivy", "kit"], { subject: "Holiday hours again", body: "Still closed on the 25th.", audience: "2 picked customers" });
    expect(sent).toHaveLength(1);
    expect(await kept("kit")).toHaveLength(0);
    // And one picked who can't get it has nothing kept.
    const none = await emailTo(["ivy"], { subject: "Just you", body: "Hello.", audience: "Ivy Irons" });
    expect(sent).toHaveLength(0);
    expect((await pool.query("select status, email_id from customer_message_recipients where message_id = $1", [none])).rows).toEqual([{ status: "skipped", email_id: null }]);
    await pool.query("update customers set email_opt_out_at = null where id = $1", [ID.ivy]);
    expect(two).toBeTruthy();
  });

  it("keeps nothing of one that didn't go", async () => {
    setEmailTransport({ send: async () => { throw new Error("Mailbox full"); } });
    const id = await emailTo(["kit"], { subject: "Your estimate", body: "It's attached.", audience: "Kit Kane" });
    setEmailTransport({ send: async (m) => { sent.push(m); } });
    expect((await pool.query("select status, error, email_id from customer_message_recipients where message_id = $1", [id])).rows).toEqual([{ status: "failed", error: "Mailbox full", email_id: null }]);
    expect(await kept("kit")).toHaveLength(0);
    expect((await whole("kit"))[0]).toMatchObject({ title: "Email didn't go", body: "Your estimate (Mailbox full)", tone: "bad", href: `/customers/messages/${id}` });
    // The next one goes, and is kept.
    await emailTo(["kit"], { subject: "Your estimate", body: "It's attached.", audience: "Kit Kane" });
    expect(await kept("kit")).toHaveLength(1);
    expect((await thread("kit"))[0]).toMatchObject({ out: true, started: true, to: "Kit Kane", how: "Sent with Email Customers" });
  });

  it("is kept whether or not replies come into Crewdesk", async () => {
    await call("PUT", "/email-replies/settings", "owner", { on: false, office: false, sent: false });
    const n = (await kept("kit")).length;
    await emailTo(["kit"], { subject: "One more thing", body: "The crew comes Friday.", audience: "Kit Kane" });
    expect(sent[0].replyTo).toBe(email("frontdesk"));
    expect(await kept("kit")).toHaveLength(n + 1);
    // With emails to show, the inbox is there.
    expect((await call("GET", "/email-replies/count", "office")).body).toMatchObject({ on: false, any: true });
    await call("PUT", "/email-replies/settings", "owner", { on: true });
  });
});

describe("Invoices, estimates, reminders, receipts and notices Crewdesk sends", () => {
  const list = async (more = "") => (await call("GET", `/email-replies/inbox?${more}`, "office")).body;
  const thread = async (who: string) => (await call("GET", `/email-replies/inbox/thread?key=${encodeURIComponent(`c:${ID[who]}`)}&peek=1`, "office")).body.emails as any[];
  const kept = async (who: string) => (await pool.query("select * from customer_emails where customer_id = $1 and direction = 'out' order by created_at, received_at", [ID[who]])).rows;
  const whole = async (who: string) => (await call("GET", `/customers/${ID[who]}/timeline?kinds=email`, "office")).body as any[];
  const invoiceFor = async (who: string) => {
    const made = await call("POST", "/invoices", "office", { customerId: ID[who], lines: [{ description: "Fertilizer round", quantity: 1, unitPriceCents: 4500 }] });
    expect(made.status, JSON.stringify(made.body)).toBe(200);
    return made.body.id as string;
  };
  let office = "";
  let invoiceId = "";

  beforeAll(async () => {
    const mk = async (b: Record<string, unknown>) => { const r = await call("POST", "/customers", "office", b); expect(r.status, JSON.stringify(r.body)).toBe(200); return r.body.id as string; };
    ID.lou = await mk({ firstName: "Lou", lastName: "Lane", email: email("lou"), delivery: ["email"] });
    ID.max = await mk({ firstName: "Max", lastName: "Moss", email: email("max"), delivery: ["email"] });
    ID.nan = await mk({ firstName: "Nan", lastName: "Nash", email: email("nan"), delivery: ["email"] });
    office = (await pool.query("select id from employees where email = $1", [email("office")])).rows[0].id;
    await call("PUT", "/email-replies/settings", "owner", { on: true, forward: false, office: false, sent: false });
  });

  it("keeps an invoice email with the customer's emails as it went, with its links switched off", async () => {
    invoiceId = await invoiceFor("lou");
    sent.length = 0;
    expect((await call("POST", `/invoices/${invoiceId}/send`, "office", { via: ["email"] })).status).toBe(200);
    expect(sent).toHaveLength(1);
    const number = (await pool.query("select number from invoices where id = $1", [invoiceId])).rows[0].number;
    const [row] = await kept("lou");
    expect(row).toMatchObject({
      via: "invoice", status: "sent", about_type: "invoice", about_id: invoiceId, about_label: `Invoice ${number}`, by_id: office, to_address: email("lou"), to_name: "Lou Lane",
      from_email: email("frontdesk"), from_name: "Replies Co", subject: sent[0].subject, attached: `Invoice-${number}.pdf`, cc: null, in_reply_to_id: null,
    });
    expect(row.read_at).toBeTruthy();
    // What went had a link to pay with and an image that counts opens; the kept copy has neither.
    expect(sent[0].html).toMatch(/<a\b[^>]*href=/);
    expect(sent[0].html).toContain("/public/t/o/");
    expect(row.html).not.toMatch(/href\s*=/i);
    expect(row.html).not.toContain("/public/t/o/");
    expect(row.html).toContain("<a");
    // What was written, without the company's details under it. The PDF isn't kept a second time.
    expect(row.reply).toBeTruthy();
    expect(row.text).toContain("\n--\n");
    expect(row.reply).not.toContain("\n--\n");
    // The plain-text side had the link to pay spelled out; the kept copy says only that there was one.
    expect(sent[0].text).toContain(`${WEB_URL}/`);
    expect(row.text).not.toContain(`${WEB_URL}/`);
    expect(row.text).toContain("(link)");
    expect((await pool.query("select count(*)::int as n from customer_email_files where email_id = $1", [row.id])).rows[0].n).toBe(0);

    // In the conversation: what it is, who pressed Send, and the invoice a click away.
    const info = { kind: "invoice", what: `Invoice ${number}`, auto: false, link: { href: `/invoices/${invoiceId}`, label: "Open the invoice" }, attached: [`Invoice-${number}.pdf`] };
    expect(await thread("lou")).toMatchObject([{ id: row.id, out: true, to: "Lou Lane", by: "office Person", from: "office Person", status: "sent", canReply: false, how: null, sent: info }]);
    // In full: Crewdesk's own email, shown as sent.
    const e = (await call("GET", `/email-replies/${row.id}`, "office")).body;
    expect(e).toMatchObject({ direction: "out", ours: true, messageId: null, sent: info, cc: [], sentBy: "office Person", compose: null, files: [], customer: { id: ID.lou, name: "Lou Lane" } });
    expect(e.html).toBe(row.html);
    // On the timeline once, from the kept email (not a second "Invoice emailed" line).
    const items = await whole("lou");
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: "email", id: `out-${row.id}`, emailId: row.id, title: `Invoice ${number} emailed to Lou Lane`, by: "office Person", href: `/invoices/${invoiceId}`, hrefLabel: "Open the invoice" });
    expect(items[0].body).toContain(`📎 Invoice-${number}.pdf`);
    expect(items[0].canReply).toBeUndefined();
    // Somebody else's company can't read it.
    expect((await call("GET", `/email-replies/${row.id}`, "other")).status).toBe(404);
  });

  it("doesn't list a conversation, or move one up, for these alone", async () => {
    // Lou was only ever sent an invoice: not in the main list, and nothing is unread.
    const all = await list();
    expect(all.threads.some((t: any) => t.key === `c:${ID.lou}`)).toBe(false);
    expect((await call("GET", "/email-replies/count", "office")).body.unread).toBe(all.unread);
    // The list of what Crewdesk sent has him, saying what went last.
    const mine = (await list("filter=sent")).threads.find((t: any) => t.key === `c:${ID.lou}`);
    expect(mine).toMatchObject({ name: "Lou Lane", count: 1, unread: 0, customer: { id: ID.lou }, last: { out: true, sent: expect.stringMatching(/^Invoice \d+$/) } });
    // A search finds him all the same.
    expect((await list(`q=${encodeURIComponent("Lou Lane")}`)).threads.map((t: any) => t.key)).toEqual([`c:${ID.lou}`]);

    // Ann has a conversation already. An invoice joins it without moving it up or changing what the list shows of it.
    const before = (await list(`q=${encodeURIComponent("Ann Archer")}`)).threads.find((t: any) => t.key === `c:${ID.ann}`);
    expect(before).toBeTruthy();
    const top = (await list()).threads[0].key;
    await invoiceTo("ann");
    const after = (await list(`q=${encodeURIComponent("Ann Archer")}`)).threads.find((t: any) => t.key === `c:${ID.ann}`);
    expect(after).toMatchObject({ at: before.at, count: before.count + 1, unread: before.unread, last: { id: before.last.id, sent: null } });
    expect((await list()).threads[0].key).toBe(top);
    // Inside it, the invoice is there in its place: the newest email.
    expect((await thread("ann")).at(-1)).toMatchObject({ out: true, sent: { kind: "invoice" } });
    // And she's in the list of what was sent, by when the invoice went.
    expect((await list("filter=sent")).threads[0]).toMatchObject({ key: `c:${ID.ann}`, last: { out: true, sent: expect.stringMatching(/^Invoice \d+$/) } });
  });

  it("brings their answer in under it, which lists the conversation", async () => {
    const m = await invoiceTo("max");
    const id = `sent-${suffix}-1`;
    expect(await post({ MessageID: id, From: email("max"), FromFull: { Email: email("max"), Name: "Max Moss" }, MailboxHash: codeIn(m.replyTo), Subject: `Re: ${m.subject}`, StrippedTextReply: "Can I pay this in two parts?", TextBody: "Can I pay this in two parts?" })).toBe(200);
    const row = await rowFor(id);
    expect(row).toMatchObject({ customer_id: ID.max, matched_by: "code", status: "received" });
    const t = await thread("max");
    expect(t.map((e: any) => [e.out, !!e.sent])).toEqual([[true, true], [false, false]]);
    expect(t[1]).toMatchObject({ id: row.id, canReply: true, answers: { subject: m.subject } });
    // Now he's in the main list, by his own email.
    const mine = (await list()).threads.find((x: any) => x.key === `c:${ID.max}`);
    expect(mine).toMatchObject({ count: 2, unread: 1, last: { id: row.id, out: false, sent: null } });
  });

  it("says so when it went on its own, and who else got a copy", async () => {
    await pool.query("insert into customer_contacts (company_id, customer_id, name, email, gets_invoices) values ($1, $2, 'Ned Nash', $3, true)", [ID.company, ID.nan, email("ned")]);
    const id = await invoiceFor("nan");
    sent.length = 0;
    // The way the nightly auto-send does it: nobody pressed Send.
    await sendInvoice(ID.company, id, { via: ["email"] }, null, { auto: true });
    expect(sent).toHaveLength(1);
    expect(sent[0].cc).toEqual([email("ned")]);
    const [row] = await kept("nan");
    expect(row).toMatchObject({ via: "invoice", by_id: null, cc: email("ned"), about_id: id });
    expect((await thread("nan"))[0]).toMatchObject({ out: true, by: null, from: "Replies Co", sent: { kind: "invoice", auto: true } });
    expect((await whole("nan"))[0]).toMatchObject({ by: "Sent automatically", emailId: row.id });
    const e = (await call("GET", `/email-replies/${row.id}`, "office")).body;
    expect(e).toMatchObject({ cc: [email("ned")], sent: { auto: true } });
    // Sent again by a person: both emails are in the conversation, and the timeline still has no second line for the invoice.
    expect((await call("POST", `/invoices/${id}/send`, "office", { via: ["email"] })).status).toBe(200);
    expect((await thread("nan")).map((x: any) => x.sent?.auto)).toEqual([true, false]);
    expect((await whole("nan")).filter((i) => i.id.startsWith("inv-"))).toEqual([]);
    expect(await whole("nan")).toHaveLength(2);
  });

  it("keeps an estimate email, and the reminders about it", async () => {
    const made = await call("POST", "/estimates", "office", { customerId: ID.lou, title: "Aeration", lines: [{ description: "Core aeration", quantity: 1, unitPriceCents: 9500 }] });
    expect(made.status, JSON.stringify(made.body)).toBe(200);
    sent.length = 0;
    const r = await call("POST", `/estimates/${made.body.id}/send`, "office", { via: ["email"] });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(sent).toHaveLength(1);
    const number = (await pool.query("select number from estimates where id = $1", [made.body.id])).rows[0].number;
    const est = (await kept("lou")).at(-1);
    expect(est).toMatchObject({ via: "estimate", about_type: "estimate", about_id: made.body.id, about_label: `Estimate ${number}`, by_id: office, attached: `Estimate-${number}.pdf` });
    expect(est.html).not.toMatch(/href\s*=/i);
    expect((await thread("lou")).at(-1)).toMatchObject({ id: est.id, by: "office Person", sent: { kind: "estimate", what: `Estimate ${number}`, auto: false, link: { href: `/estimates/${made.body.id}`, label: "Open the estimate" } } });
    // Looking at the kept copy isn't the customer looking at the estimate.
    await call("GET", `/email-replies/${est.id}`, "office");
    expect((await pool.query("select viewed_at from estimates where id = $1", [made.body.id])).rows[0].viewed_at).toBeNull();

    // A reminder, sent by Crewdesk on its own a few days on.
    await pool.query("update estimates set sent_at = now() - interval '4 days' where id = $1", [made.body.id]);
    await call("PUT", "/invoices/settings/estimates", "owner", { estimateReminders: { enabled: true, firstAfterDays: 3, everyDays: 7, max: 2 } });
    sent.length = 0;
    expect(await runEstimateReminders()).toBeGreaterThanOrEqual(1);
    await call("PUT", "/invoices/settings/estimates", "owner", { estimateReminders: { enabled: false, firstAfterDays: 3, everyDays: 7, max: 2 } });
    expect(sent.filter((m) => m.to === email("lou"))).toHaveLength(1);
    const reminder = (await kept("lou")).at(-1);
    expect(reminder).toMatchObject({ via: "estimate-reminder", about_type: "estimate", about_id: made.body.id, by_id: null, attached: null });
    expect((await thread("lou")).at(-1)).toMatchObject({ id: reminder.id, by: null, sent: { kind: "estimate-reminder", what: `Reminder about Estimate ${number}`, auto: true, link: { href: `/estimates/${made.body.id}` }, attached: [] } });
    const item = (await whole("lou")).find((i) => i.emailId === reminder.id);
    expect(item).toMatchObject({ title: `Reminder about Estimate ${number} emailed to Lou Lane`, by: "Sent automatically", hrefLabel: "Open the estimate" });
  });

  it("keeps an automation's email and a visit notice", async () => {
    sent.length = 0;
    // What an automation does: a template, sent to the customer, named after the automation.
    await sendTemplateEmail({ companyId: ID.company, template: { id: null, subject: "See you tomorrow", body: "<p>Hello [CUSTOMER_FIRST_NAME], we'll be out tomorrow.</p>" }, to: email("lou"), ctx: { customerId: ID.lou }, keep: { kind: "automation", label: "Day-before reminder" } });
    expect(sent).toHaveLength(1);
    expect(sent[0].html).toMatch(/href="[^"]*\/unsubscribe\?customer=/);
    const auto = (await kept("lou")).at(-1);
    expect(auto).toMatchObject({ via: "automation", about_type: null, about_id: null, about_label: "Day-before reminder", by_id: null, subject: "See you tomorrow" });
    // The unsubscribe link is the customer's to press: it's off in the copy like every other link.
    expect(auto.html).toContain("Unsubscribe");
    expect(auto.html).not.toMatch(/href\s*=/i);
    expect(auto.text).toContain("Unsubscribe: (link taken out of this copy)");
    expect((await thread("lou")).at(-1)).toMatchObject({ id: auto.id, sent: { kind: "automation", what: "Day-before reminder", auto: true, link: null } });

    // A notice about a visit, the way the customer asked to hear (by email), sent when someone schedules it:
    // the company's "Reschedule" template, filled in from the work order.
    sent.length = 0;
    const visitId = randomUUID();
    await pool.query(`insert into visits (id, company_id, customer_id, number, title, date, status) values ($1, $2, $3, 990001, 'Lawn Treatment', '2026-12-22', 'open')`, [visitId, ID.company, ID.lou]);
    const teller = visitTeller(ID.company, office);
    await teller.tell("email", { id: ID.lou, name: "Lou Lane" }, { change: "scheduled", visitId });
    expect(sent).toHaveLength(1);
    expect(sent[0].text).toContain("We're scheduled for lawn treatment");
    const visit = (await kept("lou")).at(-1);
    expect(visit).toMatchObject({ via: "visit", by_id: office, about_type: "visit", about_id: visitId });
    expect(visit.subject).toMatch(/your lawn treatment is scheduled for Tuesday, December 22, 2026$/);
    expect((await thread("lou")).at(-1)).toMatchObject({ id: visit.id, by: "office Person", sent: { kind: "visit", auto: false, link: { href: `/visits/${visitId}` } } });
    await pool.query(`delete from visits where id = $1`, [visitId]);
  });

  it("keeps receipts and notices the same way, each called what it is", async () => {
    const visitId = randomUUID();
    const invoice = { type: "invoice" as const, id: invoiceId };
    const toInvoice = { href: `/invoices/${invoiceId}`, label: "Open the invoice" };
    const toWorkOrder = { href: `/visits/${visitId}`, label: "Open the work order" };
    const cases: [SentEmailKeep, string, { href: string; label: string } | null][] = [
      [{ kind: "receipt", about: invoice, label: "Invoice 1042" }, "Receipt for Invoice 1042", toInvoice],
      [{ kind: "receipt", about: invoice, label: "Invoices 1042 and 1043" }, "Receipt for Invoices 1042 and 1043", toInvoice],
      [{ kind: "receipt", label: "Prepayment PP-7" }, "Receipt for Prepayment PP-7", null],
      [{ kind: "receipt" }, "Receipt for a payment", null],
      [{ kind: "refund", about: invoice, label: "Invoice 1042" }, "Refund notice for Invoice 1042", toInvoice],
      [{ kind: "refund", label: "Prepayment PP-7" }, "Refund notice for Prepayment PP-7", null],
      [{ kind: "late-fee", about: invoice, label: "Invoice 1042" }, "Late fee notice for Invoice 1042", toInvoice],
      [{ kind: "prepay-link", byId: office, label: "Prepayment PP-7" }, "Pay link for Prepayment PP-7", null],
      [{ kind: "application", about: { type: "visit", id: visitId } }, "Application notice", toWorkOrder],
      [{ kind: "visit-form", byId: office, about: { type: "visit", id: visitId }, label: "Condition check" }, "Visit form (Condition check)", toWorkOrder],
    ];
    const listed = (await list()).threads.map((t: any) => t.key);
    const unread = (await call("GET", "/email-replies/count", "office")).body.unread;
    for (const [keep, what, link] of cases) {
      sent.length = 0;
      await emailTransport()!.send({
        to: email("max"), subject: `About: ${what}`, text: `Hello Max.\n\nPay here: ${WEB_URL}/pay/abc123`, html: `<p>Hello Max.</p><p><a href="${WEB_URL}/pay/abc123">Pay online</a></p>`,
        fromName: "Replies Co", attachments: keep.kind === "visit-form" ? [{ filename: "Condition-check-WO-12.pdf", content: Buffer.from("%PDF-1.4"), contentType: "application/pdf" }] : undefined,
        track: { companyId: ID.company, customerId: ID.max, keep },
      });
      expect(sent).toHaveLength(1);
      const row = (await kept("max")).at(-1);
      expect(row).toMatchObject({ via: keep.kind, status: "sent", subject: `About: ${what}`, by_id: keep.byId ?? null, about_label: keep.label ?? null, about_type: keep.about?.type ?? null, about_id: keep.about?.id ?? null });
      // The link to pay is the customer's: it's off in the kept copy, like an invoice's.
      expect(row.html).not.toMatch(/href\s*=/i);
      expect(row.text).toContain("Pay here: (link)");
      const attached = keep.kind === "visit-form" ? ["Condition-check-WO-12.pdf"] : [];
      expect((await thread("max")).find((x) => x.id === row.id)).toMatchObject({ out: true, to: "Max Moss", by: keep.byId ? "office Person" : null, canReply: false, sent: { kind: keep.kind, what, auto: !keep.byId, link, attached } });
      expect((await call("GET", `/email-replies/${row.id}`, "office")).body).toMatchObject({ ours: true, sent: { what, link, attached }, files: [] });
      expect((await whole("max")).find((i) => i.emailId === row.id)).toMatchObject({ title: `${what} emailed to Max Moss`, by: keep.byId ? "office Person" : "Sent automatically", href: link?.href ?? null });
      // The list of what Crewdesk sent says what went last.
      expect((await list("filter=sent")).threads[0]).toMatchObject({ key: `c:${ID.max}`, last: { out: true, sent: what } });
    }
    // Like invoices, they don't list a conversation, move one up or count as unread.
    expect((await list()).threads.map((t: any) => t.key)).toEqual(listed);
    expect((await call("GET", "/email-replies/count", "office")).body.unread).toBe(unread);
  });

  it("keeps nothing of one that didn't go, one of many alike, or one to the staff", async () => {
    const n = (await kept("lou")).length;
    const tpl = { id: null, subject: "Spring offer", body: "<p>Hello [CUSTOMER_FIRST_NAME].</p>" };
    // Didn't go.
    setEmailTransport({ send: async () => { throw new Error("Mailbox full"); } });
    await expect(sendTemplateEmail({ companyId: ID.company, template: tpl, to: email("lou"), ctx: { customerId: ID.lou }, keep: { kind: "automation", label: "Spring" } })).rejects.toThrow("Mailbox full");
    setEmailTransport({ send: async (m) => { sent.push(m); } });
    // One of many alike (a prepay offer's estimate), and one to the staff about a customer.
    sent.length = 0;
    await sendTemplateEmail({ companyId: ID.company, template: tpl, to: email("lou"), ctx: { customerId: ID.lou }, bulk: true, keep: { kind: "estimate" } });
    await sendTemplateEmail({ companyId: ID.company, template: tpl, to: email("office"), ctx: { customerId: ID.lou }, internal: true, keep: { kind: "automation", label: "Spring" } });
    // And one nobody asked to keep.
    await sendTemplateEmail({ companyId: ID.company, template: tpl, to: email("lou"), ctx: { customerId: ID.lou } });
    expect(sent).toHaveLength(3);
    expect(await kept("lou")).toHaveLength(n);
  });

  it("is kept whether or not replies come into Crewdesk", async () => {
    await call("PUT", "/email-replies/settings", "owner", { on: false, office: false, sent: false });
    const n = (await kept("lou")).length;
    const m = await invoiceTo("lou");
    expect(m.replyTo).toBe(email("frontdesk"));
    expect(await kept("lou")).toHaveLength(n + 1);
    await call("PUT", "/email-replies/settings", "owner", { on: true });
  });
});
