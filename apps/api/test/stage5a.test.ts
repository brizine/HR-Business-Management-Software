/**
 * Small fixes and paper: the notes for the tech carry over when a package is renewed; a company's own fields fill in
 * as merge tags in emails and texts; a property's page reaches its bill-to on any number or address; an estimate takes
 * a dollar discount and the bundle discount; an estimate sent on paper waits in the To mail pile and prints with a QR
 * code; and a printed invoice's QR code opens its own pay page.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { PDFDocument } from "pdf-lib";
import { DEFAULT_INVOICE_LAYOUT, customFieldTags, nextSeasonDate } from "@crewdesk/shared";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { customers, estimates, invoices, properties, techNotes } from "../src/db/schema";
import { invoicePdf } from "../src/lib/invoicePdf";
import { PAPER_PAY_LINK_DAYS, paperPayUrl } from "../src/lib/invoices";
import { setPushTransport } from "../src/lib/notify";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@stage5a.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};
let today = "";
const plus = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

async function call(method: string, url: string, who: string | null, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: who ? { authorization: `Bearer ${T[who]}` } : {} });
  let body: any = null;
  try { body = res.json(); } catch { body = res.rawPayload; }
  return { status: res.statusCode, body, type: String(res.headers["content-type"] ?? "") };
}
const ok = async (method: string, url: string, who: string | null, payload?: unknown) => { const r = await call(method, url, who, payload); expect(r.status, `${method} ${url}: ${JSON.stringify(r.body).slice(0, 400)}`).toBe(200); return r.body; };
const line = (serviceTypeId: string, description: string, cents: number, more: Record<string, unknown> = {}) => ({ serviceTypeId, description, quantity: 1, unitPriceCents: cents, ...more });
const estimate = (body: Record<string, unknown>) => ok("POST", "/estimates", "office", { customerId: ID.ann, propertyId: ID.annHome, ...body });

beforeAll(async () => {
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  app = await buildApp({ logger: false });
  T.owner = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Paper Co", firstName: "Pia", lastName: "Owner", email: email("owner"), password: "password123" } })).json().token;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  await ok("PUT", "/company", "owner", { name: "Paper Co", addressLine1: "1 Main", city: "Norman", state: "OK", zip: "73069", phone: "(405) 555-0911", email: "office@stage5a.test", timezone: "America/Chicago" });
  ID.office = (await ok("POST", "/employees", "owner", { firstName: "Oli", lastName: "Office", email: email("office"), password: "password123", role: "manager" })).id;
  T.office = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email("office"), password: "password123" } })).json().token;
  today = (await ok("GET", "/todos?limit=1", "owner")).today;
  for (const [k, name] of [["fert", "Fertilizer"], ["grub", "Grub control"], ["aer", "Aeration"]] as const) ID[k] = (await ok("POST", "/service-types", "owner", { name, pricing: "flat", priceCents: 5000 })).id;
  const ann = await ok("POST", "/customers", "office", { firstName: "Ann", lastName: "Lane", email: email("ann"), phone: "(405) 555-0101", billingStreet: "3 Ann St", billingCity: "Norman", billingState: "OK", billingZip: "73069", property: { street: "3 Ann St", city: "Norman", zip: "73069" } });
  ID.ann = ann.id; ID.annHome = ann.propertyId;
  await db.update(properties).set({ lawnSqFt: 10000, gateCode: "4321" }).where(eq(properties.id, ID.annHome));
});

afterAll(async () => {
  await app.close();
  await pool.end();
});

describe("stage 5A: small fixes, paper and estimate discounts", () => {
  it("renewing a package carries the notes for the tech onto next season's", async () => {
    const pkg = await ok("POST", "/packages", "owner", {
      name: "Eco Lawn", renewalDate: plus(today, 20), rounds: [
        { name: "Summer", serviceTypeId: ID.fert, startDate: plus(today, 1), endDate: plus(today, 10), minDays: 30 },
        { name: "Fall", serviceTypeId: ID.grub, startDate: plus(today, 40), endDate: plus(today, 50), minDays: 30 },
      ],
    });
    const old = await ok("POST", "/packages/enrollments", "office", { propertyId: ID.annHome, packageId: pkg.id, renewal: "auto", rounds: pkg.rounds.map((r: any) => ({ roundId: r.id, include: true, quantity: 1, unitPriceCents: 5000, budgetedHours: 0.5 })) });
    const [{ companyId }] = await db.select({ companyId: customers.companyId }).from(customers).where(eq(customers.id, ID.ann));
    await db.insert(techNotes).values([
      { companyId, propertyId: ID.annHome, scope: "package", propertyPackageId: old.id, body: "Gate on the left, dog in the back yard" },
      { companyId, propertyId: ID.annHome, scope: "service", propertyPackageId: old.id, serviceTypeIds: [ID.grub], body: "Skip the flower bed", endDate: plus(today, 400) },
      { companyId, propertyId: ID.annHome, scope: "package", propertyPackageId: old.id, body: "Party on Saturday: come Friday", endDate: plus(today, -3) },
    ]);
    const next = pkg.rounds.map((r: any) => ({ id: r.id, startDate: nextSeasonDate(r.startDate), endDate: nextSeasonDate(r.endDate) }));
    const r = await ok("POST", `/packages/${pkg.id}/renew`, "owner", { renewalDate: nextSeasonDate(plus(today, 20)), rounds: next });
    expect(r).toMatchObject({ renewed: 1 });
    const on = (await ok("GET", `/packages/enrollments?propertyId=${ID.annHome}`, "office")).items as any[];
    const fresh = on.find((e) => e.renewedFromId === old.id);
    expect(fresh).toBeTruthy();
    const carried = await db.select().from(techNotes).where(eq(techNotes.propertyPackageId, fresh.id));
    // The two that still apply come along as they were; the one whose last day has passed stays behind.
    expect(carried.map((n) => [n.scope, n.body, n.serviceTypeIds, n.endDate]).sort()).toEqual([
      ["package", "Gate on the left, dog in the back yard", [], null],
      ["service", "Skip the flower bed", [ID.grub], plus(today, 400)],
    ]);
    // Last season's keeps its own.
    expect(await db.select().from(techNotes).where(eq(techNotes.propertyPackageId, old.id))).toHaveLength(3);
    // The tech sees it on a work order from next season's package.
    const wo = (await ok("GET", `/visits?propertyId=${ID.annHome}&status=all&limit=50`, "office")).items.find((v: any) => v.propertyPackageId === fresh.id);
    if (wo) expect((await ok("GET", `/visits/${wo.id}/tech-notes`, "office")).notes.map((n: any) => n.body)).toContain("Gate on the left, dog in the back yard");
  });

  it("a company's own fields are merge tags: named after the field, filled from the customer, property and work order", async () => {
    const gate = await ok("POST", "/custom-fields", "owner", { appliesTo: "customer", name: "Gate color", type: "text" });
    const dog = await ok("POST", "/custom-fields", "owner", { appliesTo: "property", name: "Dog's name", type: "text" });
    const truck = await ok("POST", "/custom-fields", "owner", { appliesTo: "workorder", name: "Truck", type: "text" });
    const asset = await ok("POST", "/custom-fields", "owner", { appliesTo: "asset", name: "Tank size", type: "integer" });
    await ok("PUT", `/custom-fields/values/customer/${ID.ann}`, "office", { values: { [gate.id]: "Blue" } });
    await ok("PUT", `/custom-fields/values/property/${ID.annHome}`, "office", { values: { [dog.id]: "Biscuit" } });
    const wo = await ok("POST", "/visits", "office", { title: "Fertilizer", customerId: ID.ann, propertyId: ID.annHome, date: today, lines: [line(ID.fert, "Fertilizer", 5000)] });
    await ok("PUT", `/custom-fields/values/workorder/${wo.id}`, "office", { values: { [truck.id]: "Truck 4" } });

    // The tags the pickers offer: the company's own fields and the lawn sizes; never the gate code, pets or crew notes.
    const tags = customFieldTags(await ok("GET", "/custom-fields", "office"));
    const names = tags.map((t) => t.tag);
    expect(names).toEqual(expect.arrayContaining(["CUSTOMER_FIELD_GATE_COLOR", "PROPERTY_FIELD_DOG_S_NAME", "WORK_ORDER_FIELD_TRUCK", "PROPERTY_FIELD_TOTAL_FT"]));
    expect(names.some((n) => /GATE_CODE|PETS|ACCESS_NOTES|TANK/.test(n))).toBe(false);
    expect(tags.find((t) => t.tag === "WORK_ORDER_FIELD_TRUCK")).toMatchObject({ needs: "visit", group: "Your fields", label: "Truck (work order)" });
    expect(tags.find((t) => t.fieldId === asset.id)).toBeUndefined();

    const body = "Hi {{CUSTOMER_FIRST_NAME}}: gate {{CUSTOMER_FIELD_GATE_COLOR}}, dog {{PROPERTY_FIELD_DOG_S_NAME}}, lawn {{PROPERTY_FIELD_TOTAL_FT}}, on {{WORK_ORDER_FIELD_TRUCK}}. {{PROPERTY_FIELD_GATE_CODE}}{{NOPE}}";
    const p = await ok("POST", "/templates/preview", "office", { channel: "text", body, customerId: ID.ann, visitId: wo.id });
    expect(p.text).toBe("Hi Ann: gate Blue, dog Biscuit, lawn 10,000, on Truck 4.");
    // A typo is still named; one of the company's fields isn't. A work order's field needs a work order.
    expect(p.unknown.sort()).toEqual(["NOPE", "PROPERTY_FIELD_GATE_CODE"]);
    expect(p.needs).toEqual(["visit"]);
    const noVisit = await ok("POST", "/templates/preview", "office", { channel: "text", body, customerId: ID.ann });
    expect(noVisit.text).toBe("Hi Ann: gate Blue, dog Biscuit, lawn 10,000, on .");
    expect(noVisit.missing).toEqual(["visit"]);
    // In an email too, with the value escaped.
    await ok("PUT", `/custom-fields/values/customer/${ID.ann}`, "office", { values: { [gate.id]: "Blue & <white>" } });
    const mail = await ok("POST", "/templates/preview", "office", { channel: "email", subject: "Gate {{CUSTOMER_FIELD_GATE_COLOR}}", body: "<p>Your gate is {{CUSTOMER_FIELD_GATE_COLOR}}.</p>", customerId: ID.ann });
    expect(mail.html).toContain("Your gate is Blue &amp; &lt;white&gt;.");
    expect(mail.unknown).toEqual([]);

    // Two fields whose names come to the same tag each get their own ending, so neither fills with the other's value.
    const twin = await ok("POST", "/custom-fields", "owner", { appliesTo: "customer", name: "Gate-color", type: "text" });
    await ok("PUT", `/custom-fields/values/customer/${ID.ann}`, "office", { values: { [gate.id]: "Blue", [twin.id]: "Green" } });
    const both = customFieldTags(await ok("GET", "/custom-fields", "office")).filter((t) => t.fieldId === gate.id || t.fieldId === twin.id);
    expect(new Set(both.map((t) => t.tag)).size).toBe(2);
    expect(both.every((t) => /^CUSTOMER_FIELD_GATE_COLOR_[0-9A-F]{4}$/.test(t.tag))).toBe(true);
    const two = await ok("POST", "/templates/preview", "office", { channel: "text", body: both.map((t) => `{{${t.tag}}}`).join("/"), customerId: ID.ann });
    expect(two.text).toBe(both.map((t) => (t.fieldId === gate.id ? "Blue" : "Green")).join("/"));
    await ok("DELETE", `/custom-fields/${twin.id}`, "owner");
  });

  it("a property's page has its bill-to's cell number, bill-to email and a contact's email to reach them on", async () => {
    const bo = await ok("POST", "/customers", "office", {
      firstName: "Bo", lastName: "Billto", altPhone: "(405) 555-0144", billingEmail: email("bo-bills"), delivery: ["email"],
      contacts: [{ name: "Bea Bookkeeper", email: email("bea") }], property: { street: "8 Bo St", city: "Norman", zip: "73069" },
    });
    const p = await ok("GET", `/properties/${bo.propertyId}`, "office");
    const billTo = p.assignments.find((a: any) => a.role === "bill_to" && !a.endDate);
    expect(billTo).toMatchObject({ email: null, phone: null, altPhone: expect.stringContaining("0144"), billingEmail: email("bo-bills"), contactEmail: email("bea") });
    // A customer with nothing to reach them on has none of them.
    const cy = await ok("POST", "/customers", "office", { firstName: "Cy", lastName: "Quiet", delivery: ["paper"], billingStreet: "1 Cy St", billingCity: "Norman", billingState: "OK", billingZip: "73069", property: { street: "1 Cy St", city: "Norman", zip: "73069" } });
    const quiet = (await ok("GET", `/properties/${cy.propertyId}`, "office")).assignments.find((a: any) => a.role === "bill_to");
    expect(quiet).toMatchObject({ email: null, phone: null, altPhone: null, billingEmail: null, contactEmail: null });
    ID.cy = cy.id; ID.cyHome = cy.propertyId;
  });

  it("an estimate's discount can be a dollar amount", async () => {
    const e = await estimate({ title: "Dollar off", discountAmountCents: 2500, lines: [line(ID.fert, "Fertilizer", 10000, { taxRate: 10 }), line(ID.grub, "Grub control", 5000, { optional: true, selected: false })] });
    // $100 less $25, then 10% tax on what's left.
    expect(e).toMatchObject({ discountPercent: 0, discountAmountCents: 2500, subtotalCents: 10000, discountCents: 2500, ownDiscountCents: 2500, bundleCents: 0, bundle: null, taxCents: 750, totalCents: 8250 });
    // Never more than the subtotal.
    const big = await estimate({ discountAmountCents: 99900, lines: [line(ID.fert, "Fertilizer", 10000)] });
    expect(big).toMatchObject({ discountCents: 10000, totalCents: 0 });
    // A percent or an amount, not both.
    const both = await call("POST", "/estimates", "office", { customerId: ID.ann, discountPercent: 10, discountAmountCents: 500, lines: [line(ID.fert, "Fertilizer", 10000)] });
    expect(both.status).toBe(400);
    expect(JSON.stringify(both.body)).toMatch(/percent or as an amount, not both/);
    // The customer ticks the add-on: the amount stays the amount, spread over both lines (so less of it comes off the taxed one).
    const sent = await ok("POST", `/estimates/${e.id}/link`, "office");
    const token = sent.link.split("/").pop();
    const pub = await ok("GET", `/public/estimates/${token}`, null);
    expect(pub.estimate).toMatchObject({ discountAmountCents: 2500, ownDiscountCents: 2500 });
    const grub = pub.estimate.lines.find((l: any) => l.description === "Grub control").id;
    const yes = await ok("POST", `/public/estimates/${token}/respond`, null, { action: "accept", name: "Ann Lane", selectedLineIds: [grub] });
    expect(yes.estimate).toMatchObject({ subtotalCents: 15000, discountCents: 2500, taxCents: 833, totalCents: 13333 });
    // To an invoice: the discount goes over as its amount.
    const inv = await ok("POST", `/estimates/${e.id}/invoice`, "office");
    const [row] = await db.select().from(invoices).where(eq(invoices.id, inv.invoiceId));
    expect(row).toMatchObject({ discountKind: "amount", discountValue: 2500, discountCents: 2500, subtotalCents: 15000 });
    // A text names it.
    const text = await ok("POST", "/templates/preview", "office", { channel: "text", body: "{{ESTIMATE_PRICES}}", estimateId: e.id });
    expect(text.text).toMatch(/\$25\.00 off$/);
  });

  it("the bundle discount: nothing until the office sets a rule; then a percent off for enough different services, kept as it was on estimates already made", async () => {
    // No rule: no bundle on a new estimate, and nothing offered.
    const plain = await estimate({ lines: [line(ID.fert, "Fertilizer", 10000), line(ID.grub, "Grub control", 5000), line(ID.aer, "Aeration", 5000)] });
    expect(plain).toMatchObject({ bundle: null, bundleCents: 0, discountCents: 0, totalCents: 20000 });
    expect((await ok("GET", "/invoices/settings", "office")).bundleDiscount ?? null).toBeNull();
    // Admins set it; a manager can't.
    expect((await call("PUT", "/invoices/settings/estimates", "office", { bundleDiscount: { minServices: 3, percent: 10 } })).status).toBe(403);
    expect((await call("PUT", "/invoices/settings/estimates", "owner", { bundleDiscount: { minServices: 1, percent: 10 } })).status).toBe(400);
    expect(await ok("PUT", "/invoices/settings/estimates", "owner", { bundleDiscount: { minServices: 3, percent: 10 } })).toMatchObject({ bundleDiscount: { minServices: 3, percent: 10 } });
    // Saving the other billing settings keeps it.
    const s = await ok("GET", "/invoices/settings", "owner");
    await ok("PUT", "/invoices/settings", "owner", { nextInvoiceNumber: s.nextInvoiceNumber, termsDays: s.termsDays, footer: "Thanks", payableTo: "", autoApplyCredits: true, taxEnabled: false, taxName: "Sales tax", defaultTaxRate: 0 });
    expect((await ok("GET", "/invoices/settings", "owner")).bundleDiscount).toEqual({ minServices: 3, percent: 10 });

    // A new estimate gets the rule. Two services in, one optional and unticked: not on yet, one more to go.
    const e = await estimate({ title: "Bundle", lines: [line(ID.fert, "Fertilizer round 1", 10000), line(ID.fert, "Fertilizer round 2", 10000), line(ID.grub, "Grub control", 5000), line(ID.aer, "Aeration", 5000, { optional: true, selected: false })] });
    expect(e).toMatchObject({ subtotalCents: 25000, bundleCents: 0, discountCents: 0, totalCents: 25000, bundle: { minServices: 3, percent: 10, services: 2, applies: false, more: 1 } });
    // The estimate made before the rule is untouched.
    expect(await ok("GET", `/estimates/${plain.id}`, "office")).toMatchObject({ bundle: null, totalCents: 20000 });
    // The customer ticks the add-on: three services, 10% off everything.
    const token = (await ok("POST", `/estimates/${e.id}/link`, "office")).link.split("/").pop();
    const pub = await ok("GET", `/public/estimates/${token}`, null);
    expect(pub.estimate.bundle).toMatchObject({ applies: false, more: 1, percent: 10 });
    const aer = pub.estimate.lines.find((l: any) => l.description === "Aeration").id;
    const yes = await ok("POST", `/public/estimates/${token}/respond`, null, { action: "accept", name: "Ann Lane", selectedLineIds: [aer] });
    expect(yes.estimate).toMatchObject({ subtotalCents: 30000, bundleCents: 3000, ownDiscountCents: 0, discountCents: 3000, totalCents: 27000, bundle: { services: 3, applies: true, more: 0 } });
    // The rule changes: the accepted estimate keeps the one it was made under.
    await ok("PUT", "/invoices/settings/estimates", "owner", { bundleDiscount: { minServices: 2, percent: 25 } });
    expect(await ok("GET", `/estimates/${e.id}`, "office")).toMatchObject({ totalCents: 27000, bundle: { minServices: 3, percent: 10 } });
    // Its invoice carries the discount as an amount.
    const [row] = await db.select().from(invoices).where(eq(invoices.id, (await ok("POST", `/estimates/${e.id}/invoice`, "office")).invoiceId));
    expect(row).toMatchObject({ discountKind: "amount", discountValue: 3000, totalCents: 27000 });

    // With its own discount too: 5% and the bundle's 25%, each on the subtotal. Unticked on one estimate, it's off for that one.
    const two = await estimate({ discountPercent: 5, lines: [line(ID.fert, "Fertilizer", 10000), line(ID.grub, "Grub control", 10000)] });
    expect(two).toMatchObject({ ownDiscountCents: 1000, bundleCents: 5000, discountCents: 6000, totalCents: 14000, bundle: { minServices: 2, percent: 25, applies: true } });
    const off = await ok("PUT", `/estimates/${two.id}`, "office", { customerId: ID.ann, propertyId: ID.annHome, discountPercent: 5, bundle: false, lines: two.lines.map((l: any) => line(l.serviceTypeId, l.description, l.unitPriceCents, { id: l.id })) });
    expect(off).toMatchObject({ bundle: null, bundleCents: 0, discountCents: 1000, totalCents: 19000 });
    // A save that doesn't say leaves it as it was; ticking it again takes the rule as it is now.
    const same = await ok("PUT", `/estimates/${two.id}`, "office", { customerId: ID.ann, propertyId: ID.annHome, discountPercent: 5, lines: off.lines.map((l: any) => line(l.serviceTypeId, l.description, l.unitPriceCents, { id: l.id })) });
    expect(same.bundle).toBeNull();
    const back = await ok("PUT", `/estimates/${two.id}`, "office", { customerId: ID.ann, propertyId: ID.annHome, discountPercent: 5, bundle: true, lines: off.lines.map((l: any) => line(l.serviceTypeId, l.description, l.unitPriceCents, { id: l.id })) });
    expect(back).toMatchObject({ bundleCents: 5000, bundle: { minServices: 2, percent: 25 } });
    // A copy keeps the rule of the estimate it was copied from.
    const copy = await ok("GET", `/estimates/${(await ok("POST", `/estimates/${e.id}/copy`, "office")).id}`, "office");
    expect(copy.bundle).toMatchObject({ minServices: 3, percent: 10 });
    // Taking the rule away: new estimates have none.
    expect(await ok("PUT", "/invoices/settings/estimates", "owner", { bundleDiscount: null })).toMatchObject({ bundleDiscount: null });
    expect(await estimate({ lines: [line(ID.fert, "Fertilizer", 10000), line(ID.grub, "Grub control", 5000), line(ID.aer, "Aeration", 5000)] })).toMatchObject({ bundle: null, totalCents: 20000 });
  });

  it("an estimate sent on paper waits in the To mail pile, prints with the envelope addresses, and leaves when it's marked mailed", async () => {
    const e = await ok("POST", "/estimates", "office", { customerId: ID.cy, propertyId: ID.cyHome, title: "By post", lines: [line(ID.fert, "Fertilizer", 10000), line(ID.aer, "Aeration", 5000, { optional: true, selected: false })] });
    const other = await estimate({ title: "By post too", lines: [line(ID.grub, "Grub control", 5000)] });
    // Cy has no email or mobile: paper alone is enough to send it.
    expect((await call("POST", `/estimates/${e.id}/send`, "office", { via: ["email"] })).status).toBe(400);
    const sent = await ok("POST", `/estimates/${e.id}/send`, "office", { via: ["paper"] });
    expect(sent).toMatchObject({ status: "sent", needsMailing: true, sentVia: ["paper"], textError: null });
    await ok("POST", `/estimates/${other.id}/send`, "office", { via: ["paper"] });
    const pile = await ok("GET", "/estimates?status=mail", "office");
    expect(pile.rows.map((r: any) => r.id).sort()).toEqual([e.id, other.id].sort());
    expect(pile.counts.mail).toBe(2);
    expect(pile.rows.every((r: any) => r.needsMailing)).toBe(true);
    // One PDF: a cover sheet, then each estimate from its own page.
    const pdf = await call("GET", `/estimates/print?ids=${e.id},${other.id}`, "office");
    expect(pdf.status).toBe(200);
    expect(pdf.type).toContain("application/pdf");
    expect((await PDFDocument.load(pdf.body)).getPageCount()).toBeGreaterThanOrEqual(3);
    // The mailing copy of one, and the ordinary one, both come out (the QR code needs the link the send made).
    const [row] = await db.select().from(estimates).where(eq(estimates.id, e.id));
    expect(row.token).toBeTruthy();
    for (const q of ["?mail=1", ""]) expect((await call("GET", `/estimates/${e.id}/pdf${q}`, "office")).type).toContain("application/pdf");
    expect((await call("GET", "/estimates/print?ids=", "office")).status).toBe(400);
    expect((await call("GET", `/estimates/print?ids=${ID.ann}`, "office")).status).toBe(404);
    // Marked mailed: out of the pile, with the day kept.
    expect(await ok("POST", "/estimates/mark-mailed", "office", { ids: [e.id] })).toEqual({ marked: 1 });
    const after = await ok("GET", "/estimates?status=mail", "office");
    expect(after.rows.map((r: any) => r.id)).toEqual([other.id]);
    expect(await ok("GET", `/estimates/${e.id}`, "office")).toMatchObject({ needsMailing: false, mailedAt: expect.any(String) });
    // One the customer answers before it's printed has no need to be mailed.
    await ok("POST", `/estimates/${other.id}/respond`, "office", { action: "decline", comment: "Not this year" });
    expect((await ok("GET", "/estimates?status=mail", "office")).counts.mail).toBe(0);
    // Another company's manager can't print or mark it.
    const o = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Other Co", firstName: "Otto", lastName: "Other", email: email("other"), password: "password123" } })).json();
    T.otherCo = o.token;
    await call("PUT", "/auth/policy", "otherCo", { twoFactorRequiredFor: "none" });
    expect((await call("GET", `/estimates/print?ids=${e.id}`, "otherCo")).status).toBe(404);
    expect(await ok("POST", "/estimates/mark-mailed", "otherCo", { ids: [e.id] })).toEqual({ marked: 0 });
  });

  it("a printed invoice's QR code opens its own pay page: a link that lasts 90 days, only while there's something to pay", async () => {
    const inv = await ok("POST", "/invoices", "office", { customerId: ID.cy, propertyId: ID.cyHome, lines: [{ description: "Fertilizer", quantity: 1, unitPriceCents: 10000 }] });
    const row = async () => (await db.select().from(invoices).where(eq(invoices.id, inv.id)))[0];
    // A draft has nothing to pay online yet.
    expect(await paperPayUrl(await row())).toBeNull();
    await ok("POST", `/invoices/${inv.id}/send`, "office", { via: ["paper"] });
    const first = await row();
    const url = await paperPayUrl(first);
    expect(url).toMatch(/\/pay\/[\w-]{20,}$/);
    const kept = await row();
    const days = (kept.payTokenExpiresAt!.getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(PAPER_PAY_LINK_DAYS - 1);
    expect(days).toBeLessThanOrEqual(PAPER_PAY_LINK_DAYS);
    // Printing it again keeps the same address.
    expect(await paperPayUrl(kept)).toBe(url);
    // Online payments aren't connected here, so the PDF data has no code; the PDF still prints.
    expect((await call("GET", `/invoices/${inv.id}/pdf`, "office")).type).toContain("application/pdf");
    // With a pay address, the stub draws the code (and without the QR turned on, or with too short a stub, it doesn't fail either).
    const company = { name: "Paper Co", legalName: null, addressLine1: "1 Main", addressLine2: null, city: "Norman", state: "OK", zip: "73069", phone: null, email: null, website: null, logo: null };
    const data = {
      number: 1001, status: "sent", issueDate: today, dueDate: plus(today, 30), poNumber: null, notes: null, subtotalCents: 10000, discountCents: 0, taxCents: 0, taxName: "Sales tax", totalCents: 10000, paidCents: 0,
      termsDays: 30, creditedCents: 0, credits: [], customerName: "Cy Quiet", customerNumber: 1002, billTo: ["1 Cy St", "Norman, OK 73069"], serviceAddress: "1 Cy St, Norman, OK 73069",
      lines: [{ description: "Fertilizer", quantity: 1, unitPriceCents: 10000, amountCents: 10000, taxRate: 0, serviceDate: null }], payOnline: "pay.example.test/portal", payUrl: url,
    };
    const withCode = await invoicePdf(company as never, { ...data, layout: DEFAULT_INVOICE_LAYOUT } as never);
    const without = await invoicePdf(company as never, { ...data, layout: { ...DEFAULT_INVOICE_LAYOUT, stub: { ...DEFAULT_INVOICE_LAYOUT.stub, qr: false } } } as never);
    expect(DEFAULT_INVOICE_LAYOUT.stub).toMatchObject({ qr: true, qrLabel: "Scan to pay this invoice" });
    // The code is hundreds of small squares: the page that has it is the bigger file.
    expect(withCode.length).toBeGreaterThan(without.length + 1500);
    // Paid in full: nothing left to scan for.
    await db.update(invoices).set({ paidCents: 10000, status: "paid" }).where(eq(invoices.id, inv.id));
    expect(await paperPayUrl(await row())).toBeNull();
  });
});
