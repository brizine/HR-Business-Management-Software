/**
 * Door hanger bills: for a customer the bill can't be sent to (no cell phone to text, no email), the bill for the day's
 * service prints with the morning's route sheets, after their tech's sheet, to leave on the door. It's printed before
 * the work is done or invoiced, so it shows the work order's number, and it comes to what the invoice made afterwards
 * does. That invoice then counts as delivered at the door and isn't mailed. Nobody whose bill goes elsewhere (a bill-to
 * living somewhere else) gets one. A prepaid customer does (it's the record the work was done), showing their
 * prepayment paying it.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { customers, invoices, prepayments, visits } from "../src/db/schema";
import { runAutoSend } from "../src/lib/billingJobs";
import { flushNotifications, setPushTransport } from "../src/lib/notify";
import { recordOps } from "./pdfOps";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@doorbills.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};
let today = "", companyId = "";
const C: { id: string; prop: string; name: string }[] = [];

async function call(method: string, url: string, who: string | null, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: who ? { authorization: `Bearer ${T[who]}` } : {} });
  let body: any = null;
  try { body = res.json(); } catch { body = res.body; }
  return { status: res.statusCode, body, headers: res.headers };
}
const ok = async (method: string, url: string, who: string, payload?: unknown) => { const r = await call(method, url, who, payload); expect(r.status, `${method} ${url}: ${JSON.stringify(r.body).slice(0, 300)}`).toBe(200); return r.body; };
const wo = async (c: { id: string; prop: string }, title: string, cents = 4500) => (await ok("POST", "/visits", "owner", {
  title, customerId: c.id, propertyId: c.prop, date: today, assigneeIds: [ID.ann],
  lines: [{ serviceTypeId: ID.fert, description: "Fertilizer round", quantity: 1, unitPriceCents: cents }],
})).id as string;
/** The words drawn on each page of a PDF the call makes. */
async function pdfWords(url: string, who = "owner") {
  let status = 0;
  const ops = await recordOps(async () => { status = (await call("GET", url, who)).status; });
  const words = ops.filter((o) => / text /.test(o)).map((o) => [o.split(" ")[0], JSON.parse(o.slice(o.indexOf('"'), o.lastIndexOf('"') + 1)) as string] as const);
  return { status, on: (page: string) => words.filter(([p]) => p === page).map(([, w]) => w), pages: [...new Set(words.map(([p]) => p))] };
}

beforeAll(async () => {
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  app = await buildApp({ logger: false });
  const signup = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Door Co", firstName: "Dee", lastName: "Owner", email: email("owner"), password: "password123" } })).json();
  T.owner = signup.token; companyId = signup.company.id;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  ID.ann = (await ok("POST", "/employees", "owner", { firstName: "Ann", lastName: "Tech", email: email("ann"), password: "password123", role: "employee" })).id;
  T.ann = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email("ann"), password: "password123" } })).json().token;
  await ok("POST", "/crm/sample-customers", "owner", {});
  for (const row of (await ok("GET", "/customers?limit=50", "owner")).rows) {
    const full = await ok("GET", `/customers/${row.id}`, "owner");
    if (full.properties?.length) C.push({ id: row.id, prop: full.properties[0].id, name: row.name });
  }
  expect(C.length).toBeGreaterThanOrEqual(4);
  today = (await ok("GET", "/todos?limit=1", "owner")).today;
  ID.fert = (await ok("POST", "/service-types", "owner", { name: "Fertilizer", pricing: "flat", priceCents: 4500, incomeAccountCode: "4000" })).id;
  // C[0], C[1], C[2]: no cell phone and no email. C[1]'s bills go to an address elsewhere; C[2] has prepaid. C[3] has an email.
  const none = { phone: null, altPhone: null, email: null, billingEmail: null, billingStreet: null, billingCity: null, billingZip: null, delivery: ["paper"] };
  for (const c of C.slice(0, 3)) await db.update(customers).set(none).where(eq(customers.id, c.id));
  await db.update(customers).set({ billingStreet: "9 Faraway Ln", billingCity: "Tulsa", billingState: "OK", billingZip: "74101" }).where(eq(customers.id, C[1].id));
  await db.insert(prepayments).values({ companyId, number: 9001, customerId: C[2].id, description: "Season prepaid", coversCents: 20000, amountCents: 20000, status: "open", receivedOn: today } as never);
  await db.update(customers).set({ phone: null, altPhone: null, email: `c3-${suffix}@doorbills.test` }).where(eq(customers.id, C[3].id));
});

