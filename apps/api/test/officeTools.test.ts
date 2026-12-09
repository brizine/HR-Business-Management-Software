/**
 * Chemical Tracking office tools: the load sheet (by tech or truck), after-application notices
 * (email, text, printed or none, per property; off until turned on), and what needs attention.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app";
import { pool } from "../src/db";
import { setEmailTransport, type EmailMessage } from "../src/lib/channels";
import { setTextingProvider } from "../src/lib/texting";
import { flushNotifications, setPushTransport } from "../src/lib/notify";
import { flushWeather } from "../src/lib/weather";
import { flushNotices } from "../src/lib/chemicalNotices";

const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@office-tools.test`;
const all: EmailMessage[] = [];
/** Only the notices (sign-up and invite emails go to the same transport). */
const notices = () => all.filter((m) => /lawn was treated/.test(m.subject));
const texts: { to: string; body: string }[] = [];
setTextingProvider({ ready: true, async check() { return { accountName: "test" }; }, async send(_c, to, body) { texts.push({ to, body }); return { id: `t${texts.length}` }; } });

let app: FastifyInstance;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};
let today = "";

async function call(method: string, url: string, who: string, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: { authorization: `Bearer ${T[who]}` } });
  let body: any = null;
  try { body = res.json(); } catch { body = res.body; }
  return { status: res.statusCode, body };
}
const workOrder = (propertyId: string, customerId: string, assignee: string, crewId?: string) => ({
  title: "Round", customerId, propertyId, date: today, startTime: "08:00", ...(crewId ? { crewId } : {}),
  lines: [{ serviceTypeId: ID.round, description: "Round 1", quantity: 1, unitPriceCents: 6500 }], assigneeIds: [assignee],
});
const complete = async (wo: string, who = "leo") => {
  await call("POST", `/visits/${wo}/start`, who, {});
  expect((await call("POST", `/visits/${wo}/complete`, who, {})).status).toBe(200);
  await flushWeather(); await flushNotices();
  return (await call("GET", `/chemical-records?visitId=${wo}`, "owner")).body[0];
};

