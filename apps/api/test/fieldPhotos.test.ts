/**
 * What a tech sees and adds on a stop, from the phone app: a label on a work order photo (before, after, problem,
 * proof of service), the property's own tags beside the work order's (on the stop and on the dispatch board), and
 * the lawn picture (the property's measurement, opened through a short-lived link with no sign-in).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { sql } from "drizzle-orm";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { resetImageryCache } from "../src/lib/imagery";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@fieldphotos.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};
let today = "";

async function call(method: string, url: string, who: string | null, payload?: unknown, headers: Record<string, string> = {}) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: { ...(who ? { authorization: `Bearer ${T[who]}` } : {}), ...headers } });
  let body: any = null;
  try { body = res.json(); } catch { body = res.rawPayload; }
  return { status: res.statusCode, body };
}
/** A photo as the phone sends it: the fields first, then the file. */
function photo(name: string, fields: Record<string, string> = {}, type = "image/jpeg") {
  const boundary = "----fieldphotos";
  const parts = Object.entries(fields).map(([k, v]) => Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
  const payload = Buffer.concat([...parts, Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: ${type}\r\n\r\n`), Buffer.alloc(1200, 3), Buffer.from(`\r\n--${boundary}--\r\n`)]);
  return { payload, headers: { "content-type": `multipart/form-data; boundary=${boundary}` } };
}
const upload = (who: string, visitId: string, name: string, fields?: Record<string, string>) => { const p = photo(name, fields); return call("POST", `/visits/${visitId}/files`, who, p.payload, p.headers); };

beforeAll(async () => {
  // The aerial photo list as if just read from OKMaps, so the lawn picture never waits on the state's map server.
  resetImageryCache({ at: Date.now(), error: null, found: { leafOff: [{ year: 2025, layer: "ogi:Aerial2025_Composite" }], naip: [{ year: 2025, layer: "ogi:NAIP2025_Statewide_Composite" }] } });
  app = await buildApp({ logger: false });
  const s = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Field Co", firstName: "Pat", lastName: "Owner", email: email("owner"), password: "password123" } })).json();
  T.owner = s.token;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  await call("PUT", "/company", "owner", { name: "Field Co", addressLine1: "1 Main", city: "Norman", state: "OK", zip: "73069", phone: "(405) 555-0900", email: "office@fieldphotos.test", timezone: "America/Chicago" });
  for (const [key, first, role] of [["office", "Olive", "manager"], ["tech", "Tad", "employee"], ["other", "Otis", "employee"]] as const) {
    const e = await call("POST", "/employees", "owner", { firstName: first, lastName: "Field", email: email(key), password: "password123", role });
    expect(e.status, JSON.stringify(e.body)).toBe(200);
    ID[key] = e.body.id;
    T[key] = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email(key), password: "password123" } })).json().token;
  }
  today = (await call("GET", "/my-day", "office")).body.today;
  ID.dog = (await call("POST", "/crm/tags", "owner", { name: "Dog in yard", color: "red" })).body.id;
  ID.gate = (await call("POST", "/crm/tags", "owner", { name: "Locked gate" })).body.id;
  ID.rush = (await call("POST", "/crm/tags", "owner", { name: "Rush" })).body.id;
  const c = await call("POST", "/customers", "office", { firstName: "Cal", lastName: "Customer", email: email("cal"), property: { street: "5 Elm St", city: "Norman", zip: "73069", tagIds: [ID.dog, ID.gate] } });
  expect(c.status, JSON.stringify(c.body)).toBe(200);
  ID.cal = c.body.id; ID.home = c.body.propertyId;
  // The tags are on the property whichever way the form took them.
  await db.execute(sql`update properties set tag_ids = ${sql.raw(`ARRAY['${ID.dog}','${ID.gate}']::uuid[]`)}, lat = 35.2226, lng = -97.4395 where id = ${ID.home}`);
  const v = await call("POST", "/visits", "office", { title: "Weed control", customerId: ID.cal, propertyId: ID.home, date: today, assigneeIds: [ID.tech], tagIds: [ID.rush], lines: [{ description: "Weed control", quantity: 1, unitPriceCents: 5000 }] });
  expect(v.status, JSON.stringify(v.body)).toBe(200);
  ID.visit = v.body.id;
});

afterAll(async () => {
  await app.close();
  await pool.end();
});

describe("a label on a work order photo", () => {
  it("is taken from the phone when the photo is added, shows in the list, and can be changed or cleared", async () => {
    const before = await upload("tech", ID.visit, "front.jpg", { label: "before" });
    expect(before.status, JSON.stringify(before.body)).toBe(200);
    expect(before.body).toMatchObject({ fileName: "front.jpg", label: "before" });
    // No label, and a word that isn't one of the four: the photo is kept with none.
    expect((await upload("tech", ID.visit, "plain.jpg")).body.label).toBeNull();
    expect((await upload("tech", ID.visit, "odd.jpg", { label: "selfie" })).body.label).toBeNull();
    const problem = await upload("tech", ID.visit, "grubs.jpg", { label: "problem", caption: "Grubs by the fence" });
    expect(problem.body).toMatchObject({ label: "problem", caption: "Grubs by the fence" });
    const list = (await call("GET", `/visits/${ID.visit}/files`, "office")).body;
    expect(list.map((f: any) => [f.fileName, f.label])).toEqual([["front.jpg", "before"], ["plain.jpg", null], ["odd.jpg", null], ["grubs.jpg", "problem"]]);

    // The office relabels one, labels another, and clears one; the caption is left alone when only the label is sent.
    expect((await call("PATCH", `/visits/${ID.visit}/files/${problem.body.id}`, "office", { label: "proof" })).body).toMatchObject({ label: "proof", caption: "Grubs by the fence" });
    const plain = list.find((f: any) => f.fileName === "plain.jpg");
    expect((await call("PATCH", `/visits/${ID.visit}/files/${plain.id}`, "office", { label: "after" })).body.label).toBe("after");
    expect((await call("PATCH", `/visits/${ID.visit}/files/${before.body.id}`, "office", { label: null })).body.label).toBeNull();
    expect((await call("PATCH", `/visits/${ID.visit}/files/${before.body.id}`, "office", { caption: "Front bed" })).body).toMatchObject({ label: null, caption: "Front bed" });
    expect((await call("PATCH", `/visits/${ID.visit}/files/${before.body.id}`, "office", { label: "sideways" })).status).toBe(400);
    // Someone who isn't on the work order can't add or relabel (it isn't theirs to see).
    expect((await upload("other", ID.visit, "nope.jpg", { label: "before" })).status).toBe(404);
    expect((await call("PATCH", `/visits/${ID.visit}/files/${plain.id}`, "other", { label: "problem" })).status).toBe(404);
  });
});

describe("the property's tags on a stop", () => {
  it("come with the work order beside its own tags, for the tech and on the dispatch board", async () => {
    const mine = (await call("GET", `/visits?mine=true&status=active&to=${today}`, "tech")).body.items.find((v: any) => v.id === ID.visit);
    expect(mine.tags.map((t: any) => t.name)).toEqual(["Rush"]);
    expect(mine.property.tags.map((t: any) => t.name)).toEqual(["Dog in yard", "Locked gate"]);
    expect(mine.property.tags[0]).toMatchObject({ id: ID.dog, color: "red" });
    expect(mine.property.hasLawnPicture).toBe(false);
    const board = (await call("GET", `/dispatch?from=${today}&to=${today}`, "office")).body;
    const stop = board.events.find((e: any) => e.id === ID.visit);
    expect(stop.tagIds).toEqual([ID.rush]);
    expect(stop.propertyTagIds).toEqual([ID.dog, ID.gate]);
  });
});

describe("the lawn picture", () => {
  it("opens from a link that needs no sign-in, only for a property with a measurement, and only for a while", async () => {
    // Nothing measured yet: no link, and the stop doesn't offer one.
    expect((await call("POST", `/lawn-picture/${ID.home}/link`, "tech", {})).body.error).toMatch(/has no lawn picture yet/);
    const yard = {
      name: "5 Elm St", address: "5 Elm St, Norman, OK", lat: 35.2226, lng: -97.4395, zoom: 20, imagery: "Oklahoma 2025 leaf-off", pinLat: 35.2229, pinLng: -97.4391,
      shapes: [
        { id: "a", kind: "turf", zone: "front", label: "Front", points: [[35.2226, -97.4395], [35.2235, -97.4395], [35.2235, -97.4384], [35.2226, -97.4384]] },
        { id: "b", kind: "cut", points: [[35.2227, -97.4394], [35.2228, -97.4394], [35.2228, -97.4393]] },
      ],
    };
    const m = await call("POST", "/measurements", "office", yard);
    expect(m.status, JSON.stringify(m.body)).toBe(200);
    expect((await call("POST", `/properties/${ID.home}/measurement`, "office", { measurementId: m.body.id })).status).toBe(200);
    const mine = (await call("GET", `/visits?mine=true&status=active&to=${today}`, "tech")).body.items.find((v: any) => v.id === ID.visit);
    expect(mine.property.hasLawnPicture).toBe(true);

    const link = await call("POST", `/lawn-picture/${ID.home}/link`, "tech", {});
    expect(link.status, JSON.stringify(link.body)).toBe(200);
    expect(link.body.path).toMatch(/^\/lawn\?t=[\w.-]+$/);
    expect(link.body.minutes).toBe(15);
    const token = link.body.path.split("t=")[1];
    // The page's data, with no session.
    const seen = await call("GET", `/public/lawn?t=${token}`, null);
    expect(seen.status, JSON.stringify(seen.body)).toBe(200);
    expect(seen.body).toMatchObject({ company: "Field Co", address: "5 Elm St, Norman, OK 73069", measurement: { id: m.body.id, imagery: "Oklahoma 2025 leaf-off" } });
    expect(seen.body.measurement.shapes.map((s: any) => [s.kind, s.zone ?? null])).toEqual([["turf", "front"], ["cut", null]]);
    expect(seen.body.sizes.total).toBeGreaterThan(0);
    expect(seen.body.sizes.front).toBeGreaterThan(0);
    expect(Array.isArray(seen.body.sources)).toBe(true);
    // The link opens the picture and nothing else: it isn't a sign-in.
    expect((await call("GET", "/customers", null, undefined, { authorization: `Bearer ${token}` })).status).toBe(401);
    // A made-up or tampered link, another kind of link, and another company's property all get nothing.
    expect((await call("GET", "/public/lawn?t=nonsense", null)).body.error).toMatch(/This link has expired/);
    expect((await call("GET", `/public/lawn?t=${token.slice(0, -3)}abc`, null)).status).toBe(404);
    expect((await call("GET", `/public/lawn?t=${T.tech}`, null)).status).toBe(404);
    const other = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Elsewhere Co", firstName: "Eve", lastName: "Else", email: email("else"), password: "password123" } })).json();
    T.else = other.token;
    await call("PUT", "/auth/policy", "else", { twoFactorRequiredFor: "none" });
    expect((await call("POST", `/lawn-picture/${ID.home}/link`, "else", {})).status).toBe(404);
    // The picture is taken off the property: the link stops showing it.
    await db.execute(sql`update properties set measurement_id = null where id = ${ID.home}`);
    expect((await call("GET", `/public/lawn?t=${token}`, null)).body.error).toMatch(/no lawn picture any more/);
  });
});

describe("a photo the phone kept until it had a signal", () => {
  it("is added once however many times it's sent, and says when it was taken and where", async () => {
    const v = await call("POST", "/visits", "office", { title: "Grub control", customerId: ID.cal, propertyId: ID.home, date: today, assigneeIds: [ID.tech], lines: [{ description: "Grub control", quantity: 1, unitPriceCents: 5000 }] });
    expect(v.status, JSON.stringify(v.body)).toBe(200);
    const id = v.body.id as string;
    const taken = new Date(Date.now() - 3 * 3_600_000).toISOString();
    // The phone's own id comes with the photo. The answer to the first try is lost; the phone sends it again.
    const first = await upload("tech", id, "grubs.jpg", { clientId: "mb1x2y3z-abcdefgh12345678", label: "problem", takenAt: taken, lat: "35.2226", lng: "-97.4395", accuracy: "12" });
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    const again = await upload("tech", id, "grubs.jpg", { clientId: "mb1x2y3z-abcdefgh12345678", label: "problem", takenAt: taken });
    expect(again.status).toBe(200);
    expect(again.body.id).toBe(first.body.id);
    expect((await call("GET", `/visits/${id}/files`, "office")).body).toHaveLength(1);
    // When it was taken (hours before it arrived), and where: on the property's pin.
    expect(first.body).toMatchObject({ label: "problem", takenAt: taken, location: { lat: 35.2226, lng: -97.4395, accuracy: 12 } });
    const listed = (await call("GET", `/visits/${id}/files`, "office")).body[0];
    expect(listed).toMatchObject({ takenAt: taken, location: { lat: 35.2226, lng: -97.4395, accuracy: 12, away: 0 } });
    // A different photo has a different id; one with no usable id is simply added.
    const far = await upload("tech", id, "street.jpg", { clientId: "mb1x2y3z-zzzzzzzz87654321", lat: "35.2326", lng: "-97.4395" });
    expect(far.body.id).not.toBe(first.body.id);
    expect((await call("GET", `/visits/${id}/files`, "office")).body.find((f: any) => f.id === far.body.id).location.away).toBeGreaterThan(1000);
    await upload("tech", id, "a.jpg", { clientId: "short" });
    await upload("tech", id, "a.jpg", { clientId: "short" });
    expect((await call("GET", `/visits/${id}/files`, "office")).body).toHaveLength(4);
    // A time or place that can't be right is left off, and the photo is still kept.
    const odd = await upload("tech", id, "odd.jpg", { clientId: "mb1x2y3z-oddoddodd0000001", takenAt: "next Tuesday", lat: "135", lng: "-97" });
    expect(odd.body).toMatchObject({ takenAt: null, location: null });
    const future = await upload("tech", id, "future.jpg", { clientId: "mb1x2y3z-future0000000001", takenAt: new Date(Date.now() + 5 * 86_400_000).toISOString(), lat: "0", lng: "0" });
    expect(future.body).toMatchObject({ takenAt: null, location: null });
    // The property's gallery carries the same facts.
    const gallery = (await call("GET", `/property-photos/${ID.home}`, "office")).body.photos.find((p: any) => p.id === first.body.id);
    expect(gallery).toMatchObject({ takenAt: taken, location: { lat: 35.2226, lng: -97.4395, away: 0 } });
  });

  it("a retry of a photo that did arrive is answered even when the work order is full; a new one is refused", async () => {
    const v = await call("POST", "/visits", "office", { title: "Full", customerId: ID.cal, propertyId: ID.home, date: today, assigneeIds: [ID.tech], lines: [{ description: "Full", quantity: 1, unitPriceCents: 100 }] });
    const id = v.body.id as string;
    const first = await upload("tech", id, "first.jpg", { clientId: "mb1x2y3z-first00000000001" });
    for (let i = 1; i < 40; i++) expect((await upload("tech", id, `p${i}.jpg`)).status).toBe(200);
    expect((await upload("tech", id, "one-too-many.jpg", { clientId: "mb1x2y3z-toomany000000001" })).body.error).toBe("A work order can have up to 40 photos and documents");
    const again = await upload("tech", id, "first.jpg", { clientId: "mb1x2y3z-first00000000001" });
    expect(again.status).toBe(200);
    expect(again.body.id).toBe(first.body.id);
  });
});
