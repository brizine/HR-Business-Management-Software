/**
 * Stop actions from a phone that had no signal (stage 5 of the app plan): Arrived, Completed, Skip, a note for the
 * office and a visit form each carry the phone's own id and the moment they were tapped. Sent later, they're recorded
 * at that moment; sent twice (an answer lost on the way back), they happen once.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { fieldActions, fieldNotes, visits } from "../src/db/schema";
import { actionTime, OLDEST_ACTION_MS } from "../src/lib/fieldActions";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@fieldactions.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};
let today = "";

async function call(method: string, url: string, who: string, payload?: unknown, headers: Record<string, string> = {}) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: { authorization: `Bearer ${T[who]}`, ...headers } });
  let body: any = null;
  try { body = res.json(); } catch { body = res.rawPayload; }
  return { status: res.statusCode, body };
}
/** A photo as the phone sends it: the fields first, then the file. */
function photo(fields: Record<string, string>) {
  const boundary = "----fieldactions";
  const parts = Object.entries(fields).map(([k, v]) => Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
  const payload = Buffer.concat([...parts, Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="gate.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`), Buffer.alloc(1200, 3), Buffer.from(`\r\n--${boundary}--\r\n`)]);
  return { payload, headers: { "content-type": `multipart/form-data; boundary=${boundary}` } };
}
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const workOrder = async (title: string, more: Record<string, unknown> = {}) => {
  const v = await call("POST", "/visits", "office", { title, customerId: ID.cal, propertyId: ID.home, date: today, assigneeIds: [ID.tech], lines: [{ description: title, quantity: 1, unitPriceCents: 5000 }], ...more });
  expect(v.status, JSON.stringify(v.body)).toBe(200);
  return v.body.id as string;
};
const row = async (id: string) => (await db.select().from(visits).where(eq(visits.id, id)))[0];
const near = (a: Date | null, iso: string) => expect(Math.abs((a?.getTime() ?? 0) - Date.parse(iso))).toBeLessThan(1000);

beforeAll(async () => {
  app = await buildApp({ logger: false });
  const s = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Field Co", firstName: "Pat", lastName: "Owner", email: email("owner"), password: "password123" } })).json();
  T.owner = s.token;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  for (const [key, first, role] of [["office", "Olive", "manager"], ["tech", "Tad", "employee"]] as const) {
    const e = await call("POST", "/employees", "owner", { firstName: first, lastName: "Field", email: email(key), password: "password123", role });
    expect(e.status, JSON.stringify(e.body)).toBe(200);
    ID[key] = e.body.id;
    T[key] = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email(key), password: "password123" } })).json().token;
  }
  today = (await call("GET", "/my-day", "office")).body.today;
  const c = await call("POST", "/customers", "office", { firstName: "Cal", lastName: "Customer", email: email("cal"), property: { street: "5 Elm St", city: "Norman", zip: "73069" } });
  ID.cal = c.body.id; ID.home = c.body.propertyId;
});

afterAll(async () => {
  await app.close();
  await pool.end();
});