beforeAll(async () => {
  setEmailTransport({ send: async (m) => { all.push(m); } });
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  app = await buildApp({ logger: false });
  T.owner = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Office Tools Co", firstName: "Ola", lastName: "Owner", email: email("owner"), password: "password123" } })).json().token;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  await call("PUT", "/company", "owner", { name: "Office Tools Co", addressLine1: "100 Main St", city: "Norman", state: "OK", zip: "73069", email: "office@office-tools.test", phone: "(405) 555-0100", timezone: "America/Chicago" });
  today = (await call("GET", "/todos?limit=1", "owner")).body.today;
  await call("PUT", "/weather/settings", "owner", { mode: "off" });
  await call("PUT", "/texting/settings", "owner", { apiKey: "key-123456", fromNumber: "405-555-0188" });
  for (const [who, first] of [["leo", "Leo"], ["ana", "Ana"]] as const) {
    ID[who] = (await call("POST", "/employees", "owner", { firstName: first, lastName: "Tech", email: email(who), password: "password123", role: "employee" })).body.id;
    T[who] = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email(who), password: "password123" } })).json().token;
  }
  ID.mgr = (await call("POST", "/employees", "owner", { firstName: "Max", lastName: "Manager", email: email("mgr"), password: "password123", role: "manager" })).body.id;
  T.mgr = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email("mgr"), password: "password123" } })).json().token;

  // Trucks: Truck 1 goes with the crew; Truck 2 is assigned to Ana.
  ID.truck1 = (await call("POST", "/assets", "owner", { name: "Truck 1", type: "Truck" })).body.id;
  ID.truck2 = (await call("POST", "/assets", "owner", { name: "Truck 2", type: "Truck", assignedEmployeeId: ID.ana })).body.id;
  ID.crew = (await call("POST", "/crews", "owner", { name: "Spray A", memberIds: [ID.leo], assetId: ID.truck1 })).body.id;

  const methods = (await call("GET", "/chemical-tracking/methods", "owner")).body as { id: string; name: string }[];
  const m = (n: string) => methods.find((x) => x.name === n)!.id;
  const pre = (await call("POST", "/products", "owner", { name: "Sample Pre-Emergent", productType: "herbicide", epaRegNo: "0000-1", useUnit: "ounces liquid", reiHours: 12,
    customerNote: "Water in within 3 days.", rates: [{ name: "Truck", amountPer1000: 0.5, applicationMethodId: m("Truck 2gal/1000ft") }] })).body;
  const fert = (await call("POST", "/products", "owner", { name: "Sample Fertilizer", productType: "fertilizer", useUnit: "pounds dry", rates: [{ name: "Spring", amountPer1000: 3, applicationMethodId: m("Spreader (not mixed)") }] })).body;
  ID.round = (await call("POST", "/service-types", "owner", { name: "Round 1", pricing: "flat", priceCents: 6500, incomeAccountCode: "4000", chemical: true })).body.id;
  await call("PUT", `/chemical-tracking/services/${ID.round}`, "owner", { applicationSite: "Turf" });
  await call("PUT", `/chemical-tracking/services/${ID.round}/products`, "owner", { products: [{ productId: pre.id, productRateId: pre.rates[0].id }, { productId: fert.id, productRateId: fert.rates[0].id }] });

  // Three customers, each with a property: 10,000, 6,000 and one with no lawn size.
  const cust = async (key: string, first: string, sqFt: number | null, extra: Record<string, unknown> = {}, propExtra: Record<string, unknown> = {}) => {
    ID[key] = (await call("POST", "/customers", "owner", { firstName: first, lastName: "Example", email: email(key), phone: "(405) 555-01" + String(10 + Object.keys(ID).length).slice(-2), ...extra })).body.id;
    ID[`${key}Prop`] = (await call("POST", "/properties", "owner", { street: `${first} St 1`, city: "Norman", zip: "73069", ...(sqFt ? { lawnSqFt: sqFt } : {}), billToCustomerId: ID[key], ...propExtra })).body.id;
  };
  await cust("amy", "Amy", 10000); await cust("bob", "Bob", 6000, {}, { mapCode: "N12", mapCodeManual: true }); await cust("cal", "Cal", null);
  ID.woAmy = (await call("POST", "/visits", "owner", workOrder(ID.amyProp, ID.amy, ID.leo, ID.crew))).body.id;
  ID.woBob = (await call("POST", "/visits", "owner", workOrder(ID.bobProp, ID.bob, ID.leo, ID.crew))).body.id;
  ID.woCal = (await call("POST", "/visits", "owner", workOrder(ID.calProp, ID.cal, ID.ana))).body.id;
});

afterAll(async () => {
  // Disconnect texting again: other test files poll every connected company for replies.
  await call("DELETE", "/texting/settings", "owner");
  setEmailTransport(null); setTextingProvider(null);
  await app.close();
  await flushNotifications();
  await pool.end();
});

describe("load sheet", () => {
  it("totals what each tech needs: concentrate per product and spray per method", async () => {
    expect((await call("GET", "/chemical-tracking/load-sheet", "mgr")).status).toBe(403);
    const s = (await call("GET", `/chemical-tracking/load-sheet?date=${today}&by=tech`, "owner")).body;
    expect(s.groups.map((g: any) => [g.label, g.stops.length, g.missingSize])).toEqual([["Ana Tech", 1, 1], ["Leo Tech", 2, 0]]);
    const leo = s.groups[1];
    expect(leo.totals.map((t: any) => [t.product, t.method, +t.amount.toFixed(3), t.stops])).toEqual([
      ["Sample Fertilizer", "Spreader (not mixed)", 48, 2], // 3 lb × 16
      ["Sample Pre-Emergent", "Truck 2gal/1000ft", 8, 2], // 0.5 oz × 16
    ]);
    expect(leo.spray).toEqual([{ method: "Truck 2gal/1000ft", gal: 32 }]); // 2 gal × 16
  });

  it("puts the whole day in one list", async () => {
    const s = (await call("GET", `/chemical-tracking/load-sheet?date=${today}&by=day`, "owner")).body;
    expect(s.groups.map((g: any) => [g.label, g.stops.length, g.missingSize])).toEqual([["All work orders", 3, 1]]);
    expect(s.groups[0].totals.map((t: any) => [t.product, +t.amount.toFixed(3)])).toEqual([["Sample Fertilizer", 48], ["Sample Pre-Emergent", 8]]);
  });

  it("groups by truck: the crew's truck, else the truck assigned to the tech", async () => {
    const s = (await call("GET", `/chemical-tracking/load-sheet?date=${today}&by=truck`, "owner")).body;
    expect(s.groups.map((g: any) => [g.label, g.stops.map((x: any) => x.customer)])).toEqual([
      ["Truck 1", ["Amy Example", "Bob Example"]], ["Truck 2", ["Cal Example"]],
    ]);
  });
});

