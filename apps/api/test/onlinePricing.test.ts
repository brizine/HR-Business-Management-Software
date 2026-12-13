/**
 * The customer-measured price on the Price List (the instant estimate's): saved with each size-priced service,
 * kept when a save doesn't send it, and set for every size-priced service at once.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app";
import { pool } from "../src/db";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@onlineprice.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};

async function call(method: string, url: string, who: string, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: { authorization: `Bearer ${T[who]}` } });
  let body: any = null;
  try { body = res.json(); } catch { body = res.rawPayload; }
  return { status: res.statusCode, body };
}

const tiers = [{ fromSqFt: 3000, ratePer1000Cents: 650 }, { fromSqFt: 6000, ratePer1000Cents: 625 }];
const round = (name: string, extra: Record<string, unknown> = {}) => ({ name, pricing: "tiered", minimumCents: 3800, tiers, bandSizeSqFt: 500, roundToCents: 50, ...extra });
const own = { minimumCents: 4500, tiers: [{ fromSqFt: 3000, ratePer1000Cents: 700 }], bandSizeSqFt: null, bandPricePoint: 0.5, roundToCents: 100, maxAutoSqFt: 20000 };
const get = async (id: string) => (await call("GET", "/service-types?all=1", "owner")).body.find((s: any) => s.id === id);

beforeAll(async () => {
  app = await buildApp({ logger: false });
  T.owner = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Online Price Co", firstName: "Sam", lastName: "Owner", email: email("owner"), password: "password123" } })).json().token;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  ID.office = (await call("POST", "/employees", "owner", { firstName: "Office", lastName: "Person", email: email("office"), password: "password123", role: "manager" })).body.id;
  T.office = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email("office"), password: "password123" } })).json().token;
});

afterAll(async () => {
  await app.close();
  await pool.end();
});

describe("customer-measured price on the Price List", () => {
  it("starts the same as the regular price", async () => {
    const r = await call("POST", "/service-types", "owner", round("Early Spring"));
    expect(r.status).toBe(200);
    ID.spring = r.body.id;
    expect(r.body).toMatchObject({ onlinePricing: "same", onlinePercent: 0, onlineMatrix: null });
  });

  it("saves a percent, and keeps it when a save doesn't send it", async () => {
    let r = await call("PUT", `/service-types/${ID.spring}`, "owner", round("Early Spring", { onlinePricing: "percent", onlinePercent: 8 }));
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ onlinePricing: "percent", onlinePercent: 8 });
    // A save from somewhere that doesn't know about it (an older screen, the API) leaves it as it was.
    r = await call("PUT", `/service-types/${ID.spring}`, "owner", round("Early Spring", { minimumCents: 3900 }));
    expect(r.body).toMatchObject({ minimumCents: 3900, onlinePricing: "percent", onlinePercent: 8 });
  });

  it("saves its own rate matrix, and refuses one that's missing or out of order", async () => {
    let r = await call("PUT", `/service-types/${ID.spring}`, "owner", round("Early Spring", { onlinePricing: "own", onlineMatrix: null }));
    expect(r.status).toBe(400);
    expect(JSON.stringify(r.body)).toContain("Fill in its own rate matrix");
    r = await call("PUT", `/service-types/${ID.spring}`, "owner", round("Early Spring", { onlinePricing: "own", onlineMatrix: { ...own, tiers: [{ fromSqFt: 6000, ratePer1000Cents: 600 }, { fromSqFt: 3000, ratePer1000Cents: 500 }] } }));
    expect(r.status).toBe(400);
    expect(JSON.stringify(r.body)).toContain("Each tier must start after the one before");
    r = await call("PUT", `/service-types/${ID.spring}`, "owner", round("Early Spring", { onlinePricing: "own", onlineMatrix: own }));
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ onlinePricing: "own", onlineMatrix: { minimumCents: 4500, maxAutoSqFt: 20000, tiers: [{ fromSqFt: 3000, ratePer1000Cents: 700 }] } });
    expect((await get(ID.spring)).onlineMatrix).toMatchObject({ roundToCents: 100 });
  });

  it("is changed only by an admin", async () => {
    expect((await call("PUT", `/service-types/${ID.spring}`, "office", round("Early Spring", { onlinePricing: "same" }))).status).toBe(403);
    expect((await call("PUT", "/service-types/online-pricing", "office", { mode: "same" })).status).toBe(403);
  });

  it("sets every size-priced service at once, keeping one with its own matrix unless asked", async () => {
    ID.late = (await call("POST", "/service-types", "owner", round("Late Spring"))).body.id;
    ID.per = (await call("POST", "/service-types", "owner", { name: "Grub control", pricing: "per_thousand", priceCents: 425, minimumCents: 4000 })).body.id;
    ID.flat = (await call("POST", "/service-types", "owner", { name: "Service call", pricing: "flat", priceCents: 4500 })).body.id;
    ID.product = (await call("POST", "/service-types", "owner", { name: "Bag of seed", kind: "product", pricing: "flat", priceCents: 6000 })).body.id;

    let r = await call("PUT", "/service-types/online-pricing", "owner", { mode: "percent", percent: 10 });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ changed: 2, keptOwn: 1 });
    expect(await get(ID.late)).toMatchObject({ onlinePricing: "percent", onlinePercent: 10 });
    expect(await get(ID.per)).toMatchObject({ onlinePricing: "percent", onlinePercent: 10 });
    expect(await get(ID.spring)).toMatchObject({ onlinePricing: "own" });
    expect(await get(ID.flat)).toMatchObject({ onlinePricing: "same", onlinePercent: 0 });
    expect(await get(ID.product)).toMatchObject({ onlinePricing: "same", onlinePercent: 0 });

    r = await call("PUT", "/service-types/online-pricing", "owner", { mode: "same", percent: 10, includeOwn: true });
    expect(r.body).toEqual({ changed: 3, keptOwn: 0 });
    for (const id of [ID.spring, ID.late, ID.per]) expect(await get(id)).toMatchObject({ onlinePricing: "same", onlinePercent: 0 });
    // Its own matrix is still kept on the service, ready if it's chosen again.
    expect((await get(ID.spring)).onlineMatrix).toMatchObject({ minimumCents: 4500 });

    expect((await call("PUT", "/service-types/online-pricing", "owner", { mode: "percent", percent: -60 })).status).toBe(400);
    expect((await call("PUT", "/service-types/online-pricing", "owner", { mode: "own" })).status).toBe(400);
  });

  it("only touches its own company's services", async () => {
    const other = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Other Co", firstName: "Oli", lastName: "Other", email: email("other"), password: "password123" } })).json().token;
    T.other = other;
    await call("PUT", "/auth/policy", "other", { twoFactorRequiredFor: "none" });
    const theirs = (await call("POST", "/service-types", "other", round("Their Round"))).body.id;
    await call("PUT", "/service-types/online-pricing", "owner", { mode: "percent", percent: 5 });
    const list = (await call("GET", "/service-types?all=1", "other")).body;
    expect(list.find((s: any) => s.id === theirs)).toMatchObject({ onlinePricing: "same", onlinePercent: 0 });
  });
});
