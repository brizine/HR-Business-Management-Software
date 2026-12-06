/**
 * Statements: a customer's unpaid invoices on one page (oldest first, how late each is, what it comes to), as a PDF
 * for the office and the customer, and emailed with a link to pay.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { eq, sql } from "drizzle-orm";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { invoices } from "../src/db/schema";
import { setEmailTransport, type EmailMessage } from "../src/lib/channels";
import { flushNotifications, setPushTransport } from "../src/lib/notify";
import { statementFor, statementPdf } from "../src/lib/statements";
import { companyToday } from "../src/lib/payRates";
import { invoiceLayoutFor } from "../src/lib/invoiceLayouts";
import { recordOps } from "./pdfOps";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@statements.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};
const sent: EmailMessage[] = [];
let companyId = "";

async function call(method: string, url: string, who: string | null, payload?: unknown, cookie?: string) {
  const headers: Record<string, string> = who ? { authorization: `Bearer ${T[who]}` } : {};
  if (cookie) headers["x-crewdesk-client"] = "web";
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers, cookies: cookie ? { crewdesk_portal: cookie } : undefined });
  let body: any = null;
  try { body = res.json(); } catch { body = res.rawPayload; }
  return { status: res.statusCode, body, headers: res.headers, cookies: res.cookies };
}
/** Today where the company is, and a day so many days from it. */
let today = "";
const day = (offset: number) => new Date(Date.parse(`${today}T12:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);

/** A sent invoice for a customer, due `dueIn` days from today (negative: late). */
async function sentInvoice(customerId: string, propertyId: string | null, cents: number, dueIn: number) {
  const made = await call("POST", "/invoices", "office", { customerId, ...(propertyId ? { propertyId } : {}), lines: [{ description: "Weed control", quantity: 1, unitPriceCents: cents }] });
  expect(made.status, JSON.stringify(made.body)).toBe(200);
  const s = await call("POST", `/invoices/${made.body.id}/send`, "office", { via: ["paper"] });
  expect(s.status, JSON.stringify(s.body)).toBe(200);
  // The dates are set straight on the row: what matters here is how late it is today.
  await db.update(invoices).set({ issueDate: day(dueIn - 30), dueDate: day(dueIn) }).where(eq(invoices.id, made.body.id));
  return { id: made.body.id as string, number: s.body.number as number };
}

beforeAll(async () => {
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  setEmailTransport({ send: async (m) => { sent.push(m); } });
  app = await buildApp({ logger: false });
  const signup = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Statement Co", firstName: "Sam", lastName: "Owner", email: email("owner"), password: "password123" } })).json();
  T.owner = signup.token;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  for (const [who, role] of [["office", "manager"], ["tech", "employee"]] as const) {
    await call("POST", "/employees", "owner", { firstName: who, lastName: "Person", email: email(who), password: "password123", role });
    T[who] = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email(who), password: "password123" } })).json().token;
  }
  companyId = (await call("GET", "/company", "owner")).body.id;
  today = await companyToday(companyId);
  await call("PUT", "/company", "owner", { name: "Statement Co", phone: "4055550199", addressLine1: "1 Main St", city: "Norman", state: "OK", zip: "73069" });
  for (const [key, first, last] of [["ann", "Ann", "Apple"], ["bo", "Bo", "Birch"], ["cy", "Cy", "Cedar"]] as const) {
    const c = await call("POST", "/customers", "office", {
      kind: "residential", firstName: first, lastName: last, email: email(key), delivery: ["email"],
      property: { street: `${key.length}0 Oak St`, city: "Norman", state: "OK", zip: "73069" },
    });
    expect(c.status, JSON.stringify(c.body)).toBe(200);
    ID[key] = c.body.id;
    ID[`${key}Prop`] = (await call("GET", `/customers/${c.body.id}`, "office")).body.properties[0]?.id;
  }
});

afterAll(async () => {
  setEmailTransport(null);
  await app.close();
  await flushNotifications();
  await pool.end();
});

describe("statements", () => {
  it("lists what's still owed, oldest first, with how late each is and what it comes to", async () => {
    const late = await sentInvoice(ID.ann, ID.annProp, 4500, -45);
    const later = await sentInvoice(ID.ann, ID.annProp, 8000, -3);
    const notDue = await sentInvoice(ID.ann, null, 6000, 12);
    // A draft and a paid one aren't on it.
    await call("POST", "/invoices", "office", { customerId: ID.ann, lines: [{ description: "Draft", quantity: 1, unitPriceCents: 9900 }] });
    const paid = await sentInvoice(ID.ann, ID.annProp, 3000, -10);
    expect((await call("POST", `/invoices/${paid.id}/payments`, "office", { amountCents: 3000, method: "check", reference: "1201" })).status).toBe(200);
    // Part of one is paid.
    expect((await call("POST", `/invoices/${later.id}/payments`, "office", { amountCents: 2500, method: "cash" })).status).toBe(200);

    const r = await call("GET", `/statements/${ID.ann}`, "office");
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const st = r.body;
    expect(st.date).toBe(today);
    expect(st.customer).toMatchObject({ id: ID.ann, name: "Ann Apple", email: email("ann"), copies: [] });
    expect(st.customer.billTo[0]).toMatch(/Oak St/);
    expect(st.invoices.map((i: any) => i.number)).toEqual([late.number, later.number, notDue.number]);
    expect(st.invoices[0]).toMatchObject({ totalCents: 4500, paidCents: 0, balanceCents: 4500, pendingCents: 0, daysLate: 45 });
    expect(st.invoices[0].serviceAddress).toMatch(/Oak St/);
    expect(st.invoices[1]).toMatchObject({ totalCents: 8000, paidCents: 2500, balanceCents: 5500, daysLate: 3 });
    expect(st.invoices[2]).toMatchObject({ balanceCents: 6000, daysLate: 0, serviceAddress: null });
    expect(st).toMatchObject({ totalDueCents: 16000, overdueCents: 10000, pendingCents: 0, creditCents: 0, prepaidCents: 0, payOnline: null });
    expect(st.aging).toEqual({ current: 6000, d30: 5500, d60: 4500, d90: 0, over: 0 });

    // Managers in Customers & billing only.
    expect((await call("GET", `/statements/${ID.ann}`, "tech")).status).toBe(403);
    expect((await call("GET", `/statements/${ID.ann}/pdf`, "tech")).status).toBe(403);
    expect((await call("GET", "/statements/00000000-0000-4000-8000-000000000000", "office")).status).toBe(404);
    expect((await call("GET", "/statements/not-an-id", "office")).status).toBe(404);
  });

  it("credit that hasn't been used shows on it", async () => {
    // Bo owes nothing, so the credit has no invoice to go on yet.
    const c = await call("POST", "/credits", "office", { customerId: ID.bo, amountCents: 1500, reason: "goodwill", description: "Missed a strip" });
    expect(c.status, JSON.stringify(c.body)).toBe(200);
    expect((await call("GET", `/statements/${ID.bo}`, "office")).body).toMatchObject({ creditCents: 1500, totalDueCents: 0, invoices: [] });
  });

  it("is a PDF with every unpaid invoice, the total, the aging line and how to pay", async () => {
    const pdf = await call("GET", `/statements/${ID.ann}/pdf`, "office");
    expect(pdf.status).toBe(200);
    expect(pdf.headers["content-type"]).toBe("application/pdf");
    expect(String(pdf.headers["content-disposition"])).toMatch(/Statement-\d+-\d{4}-\d{2}-\d{2}\.pdf/);
    expect((pdf.body as Buffer).subarray(0, 5).toString()).toBe("%PDF-");

    const st = { ...(await statementFor(companyId, ID.ann)), creditCents: 1500, prepaidCents: 2000 };
    const lay = await invoiceLayoutFor(companyId);
    const ops = await recordOps((doc) => statementPdf({ name: "Statement Co", phone: "(405) 555-0199", addressLine1: "1 Main St", city: "Norman", state: "OK", zip: "73069" }, st, lay).then(() => doc));
    const words = ops.filter((o) => o.includes(" text ")).map((o) => JSON.parse(o.match(/text ("(?:[^"\\]|\\.)*")/)![1]) as string);
    expect(words).toContain("STATEMENT");
    expect(words).toContain("Ann Apple");
    expect(words).toContain("$160.00");
    for (const i of st.invoices) expect(words).toContain(String(i.number));
    expect(words).toContain("45 days past due");
    expect(words).toContain("3 days past due");
    expect(words).toEqual(expect.arrayContaining(["Not yet due", "1 to 30 days late", "31 to 60 days late", "61 to 90 days late", "Over 90 days late", "$60.00", "$55.00", "$45.00"]));
    expect(words).toContain("Credit on your account, not used yet: $15.00");
    expect(words).toContain("Prepaid for coming services: $20.00");
    expect(words.some((w) => /To pay by check, make it out to Statement Co/.test(w))).toBe(true);
    // Online payments aren't set up here, so it doesn't say to pay online.
    expect(words.some((w) => /Pay online/.test(w))).toBe(false);
    expect(ops.every((o) => o.startsWith("p1 "))).toBe(true);
  });

  it("runs onto more pages when there are many invoices", async () => {
    const st = await statementFor(companyId, ID.ann);
    const many = { ...st, invoices: Array.from({ length: 70 }, (_, i) => ({ ...st.invoices[i % 3], number: 5000 + i })) };
    const lay = await invoiceLayoutFor(companyId);
    const ops = await recordOps((doc) => statementPdf({ name: "Statement Co" }, many, lay).then(() => doc));
    const pages = new Set(ops.map((o) => o.split(" ")[0]));
    expect(pages.size).toBeGreaterThan(1);
    expect(ops.some((o) => o.startsWith("p2 ") && o.includes("continued"))).toBe(true);
    expect(ops.some((o) => o.includes('"5069"'))).toBe(true);
  });

  it("emails it to the bill to email with the PDF and a link to pay, and keeps it with their emails", async () => {
    sent.length = 0;
    const r = await call("POST", `/statements/${ID.ann}/send`, "office", { message: "Thanks for a great season." });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toEqual({ sentTo: [email("ann")], totalDueCents: 16000 });
    expect(sent).toHaveLength(1);
    const m = sent[0];
    expect(m.to).toBe(email("ann"));
    expect(m.subject).toBe("Your statement from Statement Co");
    expect(m.html).toContain("$160.00");
    expect(m.html).toContain("Thanks for a great season.");
    // No online payments here: the link is the portal's.
    expect(m.html).toMatch(/\/portal\?c=/);
    expect(m.attachments).toHaveLength(1);
    expect(m.attachments![0].filename).toMatch(/^Statement-\d+-\d{4}-\d{2}-\d{2}\.pdf$/);
    expect(m.attachments![0].content.subarray(0, 5).toString()).toBe("%PDF-");
    const kept = (await pool.query("select via, about_label, by_id, to_address from customer_emails where customer_id = $1 order by created_at desc limit 1", [ID.ann])).rows[0];
    expect(kept).toMatchObject({ via: "statement", about_label: "Statement: $160.00 due", to_address: email("ann") });
    expect(kept.by_id).toBeTruthy();
    // The oldest unpaid invoice's pay link is good for another 30 days.
    const [oldest] = await db.select().from(invoices).where(eq(invoices.id, (await statementFor(companyId, ID.ann)).invoices[0].id));
    expect(oldest.payToken).toBeTruthy();
    expect(oldest.payTokenExpiresAt!.getTime()).toBeGreaterThan(Date.now() + 29 * 86_400_000);

    // Another address can be typed in; a bill to email is where it goes otherwise.
    sent.length = 0;
    expect((await call("POST", `/statements/${ID.ann}/send`, "office", { emailTo: "books@example.com" })).body.sentTo).toEqual(["books@example.com"]);
    expect(sent[0].to).toBe("books@example.com");
    expect((await call("POST", `/statements/${ID.ann}/send`, "office", { emailTo: "not an address" })).status).toBe(400);
    expect((await call("POST", `/statements/${ID.ann}/send`, "tech", {})).status).toBe(403);
  });

  it("says so when there's nothing owed or nowhere to send it", async () => {
    // Bo owes nothing: the page and the PDF still open (the PDF says so), and there's nothing to email.
    const st = (await call("GET", `/statements/${ID.bo}`, "office")).body;
    expect(st).toMatchObject({ invoices: [], totalDueCents: 0, overdueCents: 0 });
    expect((await call("GET", `/statements/${ID.bo}/pdf`, "office")).status).toBe(200);
    const lay = await invoiceLayoutFor(companyId);
    const ops = await recordOps(async (doc) => { await statementPdf({ name: "Statement Co" }, await statementFor(companyId, ID.bo), lay); return doc; });
    expect(ops.some((o) => /Nothing is owed as of/.test(o))).toBe(true);
    expect(ops.some((o) => /Not yet due|To pay by check/.test(o))).toBe(false);
    const none = await call("POST", `/statements/${ID.bo}/send`, "office", {});
    expect(none.status).toBe(400);
    expect(none.body.error).toMatch(/owes nothing/);
    // Cy owes something and has no email address.
    await sentInvoice(ID.cy, ID.cyProp, 5000, 5);
    await db.execute(sql`update customers set email = null, billing_email = null where id = ${ID.cy}`);
    const nowhere = await call("POST", `/statements/${ID.cy}/send`, "office", {});
    expect(nowhere.status).toBe(400);
    expect(nowhere.body.error).toMatch(/no email address/);
    sent.length = 0;
    expect((await call("POST", `/statements/${ID.cy}/send`, "office", { emailTo: "cy@example.com" })).status).toBe(200);
    expect(sent[0].to).toBe("cy@example.com");
  });

  it("lets the customer download theirs from the portal, and nobody else's", async () => {
    sent.length = 0;
    await db.execute(sql`delete from portal_codes where email = ${email("ann")}`);
    expect((await call("POST", "/portal/start", null, { email: email("ann"), companyId })).status).toBe(200);
    const code = sent.find((m) => m.to === email("ann"))!.subject.match(/^(\d{6}) is your/)![1];
    const v = await call("POST", "/portal/verify", null, { email: email("ann"), code, companyId });
    const cookie = v.cookies.find((c) => c.name === "crewdesk_portal")!.value;
    const mine = await call("GET", "/portal/statement/pdf", null, undefined, cookie);
    expect(mine.status).toBe(200);
    expect(mine.headers["content-type"]).toBe("application/pdf");
    expect((await call("GET", `/portal/statement/pdf?customerId=${ID.ann}`, null, undefined, cookie)).status).toBe(200);
    expect((await call("GET", `/portal/statement/pdf?customerId=${ID.cy}`, null, undefined, cookie)).status).toBe(404);
    expect((await call("GET", "/portal/statement/pdf", null)).status).toBe(401);
  });
});