describe("customer notices", () => {
  it("sends nothing until notices are turned on", async () => {
    const r = await complete(ID.woAmy);
    expect(r).toBeTruthy();
    expect(notices()).toHaveLength(0);
    expect((await call("GET", "/chemical-tracking/notices", "owner")).body).toEqual([]);
  });

  it("emails the notice, with the products, their notes and the re-entry time", async () => {
    const s = (await call("GET", "/chemical-tracking/notice-settings", "owner")).body;
    expect(s).toMatchObject({ on: false, emailReady: true, textingReady: true });
    expect((await call("PUT", "/chemical-tracking/notice-settings", "owner", { ...s, on: true })).status).toBe(200);
    // The office (Customers & billing) picks each property's way; Bob wants a text.
    expect((await call("PUT", `/properties/${ID.bobProp}/chemical-notice`, "mgr", { chemicalNotice: "text" })).status).toBe(200);
    expect((await call("PUT", `/properties/${ID.calProp}/chemical-notice`, "mgr", { chemicalNotice: "printed" })).status).toBe(200);
    expect((await call("PUT", `/properties/${ID.calProp}/chemical-notice`, "mgr", { chemicalNotice: "pigeon" })).status).toBe(400);

    const amy = (await call("GET", `/chemical-records?visitId=${ID.woAmy}`, "owner")).body[0];
    const sent = await call("POST", `/chemical-tracking/records/${amy.id}/notice`, "owner", { channel: "email" });
    expect(sent.body).toMatchObject({ channel: "email", status: "sent", to: email("amy") });
    expect(notices()).toHaveLength(1);
    expect(notices()[0].subject).toMatch(/^Your lawn was treated on /);
    expect(notices()[0].text).toContain("Hi Amy,");
    expect(notices()[0].text).toContain("Applied: Sample Pre-Emergent and Sample Fertilizer");
    expect(notices()[0].text).toContain("Sample Pre-Emergent: Water in within 3 days.");
    expect(notices()[0].text).toContain("for 12 hours");
    expect(notices()[0].text).not.toMatch(/\{[a-z_]+\}/);
    // Kept with Amy's emails, with the work order a click away and who sent it.
    expect((await pool.query("select ce.about_type, ce.about_id, ce.subject, e.email as by from customer_emails ce left join employees e on e.id = ce.by_id where ce.to_address = $1 and ce.via = 'application'", [email("amy")])).rows)
      .toEqual([{ about_type: "visit", about_id: ID.woAmy, subject: notices()[0].subject, by: email("owner") }]);
  });

  it("texts or queues to print, the way each property chose, when a work order is completed", async () => {
    await complete(ID.woBob);
    expect(texts).toHaveLength(1);
    expect(texts[0].body).toMatch(/^Office Tools Co: we treated your lawn at Bob St 1/);
    await complete(ID.woCal, "ana");
    const toPrint = (await call("GET", "/chemical-tracking/notices?status=to_print", "owner")).body;
    expect(toPrint.map((n: any) => [n.customerName, n.channel, n.status])).toEqual([["Cal Example", "printed", "to_print"]]);
    expect(toPrint[0].body).toContain("Hi Cal,");
    expect((await call("POST", "/chemical-tracking/notices/printed", "owner", { ids: [toPrint[0].id] })).body).toEqual({ updated: 1 });
    expect((await call("GET", "/chemical-tracking/notices?status=to_print", "owner")).body).toEqual([]);
    // The log has one row per notice sent, whichever way it went.
    const all = (await call("GET", "/chemical-tracking/notices", "owner")).body;
    expect(all.map((n: any) => n.channel).sort()).toEqual(["email", "printed", "text"]);
  });

  it("skips properties set to none, and says why when it can't send", async () => {
    await call("PUT", `/properties/${ID.amyProp}/chemical-notice`, "owner", { chemicalNotice: "none" });
    await call("POST", `/visits/${ID.woAmy}/reopen`, "owner", {});
    await complete(ID.woAmy);
    expect(notices()).toHaveLength(1);
    // Text to a customer with no number: skipped, with the reason.
    const noPhone = (await call("POST", "/customers", "owner", { firstName: "Nia", lastName: "Nophone", email: email("nia") })).body.id;
    const prop = (await call("POST", "/properties", "owner", { street: "Nia St 1", lawnSqFt: 5000, billToCustomerId: noPhone })).body.id;
    // A new property starts on No notice until the office picks a way.
    expect((await call("GET", `/properties/${prop}`, "owner")).body.chemicalNotice).toBe("none");
    await call("PUT", `/properties/${prop}/chemical-notice`, "owner", { chemicalNotice: "text" });
    const wo = (await call("POST", "/visits", "owner", workOrder(prop, noPhone, ID.leo))).body.id;
    await complete(wo);
    const problems = (await call("GET", "/chemical-tracking/notices?status=problems", "owner")).body;
    expect(problems.map((n: any) => [n.customerName, n.status, n.detail])).toEqual([["Nia Nophone", "skipped", "Nia Nophone has no mobile number on file"]]);
  });
});

