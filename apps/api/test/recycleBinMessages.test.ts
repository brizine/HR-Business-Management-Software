/**
 * The recycle bin, messages: a text conversation, emails deleted from the Trash and notes go there and come back.
 * Conversations and emails are the owner's to delete; a number's STOP outlives its conversation; a text that hadn't
 * gone is never kept; attachments stay in storage until the item is deleted for good.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app";
import { pool } from "../src/db";
import { setEmailTransport } from "../src/lib/channels";
import { flushNotifications, setPushTransport } from "../src/lib/notify";
import { storage } from "../src/lib/storage";
import { TEXT_QUEUE, receiveText, releaseScheduledTexts, runTextQueue, setTextingProvider } from "../src/lib/texting";

const suffix = Date.now();
const sent: { to: string; body: string }[] = [];
const GOOD = `bin-key-${suffix}`;
TEXT_QUEUE.gapMs = 0;
setTextingProvider({
  ready: true,
  async check(c) { if (c.key !== GOOD) throw new Error("Talkroute didn't accept that API key"); return { accountName: "Bin Messages (test)" }; },
  async numbers() { return [{ number: "+14055550399", label: "Office", canSend: true }]; },
  async send(_c, to, body) { sent.push({ to, body }); return { id: `binmsg_${suffix}_${sent.length}` }; },
  async inbound() { return []; },
});

let app: FastifyInstance;
const email = (n: string) => `${n}-${suffix}@binmsg.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};
let companyId = "";
let today = "";

async function call(method: string, url: string, who: string, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: { authorization: `Bearer ${T[who]}` } });
  let body: any = null;
  try { body = res.json(); } catch { body = res.rawPayload; }
  return { status: res.statusCode, body };
}
const bin = async (query = "") => (await call("GET", `/recycle-bin${query}`, "owner")).body as { items: any[]; total: number };
const restore = (id: string) => call("POST", `/recycle-bin/${id}/restore`, "owner", {});
const one = async <R = any>(sql: string, args: unknown[] = []) => (await pool.query(sql, args)).rows[0] as R;
const thread = async (id: string) => (await call("GET", `/texting/threads/${id}`, "owner")).body;
const listed = async (digits: string) => (await call("GET", `/texting/threads?q=${digits}`, "owner")).body.threads as any[];

beforeAll(async () => {
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  setEmailTransport({ send: async () => {} });
  app = await buildApp({ logger: false });
  const s = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Bin Messages Co", firstName: "Olive", lastName: "Owner", email: email("owner"), password: "password123" } })).json();
  T.owner = s.token; companyId = s.company.id;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  // The owner's deletes need deleting switched on (Settings → Recycle Bin); these tests are about the deletes themselves.
  await call("PUT", "/recycle-bin/deleting", "owner", { on: true, autoOff: "never" });
  await call("PUT", "/company", "owner", { name: "Bin Messages Co", addressLine1: "1 Main", city: "Norman", state: "OK", zip: "73069", email: "office@binmsg.test", timezone: "America/Chicago" });
  for (const [who, role] of [["admin", "admin"], ["mgr", "manager"], ["tech", "employee"]]) {
    ID[who] = (await call("POST", "/employees", "owner", { firstName: who, lastName: "Person", email: email(who), password: "password123", role })).body.id;
    T[who] = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email(who), password: "password123" } })).json().token;
  }
  expect((await call("PUT", "/texting/settings", "owner", { apiKey: GOOD, fromNumber: "405-555-0399" })).status).toBe(200);
  today = (await call("GET", "/todos?limit=1", "owner")).body.today;
  ID.cust = (await call("POST", "/customers", "owner", { firstName: "Ada", lastName: "Lee", phone: "(405) 555-0301", email: email("ada"), property: { street: "201 W Gray St", city: "Norman", zip: "73069", lawnSqFt: 10000 } })).body.id;
  ID.prop = (await call("GET", `/customers/${ID.cust}`, "owner")).body.properties[0].id;
});

afterAll(async () => {
  setTextingProvider(null);
  await flushNotifications();
  await app.close();
  await pool.end();
});

describe("the recycle bin: text conversations", () => {
  it("only the owner deletes a conversation; its texts, notes and pictures go to the bin as one item", async () => {
    expect((await call("POST", `/texting/customers/${ID.cust}`, "mgr", { body: "Hi Ada, we're out your way Tuesday." })).status).toBe(200);
    await receiveText(companyId, { id: `bin_in_${suffix}_1`, from: "+14055550301", body: "Great, the gate is open.", at: new Date() });
    ID.thread = (await listed("5550301"))[0].id;
    expect((await call("POST", `/texting/threads/${ID.thread}/note`, "mgr", { body: "Dog in the back yard." })).status).toBe(200);
    // A picture on one of its texts, kept in storage.
    const first = await one<{ id: string }>("select id from customer_texts where thread_id = $1 order by created_at limit 1", [ID.thread]);
    ID.media = `${companyId}/texts/${ID.thread}/bin-${suffix}.png`;
    await storage.put(ID.media, Buffer.from("picture-bytes"));
    await pool.query("insert into text_media (company_id, text_id, file_name, content_type, size_bytes, storage_key) values ($1, $2, 'weed.png', 'image/png', 13, $3)", [companyId, first.id, ID.media]);
    // One written to go next week: it must never be kept, or putting the conversation back later would send it.
    const later = await call("POST", `/texting/threads/${ID.thread}`, "mgr", { body: "See you next week.", sendAt: new Date(Date.now() + 7 * 86_400_000).toISOString() });
    expect(later.body.status).toBe("scheduled");
    const before = await thread(ID.thread);
    expect(before.texts.map((t: any) => t.status)).toEqual(expect.arrayContaining(["received", "note", "scheduled"]));

    for (const who of ["tech", "mgr", "admin"]) expect((await call("DELETE", `/texting/threads/${ID.thread}`, who)).status).toBe(403);
    expect((await call("DELETE", `/texting/threads/${ID.thread}`, "owner")).body).toEqual({ ok: true, texts: 3, dropped: 1 });

    expect(await listed("5550301")).toEqual([]);
    expect((await thread(ID.thread)).texts).toEqual([]);
    expect((await one<{ n: number }>("select count(*)::int as n from customer_texts where thread_id = $1", [ID.thread])).n).toBe(0);
    const [entry] = (await bin("?kind=text_thread")).items;
    expect(entry).toMatchObject({ kind: "text_thread", label: "Texts with Ada Lee ((405) 555-0301)", deletedBy: "Olive Owner" });
    expect(entry.detail).toMatch(/^2 texts and 1 note · /);
    // Its picture is still in storage: the item can be put back whole.
    expect((await storage.get(ID.media)).toString()).toBe("picture-bytes");
    ID.entry = entry.id;
  });

  it("put back, the conversation is as it was, and nothing is sent", async () => {
    const goneOut = sent.length;
    expect((await restore(ID.entry)).body).toMatchObject({ restored: true, kind: "text_thread" });
    const t = await thread(ID.thread);
    expect(t.texts.map((x: any) => [x.direction, x.body])).toEqual([["out", "Hi Ada, we're out your way Tuesday."], ["in", "Great, the gate is open."], ["note", "Dog in the back yard."]]);
    expect(t.texts[0].media).toHaveLength(1);
    expect((await listed("5550301"))[0]).toMatchObject({ id: ID.thread, name: "Ada Lee", last: { body: "Great, the gate is open.", direction: "in" } });
    expect((await bin("?kind=text_thread")).items).toEqual([]);
    await releaseScheduledTexts(new Date(Date.now() + 30 * 86_400_000));
    await runTextQueue();
    expect(sent.length).toBe(goneOut);
  });

  it("put back after a newer text, the old ones join it and the newest stays on the list", async () => {
    await call("DELETE", `/texting/threads/${ID.thread}`, "owner");
    const [entry] = (await bin("?kind=text_thread")).items;
    await receiveText(companyId, { id: `bin_in_${suffix}_2`, from: "+14055550301", body: "Are you still coming Tuesday?", at: new Date() });
    expect((await listed("5550301"))[0]).toMatchObject({ id: ID.thread, last: { body: "Are you still coming Tuesday?" }, unread: 1 });
    expect((await restore(entry.id)).status).toBe(200);
    const t = await thread(ID.thread);
    expect(t.texts.map((x: any) => x.body)).toEqual(["Hi Ada, we're out your way Tuesday.", "Great, the gate is open.", "Dog in the back yard.", "Are you still coming Tuesday?"]);
    expect((await listed("5550301"))[0].last.body).toBe("Are you still coming Tuesday?");
  });

  it("a number that replied STOP still can't be texted once its conversation is deleted", async () => {
    const t = (await call("POST", "/texting/threads/open", "mgr", { phone: "(405) 555-0377" })).body;
    expect((await call("POST", `/texting/threads/${t.id}`, "mgr", { body: "Hello from Bin Messages Co" })).status).toBe(200);
    await receiveText(companyId, { id: `bin_in_${suffix}_3`, from: "+14055550377", body: "STOP", at: new Date() });
    expect((await call("DELETE", `/texting/threads/${t.id}`, "owner")).status).toBe(200);
    expect(await listed("5550377")).toEqual([]);
    const again = (await call("POST", "/texting/threads/open", "mgr", { phone: "(405) 555-0377" })).body;
    expect(again.id).toBe(t.id);
    const tried = await call("POST", `/texting/threads/${again.id}`, "mgr", { body: "Are you there?" });
    expect(tried.body.error ?? tried.body.message).toMatch(/replied STOP/);
    expect(sent.filter((s) => s.to.endsWith("5550377")).map((s) => s.body)).toEqual(["Hello from Bin Messages Co"]);
  });

  it("deleted for good, its pictures leave storage", async () => {
    await call("DELETE", `/texting/threads/${ID.thread}`, "owner");
    const entry = (await bin("?kind=text_thread")).items.find((i) => /Ada Lee/.test(i.label));
    expect((await storage.get(ID.media)).length).toBeGreaterThan(0);
    expect((await call("POST", "/recycle-bin/purge", "owner", { ids: [entry.id] })).body).toEqual({ deleted: 1 });
    await expect(storage.get(ID.media)).rejects.toThrow();
  });
});

describe("the recycle bin: emails", () => {
  const mail = async (subject: string, o: { direction?: string; trashed?: boolean } = {}) => (await one<{ id: string }>(
    `insert into customer_emails (company_id, customer_id, direction, from_email, from_name, to_address, subject, text, status, trashed_at)
     values ($1, $2, $3, $4, 'Ada Lee', 'office@binmsg.test', $5, 'Body of the email', 'received', $6) returning id`,
    [companyId, ID.cust, o.direction ?? "in", email("ada"), subject, o.trashed === false ? null : new Date()])).id;
  const timeline = async () => ((await call("GET", `/customers/${ID.cust}/timeline?kinds=email`, "owner")).body as any[]).filter((i) => i.emailId);

  it("only the owner deletes an email from the Trash; it goes to the bin with its attachment and comes back", async () => {
    ID.mail = await mail("Question about my invoice");
    ID.file = `${companyId}/emails/${ID.mail}/bin-${suffix}.pdf`;
    await storage.put(ID.file, Buffer.from("attachment-bytes"));
    await pool.query("insert into customer_email_files (company_id, email_id, file_name, content_type, size_bytes, storage_key) values ($1, $2, 'invoice.pdf', 'application/pdf', 16, $3)", [companyId, ID.mail, ID.file]);
    // An answer to it stays behind, no longer linked.
    ID.answer = (await one<{ id: string }>(
      "insert into customer_emails (company_id, customer_id, direction, from_email, to_address, subject, text, status, in_reply_to_id) values ($1, $2, 'out', 'office@binmsg.test', $3, 'Re: Question about my invoice', 'Here you go', 'sent', $4) returning id",
      [companyId, ID.cust, email("ada"), ID.mail])).id;
    expect((await timeline()).some((i) => i.emailId === ID.mail)).toBe(true);

    for (const who of ["mgr", "admin"]) expect((await call("DELETE", `/email-replies/${ID.mail}`, who)).status).toBe(403);
    expect((await call("DELETE", `/email-replies/${ID.mail}`, "owner")).body).toEqual({ deleted: 1 });
    expect((await call("GET", `/email-replies/${ID.mail}`, "owner")).status).toBe(404);
    expect((await timeline()).some((i) => i.emailId === ID.mail)).toBe(false);
    expect((await call("GET", `/email-replies/${ID.answer}`, "owner")).body.inReplyTo).toBeNull();
    expect((await storage.get(ID.file)).toString()).toBe("attachment-bytes");

    const [entry] = (await bin("?kind=email")).items;
    expect(entry).toMatchObject({ kind: "email", label: "Email from Ada Lee: “Question about my invoice”", deletedBy: "Olive Owner", rows: 2 });
    expect((await restore(entry.id)).body).toMatchObject({ restored: true, kind: "email" });
    // Back in the Trash, on the timeline, with its attachment, and the answer linked to it again.
    const back = (await call("GET", `/email-replies/${ID.mail}`, "owner")).body;
    expect(back.trashed).not.toBeNull();
    expect(back.files.map((f: any) => f.name)).toEqual(["invoice.pdf"]);
    expect((await timeline()).some((i) => i.emailId === ID.mail)).toBe(true);
    expect((await one<{ r: string }>("select in_reply_to_id as r from customer_emails where id = $1", [ID.answer])).r).toBe(ID.mail);
  });

  it("an email that isn't in the Trash can't be deleted", async () => {
    const kept = await mail("Still in the inbox", { trashed: false });
    expect((await call("DELETE", `/email-replies/${kept}`, "owner")).status).toBe(400);
    expect((await call("GET", `/email-replies/${kept}`, "owner")).status).toBe(200);
  });

  it("deleted for good, the attachment leaves storage; a file something else still uses stays", async () => {
    expect((await call("DELETE", `/email-replies/${ID.mail}`, "owner")).body).toEqual({ deleted: 1 });
    // A second email whose attachment row points at a file that a live email also uses.
    const shared = `${companyId}/emails/shared-${suffix}.pdf`;
    await storage.put(shared, Buffer.from("shared-bytes"));
    const live = await mail("Keeps the shared file", { trashed: false });
    const going = await mail("Loses its row only");
    for (const id of [live, going]) await pool.query("insert into customer_email_files (company_id, email_id, file_name, content_type, size_bytes, storage_key) values ($1, $2, 'shared.pdf', 'application/pdf', 12, $3)", [companyId, id, shared]);
    expect((await call("DELETE", `/email-replies/${going}`, "owner")).body).toEqual({ deleted: 1 });

    expect((await call("POST", "/recycle-bin/purge", "mgr", { all: true, kind: "email" })).status).toBe(403);
    expect((await call("POST", "/recycle-bin/purge", "owner", { all: true, kind: "email" })).body).toEqual({ deleted: 2 });
    await expect(storage.get(ID.file)).rejects.toThrow();
    expect((await storage.get(shared)).toString()).toBe("shared-bytes");
    expect((await call("GET", `/email-replies/${ID.mail}`, "owner")).status).toBe(404);
  });
});

describe("the recycle bin: notes", () => {
  it("a customer's note goes to the bin, whoever may delete it, and comes back", async () => {
    const n = (await call("POST", `/customers/${ID.cust}/notes`, "mgr", { kind: "note", body: "Prefers a call before we come.\nGate code 4412." })).body;
    expect((await call("DELETE", `/customers/${ID.cust}/notes/${n.id}`, "mgr")).status).toBe(200);
    expect((await one<{ n: number }>("select count(*)::int as n from customer_notes where id = $1", [n.id])).n).toBe(0);
    const [entry] = (await bin("?kind=note")).items;
    expect(entry).toMatchObject({ kind: "note", label: "Note on Ada Lee: “Prefers a call before we come. Gate code 4412.”", deletedBy: "mgr Person" });
    expect(entry.detail).toMatch(/^Written by mgr Person on /);
    expect((await call("GET", "/recycle-bin", "mgr")).status).toBe(403);
    expect((await restore(entry.id)).status).toBe(200);
    expect((await one<{ body: string }>("select body from customer_notes where id = $1", [n.id])).body).toBe("Prefers a call before we come.\nGate code 4412.");
  });

  it("a to-do's note and a note for the tech go to the bin and come back", async () => {
    const todo = (await call("POST", "/todos", "mgr", { title: "Call the supplier", date: today })).body;
    const tn = (await call("POST", `/todos/${todo.id}/notes`, "mgr", { body: "Left a voicemail at 2." })).body;
    expect((await call("DELETE", `/todos/${todo.id}/notes/${tn.id}`, "mgr")).status).toBe(200);
    ID.fert = (await call("POST", "/service-types", "owner", { name: "Fertilizer", priceCents: 5000 })).body.id;
    const wo = (await call("POST", "/visits", "mgr", { title: "Fertilizer round", customerId: ID.cust, propertyId: ID.prop, scheduling: "single", date: today, lines: [{ serviceTypeId: ID.fert, description: "Fertilizer", quantity: 1, unitPriceCents: 5000 }] })).body;
    const made = (await call("POST", `/visits/${wo.id}/tech-notes`, "mgr", { body: "Skip the bed by the mailbox." })).body;
    const note = made.notes.find((x: any) => x.body === "Skip the bed by the mailbox.");
    expect((await call("DELETE", `/visits/${wo.id}/tech-notes/${note.id}`, "tech")).status).toBe(403);
    expect((await call("DELETE", `/visits/${wo.id}/tech-notes/${note.id}`, "mgr")).body.notes).toEqual([]);

    const items = (await bin("?kind=note")).items;
    const labels = items.map((i) => i.label);
    expect(labels).toContain("Note on the to-do “Call the supplier”: “Left a voicemail at 2.”");
    expect(labels).toContain(`Note for the tech on work order #${wo.number} (201 W Gray St): “Skip the bed by the mailbox.”`);
    for (const i of items) expect((await restore(i.id)).status).toBe(200);
    expect((await one<{ n: number }>("select count(*)::int as n from todo_notes where id = $1", [tn.id])).n).toBe(1);
    expect((await one<{ body: string }>("select body from tech_notes where id = $1", [note.id])).body).toBe("Skip the bed by the mailbox.");
  });

  it("an employee note goes to the bin without its words, and comes back", async () => {
    const notes = (await call("POST", `/employees/${ID.tech}/notes`, "admin", { body: "Asked about moving to the north route." })).body;
    const n = notes[0];
    expect((await call("DELETE", `/employees/${ID.tech}/notes/${n.id}`, "mgr")).status).toBe(403);
    expect((await call("DELETE", `/employees/${ID.tech}/notes/${n.id}`, "admin")).body).toEqual([]);
    expect((await call("DELETE", `/employees/${ID.tech}/notes/${n.id}`, "admin")).status).toBe(404);
    const entry = (await bin("?kind=note")).items.find((i) => i.label.startsWith("Employee note"));
    expect(entry).toMatchObject({ label: "Employee note on tech Person", deletedBy: "admin Person" });
    expect(JSON.stringify(entry)).not.toContain("north route");
    expect((await restore(entry.id)).status).toBe(200);
    expect((await call("GET", `/employees/${ID.tech}/notes`, "admin")).body.map((x: any) => x.body)).toEqual(["Asked about moving to the north route."]);
  });
});
