/**
 * Notes from the field (a tech's note to the office from a stop: about this visit, or about every visit at the
 * property; read by the office only, and put into the property's notes when the office says so), and a property's
 * photos in one place (every picture from its work orders, for the office and for a tech with a stop there).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { sql } from "drizzle-orm";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { flushNotifications, setPushTransport } from "../src/lib/notify";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@fieldnotes.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};
let today = "";
const plus = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

async function call(method: string, url: string, who: string | null, payload?: unknown, headers: Record<string, string> = {}) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: { ...(who ? { authorization: `Bearer ${T[who]}` } : {}), ...headers } });
  let body: any = null;
  try { body = res.json(); } catch { body = res.rawPayload; }
  return { status: res.statusCode, body, type: String(res.headers["content-type"] ?? "") };
}
function file(name: string, fields: Record<string, string> = {}, type = "image/jpeg") {
  const boundary = "----fieldnotes";
  const parts = Object.entries(fields).map(([k, v]) => Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
  const payload = Buffer.concat([...parts, Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: ${type}\r\n\r\n`), Buffer.alloc(900, 5), Buffer.from(`\r\n--${boundary}--\r\n`)]);
  return { payload, headers: { "content-type": `multipart/form-data; boundary=${boundary}` } };
}
const upload = async (who: string, visitId: string, name: string, fields?: Record<string, string>, type?: string) => { const p = file(name, fields, type); const r = await call("POST", `/visits/${visitId}/files`, who, p.payload, p.headers); expect(r.status, JSON.stringify(r.body)).toBe(200); return r.body.id as string; };
const visit = async (key: string, b: Record<string, unknown>) => { const r = await call("POST", "/visits", "office", { lines: [{ description: "Weed control", quantity: 1, unitPriceCents: 5000 }], ...b }); expect(r.status, JSON.stringify(r.body)).toBe(200); ID[key] = r.body.id; };
const stop = async (who: string, id: string) => (await call("GET", `/visits?mine=true&status=active&to=${plus(today, 30)}`, who)).body.items.find((v: any) => v.id === id);

beforeAll(async () => {
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  app = await buildApp({ logger: false });
  const s = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Notes Co", firstName: "Pat", lastName: "Owner", email: email("owner"), password: "password123" } })).json();
  T.owner = s.token;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  await call("PUT", "/company", "owner", { name: "Notes Co", addressLine1: "1 Main", city: "Norman", state: "OK", zip: "73069", phone: "(405) 555-0950", email: "office@fieldnotes.test", timezone: "America/Chicago" });
  for (const [key, first, role] of [["office", "Olive", "manager"], ["tech", "Tad", "employee"], ["tech2", "Tess", "employee"], ["other", "Otis", "employee"]] as const) {
    const e = await call("POST", "/employees", "owner", { firstName: first, lastName: "Field", email: email(key), password: "password123", role });
    expect(e.status, JSON.stringify(e.body)).toBe(200);
    ID[key] = e.body.id;
    T[key] = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email(key), password: "password123" } })).json().token;
  }
  today = (await call("GET", "/my-day", "office")).body.today;
  const c = await call("POST", "/customers", "office", { firstName: "Cal", lastName: "Customer", email: email("cal"), property: { street: "5 Elm St", city: "Norman", zip: "73069" } });
  ID.cal = c.body.id; ID.home = c.body.propertyId;
  const d = await call("POST", "/customers", "office", { firstName: "Dee", lastName: "Different", email: email("dee"), property: { street: "9 Oak Ave", city: "Norman", zip: "73069" } });
  ID.dee = d.body.id; ID.deeHome = d.body.propertyId;
  await visit("today", { title: "Weed control", customerId: ID.cal, propertyId: ID.home, date: today, assigneeIds: [ID.tech, ID.tech2] });
  await visit("earlier", { title: "Grub control", customerId: ID.cal, propertyId: ID.home, date: plus(today, -20), assigneeIds: [ID.tech2] });
  await visit("elsewhere", { title: "Aeration", customerId: ID.dee, propertyId: ID.deeHome, date: today, assigneeIds: [ID.other] });
});

afterAll(async () => {
  await app.close();
  await flushNotifications();
  await pool.end();
});

describe("a note for the office from a stop", () => {
  it("is written by the crew on the work order, and read by the office only", async () => {
    expect((await call("POST", `/visits/${ID.today}/field-notes`, "tech", { body: "   " })).status).toBe(400);
    expect((await call("POST", `/visits/${ID.today}/field-notes`, "other", { body: "Not my stop" })).status).toBe(404);
    const sent = await call("POST", `/visits/${ID.today}/field-notes`, "tech", { body: "Customer asked about grubs. Might want a quote." });
    expect(sent.status, JSON.stringify(sent.body)).toBe(200);
    expect(sent.body).toMatchObject({
      body: "Customer asked about grubs. Might want a quote.", scope: "visit", by: "Tad Field", reviewedAt: null, sharedAt: null,
      visit: { id: ID.today, title: "Weed control", date: today }, property: { id: ID.home, address: "5 Elm St, Norman, OK 73069" }, customer: { id: ID.cal, name: "Cal Customer" },
    });
    ID.note = sent.body.id;
    // The people who run the schedule are told; the tech who wrote it isn't.
    await flushNotifications();
    const told = ((await call("GET", "/notifications", "office")).body.items as any[]).find((i) => i.title === "Note from the field");
    expect(told.body).toBe("Tad Field, 5 Elm St, Norman, OK 73069: Customer asked about grubs. Might want a quote.");
    expect(told.link).toEqual({ screen: "field-notes" });
    expect(((await call("GET", "/notifications", "tech")).body.items as any[]).some((i) => i.title === "Note from the field")).toBe(false);

    // The office's list, and nobody else's.
    const list = (await call("GET", "/field-notes", "office")).body;
    expect(list.waiting).toBe(1);
    expect(list.notes.map((n: any) => n.id)).toEqual([ID.note]);
    expect((await call("GET", "/field-notes", "tech")).status).toBe(403);
    expect((await call("GET", "/field-notes/count", "office")).body).toEqual({ waiting: 1 });
    // On the stop: the tech who wrote it sees it went; the other tech on the same stop doesn't see it.
    expect((await stop("tech", ID.today)).fieldNotes).toMatchObject([{ id: ID.note, body: "Customer asked about grubs. Might want a quote.", scope: "visit", reviewed: false, shared: false }]);
    expect((await stop("tech2", ID.today)).fieldNotes).toEqual([]);
    // The office sees it on the work order and, unread, on the dispatch stop.
    expect((await call("GET", `/visits/${ID.today}`, "office")).body.fieldNotes).toMatchObject([{ id: ID.note, by: "Tad Field", reviewed: false }]);
    const board = (await call("GET", `/dispatch?from=${today}&to=${today}`, "office")).body;
    expect(board.events.find((e: any) => e.id === ID.today).fieldNotes).toMatchObject([{ id: ID.note, body: "Customer asked about grubs. Might want a quote.", by: "Tad Field", scope: "visit" }]);
    expect(board.events.find((e: any) => e.id === ID.elsewhere).fieldNotes).toEqual([]);
    // It isn't the work order's own notes: those are what a customer's service summary can carry.
    expect((await db.execute<{ notes: string | null }>(sql`select notes from visits where id = ${ID.today}`)).rows[0].notes).toBeNull();
  });

  it("is marked read by the office; one about every visit goes into the property's notes only when the office says so", async () => {
    expect((await call("POST", `/field-notes/${ID.note}/review`, "tech", { reviewed: true })).status).toBe(403);
    const read = await call("POST", `/field-notes/${ID.note}/review`, "office", { reviewed: true });
    expect(read.body).toMatchObject({ id: ID.note, reviewedBy: "Olive Field" });
    expect(read.body.reviewedAt).toBeTruthy();
    expect((await call("GET", "/field-notes", "office")).body).toMatchObject({ waiting: 0, notes: [] });
    expect((await call("GET", "/field-notes?status=reviewed", "office")).body.notes.map((n: any) => n.id)).toEqual([ID.note]);
    // Read: off the dispatch stop, and the tech sees it was read.
    const board = (await call("GET", `/dispatch?from=${today}&to=${today}`, "office")).body;
    expect(board.events.find((e: any) => e.id === ID.today).fieldNotes).toEqual([]);
    expect((await stop("tech", ID.today)).fieldNotes[0]).toMatchObject({ reviewed: true });
    // Put back on the list.
    expect((await call("POST", `/field-notes/${ID.note}/review`, "office", { reviewed: false })).body.reviewedAt).toBeNull();
    expect((await call("GET", "/field-notes/count", "office")).body).toEqual({ waiting: 1 });

    // A note about every visit here: nothing reaches other techs until the office puts it in the property's notes.
    const every = await call("POST", `/visits/${ID.today}/field-notes`, "tech", { body: "Big dog, owner says knock first. Gate on the left sticks.", scope: "property" });
    expect(every.body).toMatchObject({ scope: "property" });
    await flushNotifications();
    expect(((await call("GET", "/notifications", "office")).body.items as any[]).some((i) => i.title === "Note from the field, for every visit there")).toBe(true);
    expect((await stop("tech2", ID.today)).property.accessNotes).toBeNull();
    expect((await call("POST", `/field-notes/${every.body.id}/share`, "tech", { text: "x" })).status).toBe(403);
    expect((await call("POST", `/field-notes/${every.body.id}/share`, "office", { text: "  " })).status).toBe(400);
    // The office rewords it for the next tech.
    const shared = await call("POST", `/field-notes/${every.body.id}/share`, "office", { text: "Big dog: knock first. Left gate sticks." });
    expect(shared.status, JSON.stringify(shared.body)).toBe(200);
    expect(shared.body.sharedAt).toBeTruthy();
    expect(shared.body.reviewedAt).toBeTruthy();
    expect((await stop("tech2", ID.today)).property.accessNotes).toBe("Big dog: knock first. Left gate sticks.");
    expect((await stop("tech", ID.today)).fieldNotes.find((n: any) => n.id === every.body.id)).toMatchObject({ shared: true, reviewed: true });
    // Once is enough, and it's added after what was already there.
    expect((await call("POST", `/field-notes/${every.body.id}/share`, "office", { text: "Again" })).body.error).toMatch(/already in the property's notes/);
    expect((await call("POST", `/field-notes/${ID.note}/share`, "office", { text: "Asked about grubs in May." })).status).toBe(200);
    expect((await db.execute<{ access_notes: string }>(sql`select access_notes from properties where id = ${ID.home}`)).rows[0].access_notes).toBe("Big dog: knock first. Left gate sticks.\nAsked about grubs in May.");
  });

  it("are listed on their property's page: every one from stops there, read or not, newest first, each with its work order", async () => {
    const fresh = await call("POST", `/visits/${ID.earlier}/field-notes`, "tech2", { body: "Bare patch by the mailbox." });
    expect(fresh.status, JSON.stringify(fresh.body)).toBe(200);
    expect((await call("POST", `/visits/${ID.elsewhere}/field-notes`, "other", { body: "Sprinkler head broken by the drive." })).status).toBe(200);
    const here = await call("GET", `/field-notes?propertyId=${ID.home}`, "office");
    expect(here.status, JSON.stringify(here.body)).toBe(200);
    // The new one (unread) first, then the two the office read and put in the property's notes.
    expect(here.body.waiting).toBe(1);
    expect(here.body.notes).toHaveLength(3);
    expect(here.body.notes[0]).toMatchObject({ id: fresh.body.id, body: "Bare patch by the mailbox.", by: "Tess Field", reviewedAt: null, visit: { id: ID.earlier, title: "Grub control", date: plus(today, -20) } });
    expect(here.body.notes.slice(1).every((n: any) => n.reviewedAt && n.sharedAt)).toBe(true);
    expect(here.body.notes.every((n: any) => n.property.id === ID.home && n.visit)).toBe(true);
    // Another property's are its own.
    expect((await call("GET", `/field-notes?propertyId=${ID.deeHome}`, "office")).body).toMatchObject({ waiting: 1, notes: [{ body: "Sprinkler head broken by the drive.", visit: { id: ID.elsewhere } }] });
    // The office's only, and only a property of this company.
    expect((await call("GET", `/field-notes?propertyId=${ID.home}`, "tech")).status).toBe(403);
    expect((await call("GET", "/field-notes?propertyId=nope", "office")).status).toBe(404);
    expect((await call("GET", "/field-notes?propertyId=00000000-0000-4000-8000-000000000000", "office")).status).toBe(404);
    // The company-wide list is as it was: everything unread, whichever property.
    expect((await call("GET", "/field-notes", "office")).body.waiting).toBe(2);
  });
});

describe("a property's photos in one place", () => {
  it("gathers the pictures from every work order there, for the office and for anyone on the team", async () => {
    const grubs = await upload("tech2", ID.earlier, "grubs.jpg", { label: "problem", caption: "Along the back fence" });
    await upload("tech2", ID.earlier, "label.pdf", {}, "application/pdf");
    const before = await upload("tech", ID.today, "before.jpg", { label: "before" });
    const plain = await upload("tech", ID.today, "plain.jpg");
    const away = await upload("other", ID.elsewhere, "away.jpg");

    const all = (await call("GET", `/property-photos/${ID.home}`, "office")).body;
    expect(all.total).toBe(3);
    expect(all.photos.map((p: any) => [p.fileName, p.label, p.visit.title])).toEqual([["plain.jpg", null, "Weed control"], ["before.jpg", "before", "Weed control"], ["grubs.jpg", "problem", "Grub control"]]);
    expect(all.photos[2]).toMatchObject({ id: grubs, caption: "Along the back fence", uploadedBy: "Tess Field", visit: { id: ID.earlier, date: plus(today, -20) } });
    expect((await call("GET", `/property-photos/${ID.home}?limit=1`, "office")).body).toMatchObject({ total: 3, photos: [{ id: plain }] });

    // Tad has a stop here today: he sees the photo from the earlier visit, which wasn't his.
    expect((await call("GET", `/visits/${ID.earlier}/files/${grubs}`, "tech")).status).toBe(404);
    expect((await call("GET", `/property-photos/${ID.home}`, "tech")).body.total).toBe(3);
    const opened = await call("GET", `/property-photos/${ID.home}/${grubs}`, "tech");
    expect(opened.status).toBe(200);
    expect(opened.type).toMatch(/^image\/jpeg/);
    // Not a photo from somewhere else, and not a PDF.
    expect((await call("GET", `/property-photos/${ID.home}/${away}`, "tech")).status).toBe(404);
    const pdf = (await call("GET", `/visits/${ID.earlier}/files`, "office")).body.find((f: any) => f.fileName === "label.pdf").id;
    expect((await call("GET", `/property-photos/${ID.home}/${pdf}`, "office")).status).toBe(404);
    // Someone with no stop here sees them too: the app's Customers tab shows any property's visits and photos.
    expect((await call("GET", `/property-photos/${ID.home}`, "other")).body.total).toBe(3);
    expect((await call("GET", `/property-photos/${ID.home}/${before}`, "other")).status).toBe(200);
    // The stop and the dispatch board say how many there are.
    expect((await stop("tech", ID.today)).property.photoCount).toBe(3);
    expect((await stop("other", ID.elsewhere)).property.photoCount).toBe(1);
    const board = (await call("GET", `/dispatch?from=${today}&to=${today}`, "office")).body;
    expect(board.events.find((e: any) => e.id === ID.today).propertyPhotos).toBe(3);
  });
});