describe("mixes", () => {
  it("are kept in Chemical Tracking, within each label's maximum", async () => {
    const methods = (await call("GET", "/chemical-tracking/methods", "owner")).body as { id: string; name: string }[];
    const truck = methods.find((m) => m.name === "Truck 2gal/1000ft")!.id;
    const products = (await call("GET", "/products", "owner")).body as { id: string; name: string }[];
    ID.pre = products.find((p) => p.name === "Sample Pre-Emergent")!.id;
    ID.surf = (await call("POST", "/products", "owner", { name: "Sample Surfactant", productType: "adjuvant", useUnit: "ounces liquid", labelMaxPer1000: 0.5, rates: [] })).body.id;
    const mix = { name: "Pre-em + surfactant", applicationMethodId: truck, notes: "Surfactant last", items: [{ productId: ID.pre, ratePer1000: 0.55 }, { productId: ID.surf, ratePer1000: 0.25 }] };
    expect((await call("POST", "/chemical-tracking/mixes", "mgr", mix)).status).toBe(403);
    expect((await call("POST", "/chemical-tracking/mixes", "owner", { ...mix, items: [{ productId: ID.surf, ratePer1000: 0.9 }] })).status).toBe(400); // over the label
    expect((await call("POST", "/chemical-tracking/mixes", "owner", { ...mix, items: [mix.items[0], mix.items[0]] })).status).toBe(400);
    const made = await call("POST", "/chemical-tracking/mixes", "owner", mix);
    expect(made.status).toBe(200);
    expect(made.body).toMatchObject({ name: "Pre-em + surfactant", methodName: "Truck 2gal/1000ft" });
    expect(made.body.items.map((i: any) => [i.productName, i.ratePer1000])).toEqual([["Sample Pre-Emergent", 0.55], ["Sample Surfactant", 0.25]]);
    ID.mix = made.body.id; ID.truck = truck;
    // A rate typed the way the label prints it: per acre, kept as typed; over the label max per acre: refused; pounds into ounces liquid: refused.
    const acre = await call("POST", "/chemical-tracking/mixes", "owner", { ...mix, name: "Per-acre mix", items: [{ productId: ID.surf, entered: { amount: 16, unit: "fl oz", per: "acre" } }] });
    expect(acre.status, JSON.stringify(acre.body)).toBe(200);
    expect(acre.body.items[0].ratePer1000).toBeCloseTo(16 / 43.56, 6);
    expect(acre.body.items[0].entered).toEqual({ amount: 16, unit: "fl oz", per: "acre" });
    expect((await call("POST", "/chemical-tracking/mixes", "owner", { ...mix, name: "Too strong", items: [{ productId: ID.surf, entered: { amount: 1, unit: "qt", per: "acre" } }] })).status).toBe(400);
    expect((await call("POST", "/chemical-tracking/mixes", "owner", { ...mix, name: "Wrong unit", items: [{ productId: ID.surf, entered: { amount: 1, unit: "lb", per: "acre" } }] })).status).toBe(400);
    expect((await call("DELETE", `/chemical-tracking/mixes/${acre.body.id}`, "owner")).status).toBe(200);
  });

  it("are offered to the tech, and the record keeps each product with the mix's name", async () => {
    const wo = (await call("POST", "/visits", "owner", workOrder(ID.amyProp, ID.amy, ID.leo))).body.id;
    const o = (await call("GET", `/visits/${wo}/chemicals`, "leo")).body;
    expect(o.mixes).toEqual([{ id: ID.mix, name: "Pre-em + surfactant", notes: "Surfactant last", methodId: ID.truck, items: [{ productId: ID.pre, ratePer1000: 0.55 }, { productId: ID.surf, ratePer1000: 0.25 }] }]);
    await call("POST", `/visits/${wo}/start`, "leo", {});
    const done = await call("POST", `/visits/${wo}/complete`, "leo", { chemicals: { items: [
      { productId: ID.pre, used: true, methodId: ID.truck, ratePer1000: 0.55, amount: 5.5, mixName: "Pre-em + surfactant" },
      { productId: ID.surf, used: true, methodId: ID.truck, ratePer1000: 0.25, amount: 2.5, mixName: "Pre-em + surfactant" },
    ] } });
    expect(done.status).toBe(200);
    const [r] = (await call("GET", `/chemical-records?visitId=${wo}`, "owner")).body;
    const rec = (await call("GET", `/chemical-records/${r.id}`, "owner")).body;
    expect(rec.products.map((p: any) => [p.tradeName, p.mixName, p.methodName, p.amount])).toEqual([
      ["Sample Pre-Emergent", "Pre-em + surfactant", "Truck 2gal/1000ft", 5.5],
      ["Sample Surfactant", "Pre-em + surfactant", "Truck 2gal/1000ft", 2.5],
    ]);
    const csv = (await call("GET", `/chemical-records/export.csv?from=${today}&to=${today}`, "owner")).body as string;
    expect(csv.split("\n")[0]).toContain(",Mix,Application method,");
    // Turned off: no longer offered; removed: records keep it.
    await call("PUT", `/chemical-tracking/mixes/${ID.mix}`, "owner", { name: "Pre-em + surfactant", applicationMethodId: ID.truck, active: false, items: [{ productId: ID.pre, ratePer1000: 0.55 }] });
    expect((await call("GET", `/visits/${ID.woAmy}/chemicals`, "leo")).body.mixes).toEqual([]);
    expect((await call("DELETE", `/chemical-tracking/mixes/${ID.mix}`, "owner")).status).toBe(200);
    expect((await call("GET", `/chemical-records/${r.id}`, "owner")).body.products[0].mixName).toBe("Pre-em + surfactant");
  });
});

