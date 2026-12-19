/**
 * Route sheets: each tech's stops for a day, in their route's order (else by time), with the address,
 * the customer and tenants with phone numbers, each service with its size and notes, and every note
 * for the stop. A tech sees only their own; the office prints anyone's, or everyone's and the work
 * nobody is on. The same sheets print as a PDF, one tech to a page.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { dispatchRoutes, dispatchStops, properties, propertyContacts } from "../src/db/schema";
import { flushNotifications, setPushTransport } from "../src/lib/notify";
import { recordOps } from "./pdfOps";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@routesheet.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};
let today = "", tomorrow = "", companyId = "";

async function call(method: string, url: string, who: string, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: { authorization: `Bearer ${T[who]}` } });
  let body: any = null;
  try { body = res.json(); } catch { body = res.body; }
  return { status: res.statusCode, body, headers: res.headers };
}
const wo = async (title: string, o: { people?: string[]; startTime?: string; date?: string; notes?: string; lines?: object[] } = {}) => (await call("POST", "/visits", "owner", {
  title, customerId: ID.jane, propertyId: ID.janeProp, date: o.date ?? today, ...(o.startTime ? { startTime: o.startTime } : {}), notes: o.notes,
  lines: o.lines ?? [{ serviceTypeId: ID.fert, description: "Fertilizer round", quantity: 1, unitPriceCents: 5000, budgetedHours: 0.5 }], assigneeIds: o.people ?? [],
})).body.id as string;

beforeAll(async () => {
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  app = await buildApp({ logger: false });
  const signup = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Route Co", firstName: "Rae", lastName: "Owner", email: email("owner"), password: "password123" } })).json();
  T.owner = signup.token; companyId = signup.company.id;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  for (const [who, first] of [["ann", "Ann"], ["bo", "Bo"]] as const) {
    ID[who] = (await call("POST", "/employees", "owner", { firstName: first, lastName: "Tech", email: email(who), password: "password123", role: "employee" })).body.id;
    T[who] = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email(who), password: "password123" } })).json().token;
  }
  await call("POST", "/crm/sample-customers", "owner", {});
  ID.jane = (await call("GET", "/customers?q=jane", "owner")).body.rows[0].id;
  ID.janeProp = (await call("GET", `/customers/${ID.jane}`, "owner")).body.properties[0].id;
  today = (await call("GET", "/todos?limit=1", "owner")).body.today;
  tomorrow = new Date(Date.parse(`${today}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  await db.update(properties).set({ gateCode: "1357", pets: "Dog (friendly)", accessNotes: "Side gate sticks", notes: "Sprinklers run Tue/Fri", lawnSqFt: 8000 }).where(eq(properties.id, ID.janeProp));
  await db.insert(propertyContacts).values({ companyId, propertyId: ID.janeProp, name: "Tina Tenant", relation: "Tenant", cellPhone: "4055550111", notes: "Works nights; knock softly" });
  ID.fert = (await call("POST", "/service-types", "owner", { name: "Fertilizer", description: "Blow off the driveway after", pricing: "flat", priceCents: 5000, incomeAccountCode: "4000" })).body.id;
});

afterAll(async () => { await app.close(); await flushNotifications(); await pool.end(); });

describe("route sheets", () => {
  it("a tech's sheet: their stops in route order, with who's there, sizes and every note", async () => {
    ID.late = await wo("Late stop", { people: [ID.ann], startTime: "10:00", notes: "Bring the small spreader" });
    ID.early = await wo("Early stop", { people: [ID.ann], startTime: "08:00" });
    ID.bos = await wo("Bo's stop", { people: [ID.bo], startTime: "09:00", lines: [{ serviceTypeId: ID.fert, description: "Fertilizer round", quantity: 1, unitPriceCents: 5000, budgetedHours: 0.5, lawnArea: "front" }] });
    ID.nobody = await wo("Nobody's stop");
    const skipped = await wo("Skipped stop", { people: [ID.ann] });
    await call("POST", `/visits/${skipped}/skip`, "owner", { reason: "Rain" });
    await wo("Tomorrow's stop", { people: [ID.ann], date: tomorrow });
    await call("POST", `/visits/${ID.late}/tech-notes`, "owner", { body: "Call before arriving" });

    // By time with no route…
    let mine = (await call("GET", `/visits/route-sheet?date=${today}`, "ann")).body;
    expect(mine.sheets.map((s: any) => [s.employee.name, s.stops.map((x: any) => x.title)])).toEqual([["Ann Tech", ["Early stop", "Late stop"]]]);
    // …and in the route's order once the dispatch board has one.
    const [route] = await db.insert(dispatchRoutes).values({ companyId, date: today }).returning();
    await db.insert(dispatchStops).values([{ routeId: route.id, visitId: ID.late, stopOrder: 1 }, { routeId: route.id, visitId: ID.early, stopOrder: 2 }]);
    mine = (await call("GET", `/visits/route-sheet?date=${today}`, "ann")).body;
    expect(mine.techs).toBeUndefined();
    const [sheet] = mine.sheets;
    expect(sheet.stops.map((x: any) => [x.stop, x.title])).toEqual([[1, "Late stop"], [2, "Early stop"]]);
    expect(sheet.budgetedHours).toBe(1);
    const stop = sheet.stops[0];
    expect(stop).toMatchObject({ number: expect.stringMatching(/^WO-/), time: "10:00 AM", lawnSqFt: 8000 });
    expect(stop.address).toContain(",");
    expect(stop.customer.name).toMatch(/Jane/);
    expect(stop.people).toEqual([{ name: "Tina Tenant", relation: "Tenant", phones: ["(405) 555-0111"], notes: "Works nights; knock softly" }]);
    expect(stop.services).toEqual([{ name: "Fertilizer round", sqFt: 8000, treatedArea: "Lawn", treat: "Entire lawn", notes: "Blow off the driveway after", hours: 0.5 }]);
    expect(stop.notes).toEqual([
      { label: "For the tech", text: "Call before arriving" },
      { label: "Work order", text: "Bring the small spreader" },
      { label: "Access", text: "Side gate sticks" },
      { label: "Gate code", text: "1357" },
      { label: "Pets", text: "Dog (friendly)" },
      { label: "Property", text: "Sprinklers run Tue/Fri" },
    ]);
  });

  it("a tech only ever gets their own; the office gets anyone's, or everyone's and the work nobody is on", async () => {
    const asked = (await call("GET", `/visits/route-sheet?date=${today}&employeeId=${ID.bo}`, "ann")).body;
    expect(asked.sheets.map((s: any) => s.employee.name)).toEqual(["Ann Tech"]);
    const all = (await call("GET", `/visits/route-sheet?date=${today}`, "owner")).body;
    expect(all.sheets.map((s: any) => [s.employee?.name ?? null, s.stops.map((x: any) => x.title)])).toEqual([
      ["Ann Tech", ["Late stop", "Early stop"]],
      ["Bo Tech", ["Bo's stop"]],
      [null, ["Nobody's stop"]],
    ]);
    expect(all.techs).toEqual({ people: [{ id: ID.ann, name: "Ann Tech" }, { id: ID.bo, name: "Bo Tech" }], unassigned: 1 });
    const bo = (await call("GET", `/visits/route-sheet?date=${today}&employeeId=${ID.bo}`, "owner")).body;
    expect(bo.sheets.map((s: any) => s.employee.name)).toEqual(["Bo Tech"]);
    // The part of the lawn to treat comes after the size, so a front-only round says so.
    expect(bo.sheets[0].stops[0].services.map((x: any) => x.treat)).toEqual(["Front lawn only"]);
    expect((await call("GET", `/visits/route-sheet?date=${tomorrow}`, "ann")).body.sheets[0].stops.map((x: any) => x.title)).toEqual(["Tomorrow's stop"]);
  });

  it("prints as a PDF: each tech's sheet on its own page, with the stop's details and notes", async () => {
    let res: Awaited<ReturnType<typeof call>> | null = null;
    const ops = await recordOps(async () => { res = await call("GET", `/visits/route-sheet.pdf?date=${today}`, "owner"); });
    expect(res!.status).toBe(200);
    expect(res!.headers["content-type"]).toBe("application/pdf");
    const words = ops.filter((o) => / text /.test(o)).map((o) => [o.split(" ")[0], JSON.parse(o.slice(o.indexOf('"'), o.lastIndexOf('"') + 1)) as string] as const);
    const on = (page: string) => words.filter(([p]) => p === page).map(([, w]) => w);
    expect(on("p1")).toEqual(expect.arrayContaining(["Route Sheet", "Ann Tech", "Gate code:", "1357", "Call before arriving", "Tina Tenant (tenant) · (405) 555-0111 · Works nights; knock softly"]));
    expect(on("p1").some((w) => w === "Fertilizer round · 8,000 sq ft, Lawn · Entire lawn")).toBe(true);
    expect(on("p2")).toEqual(expect.arrayContaining(["Bo Tech"]));
    expect(on("p3")).toEqual(expect.arrayContaining(["Not assigned to anyone"]));
    // A tech's PDF is only theirs.
    const mine = await recordOps(async () => { await call("GET", `/visits/route-sheet.pdf?date=${today}`, "bo"); });
    const names = mine.filter((o) => / text "(Ann|Bo) Tech"/.test(o)).map((o) => o.match(/"(\w+ Tech)"/)![1]);
    expect([...new Set(names)]).toEqual(["Bo Tech"]);
  });
});

describe("the phone app's own list (Today)", () => {
  it("has every stop of a crew you lead, even one you're not on, and nobody else's", async () => {
    const crew = await call("POST", "/crews", "owner", { name: "Truck 7", leadId: ID.ann, memberIds: [ID.bo] });
    expect(crew.status).toBe(200);
    const made = await call("POST", "/visits", "owner", {
      title: "Crew stop", customerId: ID.jane, propertyId: ID.janeProp, date: today, crewId: crew.body.id,
      lines: [{ serviceTypeId: ID.fert, description: "Fertilizer round", quantity: 1, unitPriceCents: 5000, budgetedHours: 0.5 }], assigneeIds: [ID.bo],
    });
    expect(made.status).toBe(200);
    const mine = async (who: string) => ((await call("GET", `/visits?mine=true&status=active&to=${tomorrow}`, who)).body.items as any[]).map((v) => v.id);
    expect(await mine("bo")).toContain(made.body.id);
    expect(await mine("ann")).toContain(made.body.id);
    const other = (await call("POST", "/employees", "owner", { firstName: "Cy", lastName: "Tech", email: email("cy"), password: "password123", role: "employee" })).body.id;
    T.cy = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email("cy"), password: "password123" } })).json().token;
    expect(other).toBeTruthy();
    expect(await mine("cy")).not.toContain(made.body.id);
    // Put on the crew afterwards (Crews page): the crew's stops are theirs at once, though nobody assigned them.
    expect((await call("PUT", `/crews/${crew.body.id}`, "owner", { name: "Truck 7", leadId: ID.ann, memberIds: [ID.bo, other] })).status).toBe(200);
    expect(await mine("cy")).toContain(made.body.id);
    expect((await call("GET", `/visits/${made.body.id}`, "cy")).status).toBe(200);
  });
});