afterAll(async () => { await app.close(); await flushNotifications(); await pool.end(); });

describe("door hanger bills", () => {
  it("are listed with the day's route sheets for customers with no cell phone or email, and say who gets none and why", async () => {
    ID.door = await wo(C[0], "Round 3");
    ID.elsewhere = await wo(C[1], "Round 3");
    ID.prepaid = await wo(C[2], "Round 3");
    ID.emailed = await wo(C[3], "Round 3");
    const day = await ok("GET", `/visits/route-sheet?date=${today}`, "owner");
    expect(day.doorBills.bills).toHaveLength(2);
    expect(day.doorBills.bills).toEqual(expect.arrayContaining([
      expect.objectContaining({ visitId: ID.door, customerName: C[0].name, totalCents: 4500, prepaidCents: 0, dueCents: 4500, employeeIds: [ID.ann], printedAt: null, number: expect.stringMatching(/^WO-/) }),
      // Prepaid: printed all the same (it's the record the work was done), with their prepayment paying it.
      expect.objectContaining({ visitId: ID.prepaid, customerName: C[2].name, totalCents: 4500, prepaidCents: 4500, dueCents: 0 }),
    ]));
    expect(day.doorBills.skipped.map((s: any) => [s.visitId, s.reason])).toEqual([[ID.elsewhere, expect.stringContaining("9 Faraway Ln")]]);
    expect(day.doorBills.skipped.some((s: any) => s.visitId === ID.emailed)).toBe(false);
    // A tech's own sheet doesn't carry them.
    expect((await ok("GET", `/visits/route-sheet?date=${today}`, "ann")).doorBills).toBeUndefined();
  });

  it("print after their tech's route sheet, in the invoice layout with the work order's number, and are marked printed", async () => {
    const { status, on, pages } = await pdfWords(`/visits/route-sheet.pdf?date=${today}&doorBills=${ID.door},${ID.elsewhere}`);
    expect(status).toBe(200);
    expect(on("p1")).toEqual(expect.arrayContaining(["Route Sheet", "Ann Tech"]));
    // Ann's sheet, then the one bill (the bill-to who lives elsewhere gets theirs by mail, asked for or not).
    const bill = pages.find((p) => on(p).includes("Work order"))!;
    expect(bill).toBeDefined();
    const [v] = await db.select().from(visits).where(eq(visits.id, ID.door));
    expect(on(bill)).toEqual(expect.arrayContaining(["Work order", `WO-${v.number}`, C[0].name, "$45.00", "Left at your door on the day of your service."]));
    expect(pages.filter((p) => on(p).includes("Work order"))).toHaveLength(1);
    expect(v.doorBillPrintedAt).not.toBeNull();
    expect(v.doorBillCents).toBe(4500);
    // Its service page link is made now, for the QR code (it opens once the work is done).
    expect(v.summaryToken).toBeTruthy();
    expect((await call("GET", `/public/service/${v.summaryToken}`, null)).status).toBe(404);
    const [other] = await db.select().from(visits).where(eq(visits.id, ID.elsewhere));
    expect(other.doorBillPrintedAt).toBeNull();
    // Listed as printed now (so printing again doesn't tick it).
    expect((await ok("GET", `/visits/route-sheet?date=${today}`, "owner")).doorBills.bills.find((x: any) => x.visitId === ID.door).printedAt).toBeTruthy();
    // A prepaid customer's bill shows the prepayment paying it, and nothing to pay.
    const pre = await pdfWords(`/visits/route-sheet.pdf?date=${today}&doorBills=${ID.prepaid}`);
    const page = pre.pages.find((p) => pre.on(p).includes("Work order"))!;
    expect(pre.on(page)).toEqual(expect.arrayContaining(["Prepaid (PP-9001)", "-$45.00", "$0.00", "Paid from your prepayment: nothing to pay."]));
    // A tech can't print them.
    const tech = await pdfWords(`/visits/route-sheet.pdf?date=${today}&doorBills=${ID.door}`, "ann");
    expect(tech.pages.some((p) => tech.on(p).includes("Work order"))).toBe(false);
  });

  it("make the invoice afterwards count as delivered at the door, so the auto-send schedule doesn't mail it", async () => {
    await ok("POST", `/visits/${ID.door}/complete`, "ann", {});
    // Before it's invoiced, its page says the bill is coming.
    const [v] = await db.select().from(visits).where(eq(visits.id, ID.door));
    expect((await ok("GET", `/public/service/${v.summaryToken}`, "owner"))).toMatchObject({ billPending: true });
    // (The auto-send schedule leaves the sample customers alone: this one stands in for a real one.)
    await db.update(customers).set({ sample: false }).where(eq(customers.id, C[0].id));
    await ok("PUT", "/invoices/settings/auto-send", "owner", { enabled: true, hour: 0, invoiceWorkOrders: true, schedule: { frequency: "daily" } });
    await runAutoSend();
    const [after] = await db.select().from(visits).where(eq(visits.id, ID.door));
    const [inv] = await db.select().from(invoices).where(eq(invoices.id, after.invoiceId!));
    expect(inv.totalCents).toBe(4500);
    expect(inv.number).not.toBeNull();
    expect(inv.needsMailing).toBe(false);
    expect(inv.leftAtDoorOn).toBe(today);
    const shown = await ok("GET", `/invoices/${inv.id}`, "owner");
    expect(shown.doorBills).toMatchObject({ matches: true, workOrders: [{ number: `WO-${after.number}`, cents: 4500 }] });
    // Its page now shows the bill (no pay link here: online payments aren't set up in this company).
    expect(await ok("GET", `/public/service/${v.summaryToken}`, "owner")).toMatchObject({ bill: { number: inv.number, dueCents: 4500, payUrl: null } });
    // The work order's own button can't print it again now it's invoiced.
    expect((await call("GET", `/visits/${ID.door}/door-bill.pdf`, "owner")).body.error).toMatch(/on invoice/);
  });

  it("don't count when the work changed after printing: the invoice is mailed as before, and says why", async () => {
    ID.changed = await wo(C[0], "Round 4");
    const one = await pdfWords(`/visits/${ID.changed}/door-bill.pdf`);
    expect(one.status).toBe(200);
    expect(one.on("p1")).toEqual(expect.arrayContaining(["Work order", "$45.00"]));
    // The tech adds a service on site.
    const v = await ok("GET", `/visits/${ID.changed}`, "owner");
    await ok("PUT", `/visits/${ID.changed}`, "owner", { ...v, lines: [...v.lines, { serviceTypeId: ID.fert, description: "Grub control", quantity: 1, unitPriceCents: 3000 }] });
    await ok("POST", `/visits/${ID.changed}/complete`, "owner", {});
    const { invoiceId } = await ok("POST", `/visits/${ID.changed}/invoice`, "owner", {});
    expect((await ok("GET", `/invoices/${invoiceId}`, "owner")).doorBills).toMatchObject({ matches: false, workOrders: [{ cents: 4500 }] });
    await ok("POST", `/invoices/${invoiceId}/send`, "owner", { via: ["paper"] });
    const [inv] = await db.select().from(invoices).where(eq(invoices.id, invoiceId));
    expect(inv.needsMailing).toBe(true);
    expect(inv.leftAtDoorOn).toBeNull();
  });

  it("are the office's to print by hand from a work order, for anyone; a tech can't", async () => {
    ID.byHand = await wo(C[3], "Round 4");
    expect((await call("GET", `/visits/${ID.byHand}/door-bill.pdf`, "ann")).status).toBe(403);
    const one = await pdfWords(`/visits/${ID.byHand}/door-bill.pdf`);
    expect(one.status).toBe(200);
    expect(one.on("p1")).toEqual(expect.arrayContaining([C[3].name, "Work order"]));
    // Sent by hand as left on the door: delivered, nothing to mail.
    await ok("POST", `/visits/${ID.byHand}/complete`, "ann", {});
    const { invoiceId } = await ok("POST", `/visits/${ID.byHand}/invoice`, "owner", {});
    await ok("POST", `/invoices/${invoiceId}/send`, "owner", { via: ["door"] });
    const [inv] = await db.select().from(invoices).where(eq(invoices.id, invoiceId));
    expect(inv).toMatchObject({ needsMailing: false, leftAtDoorOn: today });
  });
});