describe("mixes on services", () => {
  it("attach to a service; open work orders, the load sheet and material follow changes; completed ones keep theirs", async () => {
    const methods = (await call("GET", "/chemical-tracking/methods", "owner")).body as { id: string; name: string }[];
    const truck = methods.find((m) => m.name === "Truck 2gal/1000ft")!.id;
    const pack = methods.find((m) => m.name === "Backpack 1gal/1000ft")!.id;
    const fert = ((await call("GET", "/products", "owner")).body as { id: string; name: string; rates: { id: string }[] }[]).find((p) => p.name === "Sample Fertilizer")!;
    const mix = (await call("POST", "/chemical-tracking/mixes", "owner", { name: "Spring tank", applicationMethodId: truck, items: [{ productId: ID.pre, ratePer1000: 0.5 }, { productId: ID.surf, ratePer1000: 0.2 }] })).body;
    ID.svc2 = (await call("POST", "/service-types", "owner", { name: "Round 2", pricing: "flat", priceCents: 6500, incomeAccountCode: "4000", chemical: true })).body.id;
    expect((await call("PUT", `/chemical-tracking/services/${ID.svc2}/mixes`, "mgr", { mixes: [{ mixId: mix.id }] })).status).toBe(403);
    expect((await call("PUT", `/chemical-tracking/services/${ID.svc2}/mixes`, "owner", { mixes: [{ mixId: mix.id }] })).status).toBe(200);
    await call("PUT", `/chemical-tracking/services/${ID.svc2}/products`, "owner", { products: [{ productId: fert.id, productRateId: fert.rates[0].id }] });
    const svc = (await call("GET", "/chemical-tracking/services", "owner")).body.find((x: any) => x.id === ID.svc2);
    expect(svc.products.map((p: any) => p.productName)).toEqual(["Sample Fertilizer"]);
    expect(svc.mixes.map((m: any) => [m.mixName, m.methodName, m.items.map((i: any) => [i.productName, i.amountPer1000])])).toEqual([
      ["Spring tank", "Truck 2gal/1000ft", [["Sample Pre-Emergent", 0.5], ["Sample Surfactant", 0.2]]],
    ]);
    expect((await call("DELETE", `/chemical-tracking/mixes/${mix.id}`, "owner")).status).toBe(409);

    // A work order scheduled now, before the mix changes.
    const wo = (await call("POST", "/visits", "owner", { ...workOrder(ID.bobProp, ID.bob, ID.leo), lines: [{ serviceTypeId: ID.svc2, description: "Round 2", quantity: 1, unitPriceCents: 6500 }] })).body.id;
    let o = (await call("GET", `/visits/${wo}/chemicals`, "leo")).body;
    expect(o.items.map((i: any) => [i.productName, i.mixName, i.ratePer1000, i.methodId === truck])).toEqual([
      ["Sample Fertilizer", null, 3, false], ["Sample Pre-Emergent", "Spring tank", 0.5, true], ["Sample Surfactant", "Spring tank", 0.2, true],
    ]);
    // The mix changes: the scheduled work order, load sheet and material follow.
    await call("PUT", `/chemical-tracking/mixes/${mix.id}`, "owner", { name: "Spring tank", applicationMethodId: pack, items: [{ productId: ID.pre, ratePer1000: 0.6 }, { productId: ID.surf, ratePer1000: 0.2 }] });
    o = (await call("GET", `/visits/${wo}/chemicals`, "leo")).body;
    expect(o.items.filter((i: any) => i.mixName).map((i: any) => [i.productName, i.ratePer1000, i.methodId === pack])).toEqual([["Sample Pre-Emergent", 0.6, true], ["Sample Surfactant", 0.2, true]]);
    const sheet = (await call("GET", `/chemical-tracking/load-sheet?date=${today}&by=day`, "owner")).body;
    const stop = sheet.groups[0].stops.find((x: any) => x.visitId === wo);
    expect(stop.items.map((i: any) => [i.product, i.method, +i.amount.toFixed(3)])).toEqual([
      ["Sample Fertilizer", "Spreader (not mixed)", 18], ["Sample Pre-Emergent", "Backpack 1gal/1000ft", 3.6], ["Sample Surfactant", "Backpack 1gal/1000ft", 1.2],
    ]);
    // Completed without the step (older phones): the record has the mix's products, rates and name as they are now.
    await call("POST", `/visits/${wo}/start`, "leo", {});
    await call("POST", `/visits/${wo}/complete`, "leo", {});
    const [r] = (await call("GET", `/chemical-records?visitId=${wo}`, "owner")).body;
    const rec = (await call("GET", `/chemical-records/${r.id}`, "owner")).body;
    expect(rec.products.map((p: any) => [p.tradeName, p.mixName, p.ratePer1000, p.methodName])).toEqual([
      ["Sample Fertilizer", null, 3, "Spreader (not mixed)"], ["Sample Pre-Emergent", "Spring tank", 0.6, "Backpack 1gal/1000ft"], ["Sample Surfactant", "Spring tank", 0.2, "Backpack 1gal/1000ft"],
    ]);
    // Later changes don't touch the completed one.
    await call("PUT", `/chemical-tracking/mixes/${mix.id}`, "owner", { name: "Spring tank", applicationMethodId: pack, items: [{ productId: ID.pre, ratePer1000: 0.7 }] });
    expect((await call("GET", `/chemical-records/${r.id}`, "owner")).body.products[1].ratePer1000).toBe(0.6);
    // Off the service, the mix can be removed.
    await call("PUT", `/chemical-tracking/services/${ID.svc2}/mixes`, "owner", { mixes: [] });
    expect((await call("DELETE", `/chemical-tracking/mixes/${mix.id}`, "owner")).status).toBe(200);
  });
});