describe("stop actions sent later from the phone", () => {
  it("keeps the phone's time: never in the future, at most a week back", () => {
    const now = new Date("2026-12-14T15:00:00Z");
    expect(actionTime(undefined, now)).toEqual(now);
    expect(actionTime("2026-12-14T13:30:00Z", now).toISOString()).toBe("2026-12-14T13:30:00.000Z");
    expect(actionTime("2026-12-14T16:00:00Z", now)).toEqual(now);
    expect(actionTime("2026-11-01T00:00:00Z", now).getTime()).toBe(now.getTime() - OLDEST_ACTION_MS);
    expect(actionTime("not a time", now)).toEqual(now);
  });

  it("Arrived and Completed sent an hour late are recorded when they were tapped, and a second sending changes nothing", async () => {
    const id = await workOrder("Fertilizer round");
    const arrivedAt = ago(95), doneAt = ago(60);
    const a = await call("POST", `/visits/${id}/start`, "tech", { clientId: "arrive-aaaa-1111", at: arrivedAt });
    expect(a.status, JSON.stringify(a.body)).toBe(200);
    near((await row(id)).startedAt, arrivedAt);
    // The same Arrived again (its answer was lost): nothing changes, no error.
    expect((await call("POST", `/visits/${id}/start`, "tech", { clientId: "arrive-aaaa-1111", at: ago(1) })).status).toBe(200);
    near((await row(id)).startedAt, arrivedAt);
    // A second phone's Arrived for a stop already on site: nothing to do, no error. Without an id (the website), as before.
    expect((await call("POST", `/visits/${id}/start`, "tech", { clientId: "arrive-bbbb-2222" })).status).toBe(200);
    expect((await call("POST", `/visits/${id}/start`, "tech", {})).status).toBe(400);

    const c = await call("POST", `/visits/${id}/complete`, "tech", { notes: "Edges done", clientId: "complete-aaaa-1111", at: doneAt });
    expect(c.status, JSON.stringify(c.body)).toBe(200);
    const done = await row(id);
    expect(done).toMatchObject({ status: "completed", completionNotes: "Edges done", finishedById: ID.tech });
    near(done.completedAt, doneAt);
    const again = await call("POST", `/visits/${id}/complete`, "tech", { notes: "Edges done", clientId: "complete-aaaa-1111", at: doneAt });
    expect(again.status).toBe(200);
    expect(await db.select().from(fieldActions).where(eq(fieldActions.visitId, id))).toHaveLength(3);
    // A different Completed for a stop already finished says so, with a code the phone keeps it under.
    const late = await call("POST", `/visits/${id}/complete`, "tech", { clientId: "complete-cccc-3333" });
    expect(late.status).toBe(400);
    expect(late.body.code).toBe("already_finished");
  });

  it("Completed is never before Arrived (a phone clock that's off), and Skip keeps its time", async () => {
    const id = await workOrder("Grub control");
    const arrivedAt = ago(30);
    await call("POST", `/visits/${id}/start`, "tech", { clientId: "arrive-dddd-4444", at: arrivedAt });
    await call("POST", `/visits/${id}/complete`, "tech", { clientId: "complete-dddd-4444", at: ago(45) });
    const r = await row(id);
    expect(r.completedAt?.getTime()).toBe(r.startedAt?.getTime());

    const skip = await workOrder("Aeration");
    const skippedAt = ago(20);
    expect((await call("POST", `/visits/${skip}/skip`, "tech", { reason: "Locked gate", clientId: "skip-eeee-5555", at: skippedAt })).status).toBe(200);
    near((await row(skip)).skippedAt, skippedAt);
    expect((await call("POST", `/visits/${skip}/skip`, "tech", { reason: "Locked gate", clientId: "skip-eeee-5555", at: skippedAt })).status).toBe(200);
  });

  it("a note for the office sent twice is kept once", async () => {
    const id = await workOrder("Weed control");
    for (let i = 0; i < 2; i++) expect((await call("POST", `/visits/${id}/field-notes`, "tech", { body: "Gate code changed to 4411", scope: "visit", clientId: "note-ffff-6666" })).status).toBe(200);
    expect(await db.select().from(fieldNotes).where(eq(fieldNotes.visitId, id))).toHaveLength(1);
  });

  it("a visit form names a photo taken without signal by the phone's id, once that photo has gone up", async () => {
    const def = { signature: false, sections: [{ id: "s", name: "Check", fields: [{ id: "gate", type: "yesno", label: "Gate latched?", options: [], required: true }, { id: "pic", type: "photo", label: "Photo of the gate", options: [], required: true }] }] };
    const form = (await call("POST", "/visit-forms", "office", { name: "Gate check", def, autoAttach: false })).body;
    const id = await workOrder("Mosquito", { formIds: [form.id] });
    const entry = (await call("GET", `/visits/${id}`, "tech")).body.forms[0].id;
    const p = photo({ clientId: "photo-gggg-7777" });
    const up = await call("POST", `/visits/${id}/files`, "tech", p.payload, p.headers);
    expect(up.status, JSON.stringify(up.body)).toBe(200);
    const filledAt = ago(40);
    const saved = await call("PUT", `/visits/${id}/forms/${entry}`, "tech", { answers: { gate: "yes", pic: ["phone:photo-gggg-7777"] }, clientId: "form-gggg-7777", at: filledAt });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(saved.body.answers.pic).toEqual([up.body.id]);
    near(new Date(saved.body.submittedAt), filledAt);
    // A photo that never arrived isn't an answer: a required photo question then says it's still needed.
    const missing = await call("PUT", `/visits/${id}/forms/${entry}`, "tech", { answers: { gate: "yes", pic: ["phone:photo-hhhh-8888"] } });
    expect(missing.body.error).toMatch(/Still needed: Photo of the gate/);
  });
});