describe("record filters, monthly totals and exports", () => {
  it("finds records by property, Map Code, product and applicator", async () => {
    const ids = async (qs: string) => ((await call("GET", `/chemical-records?status=all&${qs}`, "owner")).body as any[]).map((r) => r.customerName).sort();
    expect(await ids("q=bob")).toEqual(["Bob Example", "Bob Example"]);
    expect(await ids("q=Cal%20St")).toEqual(["Cal Example"]);
    expect(await ids("mapCode=n12")).toEqual(["Bob Example", "Bob Example"]);
    expect(await ids(`applicatorId=${ID.ana}`)).toEqual(["Cal Example"]);
    expect(await ids(`productId=${ID.surf}`)).toEqual(["Amy Example", "Bob Example"]); // both got the surfactant mix
    expect(await ids("q=%25")).toEqual([]); // a literal %, not "anything"
    expect((await call("GET", "/chemical-records/map-codes", "owner")).body).toEqual(["N12"]);
  });

  it("totals each product by month", async () => {
    const m = (await call("GET", `/chemical-records/monthly?applicatorId=${ID.ana}`, "owner")).body;
    expect(m).toEqual([]); // Ana's only record (Cal's lawn, no size yet) has no products on it
    const all = (await call("GET", "/chemical-records/monthly", "owner")).body as any[];
    const surf = all.find((r) => r.tradeName === "Sample Surfactant");
    expect([surf.month, surf.unit, +surf.amount.toFixed(3), surf.applications]).toEqual([today.slice(0, 7), "ounces liquid", 3.7, 2]); // 2.5 + 1.2
    const byLeo = (await call("GET", `/chemical-records/monthly?applicatorId=${ID.leo}&productId=${ID.surf}`, "owner")).body as any[];
    expect(byLeo.map((r) => r.tradeName)).toEqual(["Sample Surfactant"]);
    const csv = (await call("GET", "/chemical-records/monthly.csv", "owner")).body as string;
    expect(csv).toContain("Month,Product (trade name),EPA reg #,Total applied,Unit,Applications");
  });

  it("exports PDFs of the records and the monthly totals", async () => {
    for (const url of ["/chemical-records/export.pdf?q=bob", "/chemical-records/monthly.pdf", "/chemical-records/export.pdf?q=nobody"]) {
      const res = await app.inject({ method: "GET", url, headers: { authorization: `Bearer ${T.owner}` } });
      expect(res.statusCode).toBe(200);
      expect(res.headers["content-type"]).toBe("application/pdf");
      expect(res.rawPayload.subarray(0, 5).toString()).toBe("%PDF-");
    }
    expect((await app.inject({ method: "GET", url: "/chemical-records/export.pdf", headers: { authorization: `Bearer ${T.mgr}` } })).statusCode).toBe(403);
  });
});

describe("what needs attention", () => {
  it("counts records missing something, notices to print and certifications running out", async () => {
    const in30 = new Date(Date.parse(`${today}T12:00:00Z`) + 30 * 86_400_000).toISOString().slice(0, 10);
    await call("PUT", `/chemical-records/applicators/${ID.leo}`, "owner", { certNo: "C-1", expiresOn: in30, categories: "3A" });
    await call("PUT", `/chemical-records/applicators/${ID.ana}`, "owner", { certNo: "C-2", expiresOn: "2030-01-01", categories: "3A" });
    const cal = (await call("GET", `/chemical-records?visitId=${ID.woCal}`, "owner")).body[0];
    await call("POST", `/chemical-tracking/records/${cal.id}/notice`, "owner", { channel: "printed" });
    const a = (await call("GET", "/chemical-tracking/attention", "owner")).body;
    expect(a.records.count).toBeGreaterThan(0); // no license # on the company, no weather
    expect(a.certs).toEqual([{ id: ID.leo, name: "Leo Tech", certNo: "C-1", expiresOn: in30, expired: false }]);
    expect(a.notices).toEqual({ toPrint: 1, failed: 0 });
    expect((await call("GET", "/chemical-tracking/attention", "mgr")).status).toBe(403);
  });
});
