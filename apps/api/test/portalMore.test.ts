/**
 * More of the customer portal: signing in with a code by text (off until the office turns it on), a finished
 * service opened from the Services page with the photos a customer may see, and the gate code, pets and access
 * notes a customer keeps right for each property; and "Send us a message", which lands in the office's Emails inbox.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { and, desc, eq, sql } from "drizzle-orm";
import { withoutSignInCode } from "@crewdesk/shared";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { customerEmails, customerNotes, customerTexts, customers, portalCodes, properties, propertyAssignments, visits } from "../src/db/schema";
import { setEmailTransport, type EmailMessage } from "../src/lib/channels";
import { flushNotifications, setPushTransport } from "../src/lib/notify";
import { receiveText, setTextingProvider } from "../src/lib/texting";
import { summaryLinkFor } from "../src/lib/serviceSummary";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@more.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};
let companyId = "";
let today = "";
const sent: EmailMessage[] = [];
const texts: { to: string; body: string }[] = [];
const KEY = `key-${suffix}`;
let handed = 0;
// This run's own numbers, so another run's customers never share one.
const tail = String(suffix % 10000).padStart(4, "0");
const AMY = `405555${tail}`, BOB = `405556${tail}`, STAN = `405557${tail}`, NEW = `405558${tail}`, NOBODY = `405559${tail}`;
const e164 = (n: string) => `+1${n}`;

setTextingProvider({
  ready: true,
  async check(c) { if (c.key !== KEY) throw new Error("Talkroute didn't accept that API key"); return { accountName: "More Co (test)" }; },
  async numbers() { return [{ number: "+14055550199", label: "Office", canSend: true }]; },
  // Every text has its own id, as the real service's do (the list of texts is emptied between checks).
  async send(_c, to, body) { texts.push({ to, body }); return { id: `msg_${suffix}_${++handed}` }; },
  async inbound() { return []; },
});

async function call(method: string, url: string, who: string | null, payload?: unknown, extra: { cookie?: string; headers?: Record<string, string> } = {}) {
  const headers: Record<string, string> = { ...(extra.headers ?? {}) };
  if (who) headers.authorization = `Bearer ${T[who]}`;
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers, cookies: extra.cookie ? { crewdesk_portal: extra.cookie } : undefined });
  let body: any = null;
  try { body = res.json(); } catch { body = res.rawPayload; }
  return { status: res.statusCode, body, headers: res.headers, cookies: res.cookies };
}
const ok = async (r: Promise<{ status: number; body: any }>) => { const x = await r; expect(x.status, JSON.stringify(x.body)).toBe(200); return x.body; };
const portal = (method: string, url: string, cookie: string, payload?: unknown) => call(method, url, null, payload, { cookie, headers: { "x-crewdesk-client": "web" } });
const cookieOf = (r: { cookies: { name: string; value: string }[] }) => r.cookies.find((c) => c.name === "crewdesk_portal")?.value ?? "";
async function signIn(addr: string) {
  sent.length = 0;
  await db.execute(sql`delete from portal_codes where email = ${addr}`);
  expect((await call("POST", "/portal/start", null, { email: addr, companyId })).status).toBe(200);
  const code = sent.find((m) => m.to === addr)!.subject.match(/^(\d{6}) is your/)![1];
  const v = await call("POST", "/portal/verify", null, { email: addr, code, companyId });
  expect(v.status, JSON.stringify(v.body)).toBe(200);
  return cookieOf(v);
}
/** Asks for a code by text and reads it from what the phone service was handed. */
async function textCode(number: string) {
  texts.length = 0;
  const to = e164(number.replace(/\D/g, ""));
  await db.delete(portalCodes).where(and(eq(portalCodes.companyId, companyId), eq(portalCodes.phone, to)));
  expect((await call("POST", "/portal/start", null, { phone: number, companyId })).status).toBe(200);
  return texts.find((t) => t.to === to)?.body.match(/^(\d{6}) is your/)?.[1] ?? null;
}
const iso = (d: Date) => d.toISOString().slice(0, 10);
const plus = (d: string, n: number) => iso(new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000));
const order = (customerId: string, propertyId: string, more: object = {}) => ({ title: "Service", customerId, propertyId, lines: [{ serviceTypeId: ID.fert, description: "Fertilization", quantity: 1, unitPriceCents: 6000 }], ...more });
function file(name: string, fields: Record<string, string> = {}, type = "image/jpeg") {
  const boundary = "----portalmore";
  const parts = Object.entries(fields).map(([k, v]) => Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
  const payload = Buffer.concat([...parts, Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: ${type}\r\n\r\n`), Buffer.alloc(900, 5), Buffer.from(`\r\n--${boundary}--\r\n`)]);
  return { payload, headers: { "content-type": `multipart/form-data; boundary=${boundary}` } };
}
const photo = async (visitId: string, name: string, fields?: Record<string, string>, type?: string) => { const p = file(name, fields, type); const r = await call("POST", `/visits/${visitId}/files`, "office", p.payload, { headers: p.headers }); expect(r.status, JSON.stringify(r.body)).toBe(200); return r.body.id as string; };
const textChoices = async (patch: object) => {
  const now = (await ok(call("GET", "/texting/settings", "owner"))).options;
  await ok(call("PUT", "/texting/settings/options", "owner", { ...now, ...patch }));
};

beforeAll(async () => {
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  setEmailTransport({ send: async (m) => { sent.push(m); } });
  app = await buildApp({ logger: false });
  const s = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "More Co", firstName: "Mo", lastName: "Owner", email: email("owner"), password: "password123" } })).json();
  T.owner = s.token; companyId = s.company.id;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  await call("PUT", "/company", "owner", { name: "More Co", addressLine1: "1 Main", city: "Norman", state: "OK", zip: "73069", phone: "(405) 555-0100", email: "office@more.test", timezone: "America/Chicago" });
  await call("POST", "/employees", "owner", { firstName: "Olive", lastName: "Office", email: email("office"), password: "password123", role: "manager" });
  T.office = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email("office"), password: "password123" } })).json().token;
  today = (await call("GET", "/my-day", "office")).body.today;
  ID.fert = (await ok(call("POST", "/service-types", "owner", { name: "Fertilization", priceCents: 6000 }))).id;
  // Amy pays for her own house and a rental; Tom rents the rental.
  const amy = await ok(call("POST", "/customers", "office", { firstName: "Amy", lastName: "Aster", email: email("amy"), phone: AMY, property: { street: "1 Home St", city: "Norman", zip: "73069", gateCode: "1234" } }));
  ID.amy = amy.id; ID.home = amy.propertyId;
  ID.rental = (await ok(call("POST", "/properties", "office", { street: "2 Rental Rd", city: "Norman", state: "OK", zip: "73069", billToCustomerId: ID.amy }))).id;
  ID.tom = (await ok(call("POST", "/customers", "office", { firstName: "Tom", lastName: "Tenant", email: email("tom") }))).id;
  await ok(call("POST", `/properties/${ID.rental}/assign`, "office", { customerId: ID.tom, role: "resident" }));
  await db.update(propertyAssignments).set({ startDate: plus(today, -7) }).where(and(eq(propertyAssignments.customerId, ID.tom), eq(propertyAssignments.propertyId, ID.rental)));
  // Bob's mobile is his other phone (his first is a landline that can't be a real number); Stan replied STOP.
  ID.bob = (await ok(call("POST", "/customers", "office", { firstName: "Bob", lastName: "Birch", email: email("bob"), phone: "555-0100", altPhone: BOB }))).id;
  ID.stan = (await ok(call("POST", "/customers", "office", { firstName: "Stan", lastName: "Stop", email: email("stan"), phone: STAN }))).id;
  await db.update(customers).set({ textOptOutAt: new Date() }).where(eq(customers.id, ID.stan));
  const otto = await ok(call("POST", "/customers", "office", { firstName: "Otto", lastName: "Other", email: email("otto"), property: { street: "9 Far St", city: "Norman", zip: "73069" } }));
  ID.otto = otto.id; ID.far = otto.propertyId;

  // Finished services: one at the rental before Tom moved in, one there yesterday, one at Amy's house yesterday.
  const done = async (propertyId: string, title: string, daysAgo: number) => {
    const id = (await ok(call("POST", "/visits", "office", order(ID.amy, propertyId, { title, date: plus(today, -daysAgo) })))).id;
    await ok(call("POST", `/visits/${id}/complete`, "office", { notes: "Left the gate latched" }));
    return id as string;
  };
  ID.old = await done(ID.rental, "Grub control", 30);
  ID.recent = await done(ID.rental, "Weed control", 1);
  ID.house = await done(ID.home, "Fertilization", 1);
  ID.open = (await ok(call("POST", "/visits", "office", order(ID.amy, ID.home, { title: "Aeration", date: plus(today, 3) })))).id;
  // The rental's visit yesterday: a before, an after, a problem, one with no label, a PDF marked proof and an iPhone HEIC marked after.
  ID.before = await photo(ID.recent, "before.jpg", { label: "before", caption: "Front lawn" });
  ID.after = await photo(ID.recent, "after.jpg", { label: "after" });
  ID.problem = await photo(ID.recent, "problem.jpg", { label: "problem", caption: "Dog mess by the gate" });
  ID.plain = await photo(ID.recent, "plain.jpg");
  ID.pdf = await photo(ID.recent, "sheet.pdf", { label: "proof" }, "application/pdf");
  ID.heic = await photo(ID.recent, "phone.heic", { label: "after" }, "image/heic");
  // Texting is connected (to the stand-in phone service).
  await ok(call("PUT", "/texting/settings", "owner", { apiKey: KEY, fromNumber: "405-555-0199" }));
});

afterAll(async () => {
  setEmailTransport(null);
  setTextingProvider(null);
  await app.close();
  await flushNotifications();
  await pool.end();
});

describe("signing in with a code by text", () => {
  it("is off until the office turns it on", async () => {
    expect((await ok(call("GET", `/portal/company?c=${companyId}`, null))).signIn).toEqual({ text: false });
    texts.length = 0;
    const r = await call("POST", "/portal/start", null, { phone: AMY, companyId });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/isn't available/);
    expect(texts).toHaveLength(0);
    // The owner's switch is with the other texting choices.
    expect((await ok(call("GET", "/texting/settings", "owner"))).options.portalCodes).toBe(false);
    await textChoices({ portalCodes: true });
    expect((await ok(call("GET", "/texting/settings", "owner"))).options.portalCodes).toBe(true);
    expect((await ok(call("GET", `/portal/company?c=${companyId}`, null))).signIn).toEqual({ text: true });
  });

  it("texts a code to a mobile number that's on an account, and signs them in as that account", async () => {
    const code = await textCode(`(405) 555-${tail}`);
    expect(code).toMatch(/^\d{6}$/);
    expect(texts).toHaveLength(1);
    expect(texts[0].body).toBe(`${code} is your More Co sign-in code. It works for 15 minutes. If you didn't ask for it, ignore this text.`);
    // The wrong code doesn't sign anyone in; an email can't be used with a texted code either.
    const wrong = await call("POST", "/portal/verify", null, { phone: AMY, code: code === "000000" ? "000001" : "000000", companyId });
    expect(wrong.status).toBe(400);
    expect(wrong.body.error).toMatch(/newest text/);
    expect((await call("POST", "/portal/verify", null, { email: email("amy"), code, companyId })).status).toBe(400);
    const v = await call("POST", "/portal/verify", null, { phone: AMY, code, companyId });
    expect(v.status, JSON.stringify(v.body)).toBe(200);
    ID.amyByText = cookieOf(v);
    const me = await ok(portal("GET", "/portal/me", ID.amyByText));
    expect(me.viewer).toMatchObject({ email: "", phone: `(405) 555-${tail}`, staff: false, servicesOnly: false });
    expect(me.customers.map((c: any) => c.name)).toEqual(["Amy Aster"]);
    // A code works once.
    expect((await call("POST", "/portal/verify", null, { phone: AMY, code, companyId })).status).toBe(400);
  });

  it("keeps the text in their conversation without the code, even when the phone service reports it back", async () => {
    const rows = await db.select().from(customerTexts).where(and(eq(customerTexts.companyId, companyId), eq(customerTexts.phone, e164(AMY)))).orderBy(desc(customerTexts.createdAt));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ direction: "out", source: "portal", customerId: ID.amy, status: "sent" });
    expect(rows[0].body).toBe("•••••• is your More Co sign-in code. It works for 15 minutes. If you didn't ask for it, ignore this text.");
    expect(rows[0].body).not.toMatch(/\d{6}/);
    // The phone service tells Crewdesk about the text it sent, with the code in it: it's the one already kept.
    expect(await receiveText(companyId, { id: `evt:${suffix}`, from: e164(AMY), body: texts[0].body, at: new Date(), direction: "out" })).toBeNull();
    // Even one Crewdesk has no record of sending is never kept with its code.
    const later = await receiveText(companyId, { id: `evt:${suffix}-2`, from: e164(AMY), body: "123456 is your More Co sign-in code. It works for 15 minutes.", at: new Date(Date.now() - 3_600_000), direction: "out" });
    expect(later?.body).toBe("•••••• is your More Co sign-in code. It works for 15 minutes.");
    await db.delete(customerTexts).where(eq(customerTexts.id, later!.id));
    // Any other text is left as it is.
    expect(withoutSignInCode("Your invoice 123456 is ready")).toBe("Your invoice 123456 is ready");
  });

  it("says the same thing and sends nothing for a number nobody has, a number that replied STOP, or one asked again within half a minute", async () => {
    expect(await textCode(NOBODY)).toBeNull();
    expect(texts).toHaveLength(0);
    expect(await textCode(STAN)).toBeNull();
    expect(texts).toHaveLength(0);
    expect(await textCode(BOB)).toMatch(/^\d{6}$/);
    // Asked again straight away: the first code stands and no second text goes.
    expect((await call("POST", "/portal/start", null, { phone: BOB, companyId })).status).toBe(200);
    expect(texts).toHaveLength(1);
    // Not a phone number at all.
    expect((await call("POST", "/portal/start", null, { phone: "12345", companyId })).status).toBe(400);
  });

  it("works with the number on file as their other phone, and stops at five texts to a number in a day", async () => {
    // Bob has had one already (above). Four more go; the sixth doesn't.
    for (let i = 0; i < 4; i++) expect(await textCode(BOB), `text ${i + 2}`).toMatch(/^\d{6}$/);
    expect(await textCode(BOB)).toBeNull();
    const [last] = await db.select().from(portalCodes).where(and(eq(portalCodes.companyId, companyId), eq(portalCodes.phone, e164(BOB))));
    expect(last).toBeUndefined();
  });

  it("someone signed in by text can't change the email address, and changing their number keeps them signed in under the new one", async () => {
    const no = await portal("POST", "/portal/email/start", ID.amyByText, { email: email("amy-new") });
    expect(no.status).toBe(400);
    expect(no.body.error).toMatch(/sign in with your email first/);
    // Blanking the number they're signed in with would lock them out.
    const blank = await portal("PUT", `/portal/customers/${ID.amy}`, ID.amyByText, { phone: "", billingStreet: "1 Home St", billingCity: "Norman", billingState: "OK", billingZip: "73069" });
    expect(blank.status).toBe(400);
    expect(blank.body.error).toMatch(/another 10-digit mobile number/);
    const moved = await portal("PUT", `/portal/customers/${ID.amy}`, ID.amyByText, { phone: NEW, billingStreet: "1 Home St", billingCity: "Norman", billingState: "OK", billingZip: "73069" });
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    const fresh = cookieOf(moved);
    expect(fresh).not.toBe("");
    expect((await ok(portal("GET", "/portal/me", fresh))).viewer.phone).toBe(`(405) 558-${tail}`);
    // The old number is nobody's now.
    expect((await portal("GET", "/portal/me", ID.amyByText)).status).toBe(401);
    // Signed in by email, the same change needs no new sign-in.
    const byEmail = await signIn(email("amy"));
    const back = await portal("PUT", `/portal/customers/${ID.amy}`, byEmail, { phone: AMY, billingStreet: "1 Home St", billingCity: "Norman", billingState: "OK", billingZip: "73069" });
    expect(back.status).toBe(200);
    expect(cookieOf(back)).toBe("");
  });

  it("stops when the office turns it off again", async () => {
    await textChoices({ portalCodes: false });
    expect((await call("POST", "/portal/start", null, { phone: AMY, companyId })).status).toBe(400);
    // Email sign-in is as it was.
    expect(await signIn(email("amy"))).not.toBe("");
  });
});

describe("a finished service in the portal", () => {
  it("the Services page says how many photos each finished service has", async () => {
    ID.amyCookie = await signIn(email("amy"));
    const s = await ok(portal("GET", "/portal/services", ID.amyCookie));
    const rental = s.properties.find((p: any) => p.id === ID.rental);
    expect(rental.past.map((x: any) => [x.id, x.photos ?? 0])).toEqual([[ID.recent, 2], [ID.old, 0]]);
  });

  it("opens with what was done and the Before and After photos: never a Problem photo, an unlabelled one, a document, or a price", async () => {
    const r = await ok(portal("GET", `/portal/services/${ID.recent}`, ID.amyCookie));
    expect(r.viewer).toMatchObject({ staff: false, servicesOnly: false });
    expect(r.summary).toMatchObject({ title: "Weed control", address: "2 Rental Rd, Norman, OK 73069", services: ["Fertilization"], notes: null });
    expect(r.summary.photos).toEqual([{ id: ID.before, label: "before", caption: "Front lawn" }, { id: ID.after, label: "after", caption: null }]);
    // Ids left out: a random one can hold "6000".
    expect(JSON.stringify(r.summary).replace(/"id":"[^"]*"/g, "")).not.toMatch(/6000|60\.00|Dog mess|Left the gate/);
    const img = await portal("GET", `/portal/services/${ID.recent}/photos/${ID.before}`, ID.amyCookie);
    expect(img.status).toBe(200);
    expect(img.headers["content-type"]).toMatch(/image\/jpeg/);
    for (const id of [ID.problem, ID.plain, ID.pdf, ID.heic]) expect((await portal("GET", `/portal/services/${ID.recent}/photos/${id}`, ID.amyCookie)).status, id).toBe(404);
    // A photo of one work order can't be asked for through another.
    expect((await portal("GET", `/portal/services/${ID.house}/photos/${ID.before}`, ID.amyCookie)).status).toBe(404);
    // Work that isn't finished has no summary.
    expect((await portal("GET", `/portal/services/${ID.open}`, ID.amyCookie)).status).toBe(404);
  });

  it("a tenant opens the services since they moved in; nobody opens someone else's", async () => {
    const tom = await signIn(email("tom"));
    const r = await ok(portal("GET", `/portal/services/${ID.recent}`, tom));
    expect(r.viewer.servicesOnly).toBe(true);
    expect(r.summary.photos).toHaveLength(2);
    expect((await portal("GET", `/portal/services/${ID.recent}/photos/${ID.after}`, tom)).status).toBe(200);
    // Before they moved in, and the owner's own house.
    for (const id of [ID.old, ID.house]) {
      expect((await portal("GET", `/portal/services/${id}`, tom)).status, id).toBe(404);
    }
    expect((await portal("GET", `/portal/services/${ID.old}/photos/${ID.before}`, tom)).status).toBe(404);
    const otto = await signIn(email("otto"));
    expect((await portal("GET", `/portal/services/${ID.recent}`, otto)).status).toBe(404);
    expect((await portal("GET", `/portal/services/${ID.recent}/photos/${ID.before}`, otto)).status).toBe(404);
    expect((await call("GET", `/portal/services/${ID.recent}`, null)).status).toBe(401);
  });

  it("the summary link in a message shows the same photos, and the office can switch photos off", async () => {
    const [v] = await db.select().from(visits).where(eq(visits.id, ID.recent));
    const token = (await summaryLinkFor(v))!.split("/service/")[1];
    const pub = await ok(call("GET", `/public/service/${token}`, null));
    expect(pub.photos.map((p: any) => p.id)).toEqual([ID.before, ID.after]);
    expect((await call("GET", `/public/service/${token}/photos/${ID.after}`, null)).status).toBe(200);
    expect((await call("GET", `/public/service/${token}/photos/${ID.problem}`, null)).status).toBe(404);
    expect((await call("GET", `/public/service/nope-nope-nope/photos/${ID.after}`, null)).status).toBe(404);
    // The office's choice, with the summary's other ones.
    expect((await ok(call("GET", "/customer-notices/options", "owner"))).options.summaryPhotos).toBe(true);
    await ok(call("PUT", "/customer-notices/options", "owner", { summaryPhotos: false }));
    expect((await ok(call("GET", `/public/service/${token}`, null))).photos).toEqual([]);
    expect((await call("GET", `/public/service/${token}/photos/${ID.after}`, null)).status).toBe(404);
    expect((await ok(portal("GET", `/portal/services/${ID.recent}`, ID.amyCookie))).summary.photos).toEqual([]);
    expect((await portal("GET", `/portal/services/${ID.recent}/photos/${ID.after}`, ID.amyCookie)).status).toBe(404);
    const s = await ok(portal("GET", "/portal/services", ID.amyCookie));
    expect(s.properties.find((p: any) => p.id === ID.rental).past.every((x: any) => x.photos === undefined)).toBe(true);
    await ok(call("PUT", "/customer-notices/options", "owner", { summaryPhotos: true }));
  });
});

describe("gate code, pets and access notes", () => {
  it("the portal shows what's on file for each property they're on", async () => {
    const me = await ok(portal("GET", "/portal/me", ID.amyCookie));
    expect(me.customers[0].properties.map((p: any) => [p.address.split(",")[0], p.access])).toEqual([
      ["1 Home St", { gateCode: "1234", pets: null, accessNotes: null }], ["2 Rental Rd", { gateCode: null, pets: null, accessNotes: null }],
    ]);
  });

  it("whoever pays changes them: the property is updated, the timeline says what changed, and the office is told", async () => {
    const r = await ok(portal("PUT", `/portal/properties/${ID.home}/access`, ID.amyCookie, { gateCode: " 4321# ", pets: "Two dogs, Max and Daisy", accessNotes: "" }));
    expect(r.access).toEqual({ gateCode: "4321#", pets: "Two dogs, Max and Daisy", accessNotes: null });
    const [p] = await db.select().from(properties).where(eq(properties.id, ID.home));
    expect(p).toMatchObject({ gateCode: "4321#", pets: "Two dogs, Max and Daisy", accessNotes: null });
    const [note] = await db.select().from(customerNotes).where(eq(customerNotes.customerId, ID.amy)).orderBy(desc(customerNotes.createdAt)).limit(1);
    expect(note.body).toBe(`Customer portal: updated how we get onto 1 Home St, Norman, OK 73069.\nGate code: "1234" → "4321#"\nPets: blank → "Two dogs, Max and Daisy"`);
    // The crew's stop and the office's property page read the same fields.
    expect((await ok(call("GET", `/properties/${ID.home}`, "office"))).gateCode).toBe("4321#");
    await flushNotifications();
    const told = (await ok(call("GET", "/notifications", "office"))).items ?? (await ok(call("GET", "/notifications", "office")));
    expect(JSON.stringify(told)).toMatch(/Amy Aster updated gate code, pets in the portal/);
    // Saving the same again says nothing new.
    const before = (await db.select({ n: sql<number>`count(*)::int` }).from(customerNotes).where(eq(customerNotes.customerId, ID.amy)))[0].n;
    await ok(portal("PUT", `/portal/properties/${ID.home}/access`, ID.amyCookie, { gateCode: "4321#", pets: "Two dogs, Max and Daisy", accessNotes: null }));
    expect((await db.select({ n: sql<number>`count(*)::int` }).from(customerNotes).where(eq(customerNotes.customerId, ID.amy)))[0].n).toBe(before);
  });

  it("a tenant changes them for where they live, and for nowhere else", async () => {
    const tom = await signIn(email("tom"));
    const me = await ok(portal("GET", "/portal/me", tom));
    expect(me.customers[0].properties.map((p: any) => [p.address.split(",")[0], p.role, p.access.gateCode])).toEqual([["2 Rental Rd", "resident", null]]);
    await ok(portal("PUT", `/portal/properties/${ID.rental}/access`, tom, { gateCode: null, pets: "Cat stays inside", accessNotes: "Side gate sticks: lift and push" }));
    const [p] = await db.select().from(properties).where(eq(properties.id, ID.rental));
    expect(p).toMatchObject({ gateCode: null, pets: "Cat stays inside", accessNotes: "Side gate sticks: lift and push" });
    const [note] = await db.select().from(customerNotes).where(eq(customerNotes.customerId, ID.tom)).orderBy(desc(customerNotes.createdAt)).limit(1);
    expect(note.body).toMatch(/^Customer portal: updated how we get onto 2 Rental Rd, Norman, OK 73069\. \(They're a resident there, not the one who pays\.\)\nPets: blank → "Cat stays inside"\nAccess notes: blank → "Side gate sticks: lift and push"$/);
    // The owner sees what the tenant wrote.
    expect((await ok(portal("GET", "/portal/me", ID.amyCookie))).customers[0].properties.find((x: any) => x.id === ID.rental).access.pets).toBe("Cat stays inside");
    for (const id of [ID.home, ID.far, "not-an-id"]) expect((await portal("PUT", `/portal/properties/${id}/access`, tom, { pets: "x" })).status, id).toBe(404);
  });

  it("is checked: too long is refused, staff viewing as the customer can't change it, and it needs a sign-in", async () => {
    expect((await portal("PUT", `/portal/properties/${ID.home}/access`, ID.amyCookie, { gateCode: "9".repeat(61) })).status).toBe(400);
    const view = await call("POST", "/portal/view-as", "office", { customerId: ID.amy });
    const staff = cookieOf(view);
    expect((await ok(portal("GET", "/portal/me", staff))).customers[0].properties[0].access.gateCode).toBe("4321#");
    expect((await portal("PUT", `/portal/properties/${ID.home}/access`, staff, { gateCode: "0000" })).status).toBe(403);
    expect((await call("PUT", `/portal/properties/${ID.home}/access`, null, { gateCode: "0000" })).status).toBe(401);
    const [p] = await db.select().from(properties).where(eq(properties.id, ID.home));
    expect(p.gateCode).toBe("4321#");
  });
});

describe("Send us a message", () => {
  const sendIt = (cookie: string, customerId: string, body: string, topic = "billing") => portal("POST", "/portal/messages", cookie, { customerId, topic, body });

  it("the page says what a message can be about, who it's from, how it'll be answered, and how many are left today", async () => {
    const page = await ok(portal("GET", "/portal/messages", ID.amyCookie));
    expect(page.topics).toEqual([{ key: "service", label: "A service" }, { key: "billing", label: "A bill or a payment" }, { key: "account", label: "My account or details" }, { key: "other", label: "Something else" }]);
    expect(page.customers).toEqual([{ id: ID.amy, name: "Amy Aster", answerTo: email("amy"), phone: `(405) 555-${tail}`, left: 5 }]);
    expect(page.messages).toEqual([]);
    expect(page.viewer).toMatchObject({ staff: false, servicesOnly: false });
  });

  it("lands in the office's Emails inbox as unread, on the customer's timeline, and the office is told", async () => {
    const before = (await ok(call("GET", "/email-replies/count", "office"))).unread;
    sent.length = 0;
    const r = await ok(sendIt(ID.amyCookie, ID.amy, "  Is invoice 1002 for the December visit?\nThanks  "));
    ID.msg = r.id;
    const [row] = await db.select().from(customerEmails).where(eq(customerEmails.id, r.id));
    expect(row).toMatchObject({ customerId: ID.amy, direction: "in", status: "received", via: "portal", matchedBy: "portal", fromEmail: email("amy"), fromName: "Amy Aster",
      subject: "A question about a bill or a payment", text: "Is invoice 1002 for the December visit?\nThanks", readAt: null });
    expect((await ok(call("GET", "/email-replies/count", "office"))).unread).toBe(before + 1);
    const thread = await ok(call("GET", `/email-replies/inbox/thread?key=c:${ID.amy}&peek=1`, "office"));
    const shown = thread.emails.find((e: any) => e.id === r.id);
    expect(shown).toMatchObject({ how: "Sent from their customer portal", subject: "A question about a bill or a payment" });
    expect(shown.said).toMatch(/^Is invoice 1002 for the December visit\?/);
    const timeline = await ok(call("GET", `/customers/${ID.amy}/timeline`, "office"));
    expect(JSON.stringify(timeline)).toMatch(/Is invoice 1002 for the December visit/);
    await flushNotifications();
    expect(JSON.stringify(await ok(call("GET", "/notifications", "office")))).toMatch(/Portal message from Amy Aster/);
    // The portal lists it back to them, not yet answered, with one fewer left today.
    const page = await ok(portal("GET", "/portal/messages", ID.amyCookie));
    expect(page.messages).toEqual([{ id: r.id, at: expect.any(String), customerId: ID.amy, subject: "A question about a bill or a payment", body: "Is invoice 1002 for the December visit?\nThanks", answers: [] }]);
    expect(page.customers[0].left).toBe(4);
  });

  it("the office answers with Reply: it's emailed to whoever wrote, and the portal shows the answer under their message", async () => {
    sent.length = 0;
    const a = await call("POST", `/email-replies/${ID.msg}/reply`, "office", { body: "Yes, that one is for the December 3 visit." });
    expect(a.status, JSON.stringify(a.body)).toBe(200);
    const mail = sent.find((m) => m.to === email("amy"));
    expect(mail?.subject).toBe("Re: A question about a bill or a payment");
    expect(mail?.text).toMatch(/^Yes, that one is for the December 3 visit\./);
    const page = await ok(portal("GET", "/portal/messages", ID.amyCookie));
    expect(page.messages[0].answers).toEqual([{ at: expect.any(String), by: "Olive", body: "Yes, that one is for the December 3 visit." }]);
    // The quoted thread under the office's words never comes back to the portal.
    expect(JSON.stringify(page.messages[0].answers)).not.toMatch(/wrote:|> Is invoice/);
  });

  it("a tenant can write too; nobody writes as someone else, staff looking as the customer can't, and it has to say something", async () => {
    const tom = await signIn(email("tom"));
    const r = await ok(sendIt(tom, ID.tom, "The side gate was left open after the last visit.", "service"));
    const [row] = await db.select().from(customerEmails).where(eq(customerEmails.id, r.id));
    expect(row).toMatchObject({ customerId: ID.tom, subject: "A question about a service", fromEmail: email("tom") });
    expect((await sendIt(tom, ID.amy, "Not mine")).status).toBe(404);
    const staff = cookieOf(await call("POST", "/portal/view-as", "office", { customerId: ID.amy }));
    expect((await sendIt(staff, ID.amy, "From staff")).status).toBe(403);
    expect((await ok(portal("GET", "/portal/messages", staff))).messages.length).toBe(1);
    for (const bad of [{ body: "   " }, { body: "x".repeat(2001) }, { topic: "weather" }]) expect((await portal("POST", "/portal/messages", ID.amyCookie, { customerId: ID.amy, topic: "other", body: "Hello", ...bad })).status, JSON.stringify(bad).slice(0, 30)).toBe(400);
    expect((await call("POST", "/portal/messages", null, { customerId: ID.amy, topic: "other", body: "Hello" })).status).toBe(401);
    expect((await call("GET", "/portal/messages", null)).status).toBe(401);
  });

  it("someone with no email address (signed in by text) can write; the office is told it can't be answered by email", async () => {
    const NELL = `405553${tail}`;
    ID.nell = (await ok(call("POST", "/customers", "office", { firstName: "Nell", lastName: "Noemail", phone: NELL, delivery: ["paper"], billingStreet: "8 Elm St", billingCity: "Norman", billingZip: "73069" }))).id;
    await textChoices({ portalCodes: true });
    const code = await textCode(NELL);
    const nell = cookieOf(await call("POST", "/portal/verify", null, { phone: NELL, code, companyId }));
    const page = await ok(portal("GET", "/portal/messages", nell));
    expect(page.customers).toEqual([{ id: ID.nell, name: "Nell Noemail", answerTo: null, phone: `(405) 553-${tail}`, left: 5 }]);
    const r = await ok(sendIt(nell, ID.nell, "Please call me about adding the back yard.", "other"));
    const [row] = await db.select().from(customerEmails).where(eq(customerEmails.id, r.id));
    expect(row).toMatchObject({ customerId: ID.nell, fromEmail: "", via: "portal", subject: "A message for the office" });
    const a = await call("POST", `/email-replies/${r.id}/reply`, "office", { body: "Will do." });
    expect(a.status).toBe(400);
    expect(a.body.error).toMatch(/no email address on file.*Call or text them instead/);
    await textChoices({ portalCodes: false });
  });

  it("stops at five a day from one customer", async () => {
    // Amy has sent one. Four more go; the sixth is refused.
    for (let i = 0; i < 4; i++) expect((await sendIt(ID.amyCookie, ID.amy, `Another thought ${i}`, "other")).status, `message ${i + 2}`).toBe(200);
    const sixth = await sendIt(ID.amyCookie, ID.amy, "One more");
    expect(sixth.status).toBe(429);
    expect(sixth.body.error).toMatch(/call the office/);
    expect((await ok(portal("GET", "/portal/messages", ID.amyCookie))).customers[0].left).toBe(0);
  });
});

describe("Your Details: a cell phone and another phone", () => {
  const OTHER = `405552${tail}`, PAM = `405551${tail}`, PAM2 = `405550${tail}`;
  const address = { billingStreet: "1 Home St", billingCity: "Norman", billingState: "OK", billingZip: "73069" };
  /** How a number is saved and shown: (405) 555-0123. */
  const shown = (n: string) => `(${n.slice(0, 3)}) ${n.slice(3, 6)}-${n.slice(6)}`;

  it("the portal shows both numbers, and the foot of each page knows the company's number takes texts", async () => {
    const amy = await signIn(email("amy"));
    ID.amyDetails = amy;
    const bob = (await ok(portal("GET", "/portal/me", await signIn(email("bob"))))).customers[0];
    expect(bob).toMatchObject({ phone: "555-0100", altPhone: shown(BOB) });
    expect((await ok(portal("GET", "/portal/me", amy))).customers[0]).toMatchObject({ phone: shown(AMY), altPhone: null });
    // Texting is connected here, so the pages say Call/Text.
    expect((await ok(call("GET", `/portal/company?c=${companyId}`, null))).company).toMatchObject({ phone: "(405) 555-0100", canText: true });
  });

  it("a customer changes either one, and the office sees it as Cell phone and Other phone", async () => {
    // Typed without punctuation, saved the way the office saves a number.
    await ok(portal("PUT", `/portal/customers/${ID.amy}`, ID.amyDetails, { phone: AMY, altPhone: OTHER, ...address }));
    expect((await ok(portal("GET", "/portal/me", ID.amyDetails))).customers[0]).toMatchObject({ phone: shown(AMY), altPhone: shown(OTHER) });
    expect((await call("GET", `/customers/${ID.amy}`, "office")).body).toMatchObject({ phone: shown(AMY), altPhone: shown(OTHER) });
    // A page that sends the cell phone alone (one left open from before) leaves the other phone as it was.
    await ok(portal("PUT", `/portal/customers/${ID.amy}`, ID.amyDetails, { phone: AMY, ...address }));
    expect((await call("GET", `/customers/${ID.amy}`, "office")).body.altPhone).toBe(shown(OTHER));
    // Emptying the box removes it.
    await ok(portal("PUT", `/portal/customers/${ID.amy}`, ID.amyDetails, { phone: AMY, altPhone: "", ...address }));
    expect((await call("GET", `/customers/${ID.amy}`, "office")).body.altPhone).toBeNull();
    // Too long is refused; nobody changes someone else's.
    expect((await portal("PUT", `/portal/customers/${ID.amy}`, ID.amyDetails, { phone: AMY, altPhone: "4".repeat(41), ...address })).status).toBe(400);
    expect((await portal("PUT", `/portal/customers/${ID.otto}`, ID.amyDetails, { phone: AMY, altPhone: OTHER, ...address })).status).toBe(404);
  });

  it("someone signed in by text can move that number to the other box, or replace it in either box, but not remove it from both", async () => {
    ID.pam = (await ok(call("POST", "/customers", "office", { firstName: "Pam", lastName: "Phones", phone: PAM, delivery: ["paper"], ...address }))).id;
    await textChoices({ portalCodes: true });
    const code = await textCode(PAM);
    const pam = cookieOf(await call("POST", "/portal/verify", null, { phone: PAM, code, companyId }));
    expect(pam).not.toBe("");
    // Moved to the other box: still the number they signed in with, so nothing else changes.
    const swap = await portal("PUT", `/portal/customers/${ID.pam}`, pam, { phone: "", altPhone: PAM, ...address });
    expect(swap.status, JSON.stringify(swap.body)).toBe(200);
    expect(cookieOf(swap)).toBe("");
    expect((await ok(portal("GET", "/portal/me", pam))).customers[0]).toMatchObject({ phone: null, altPhone: shown(PAM) });
    // Gone from both boxes: refused, and nothing is changed.
    const gone = await portal("PUT", `/portal/customers/${ID.pam}`, pam, { phone: "", altPhone: "", ...address });
    expect(gone.status).toBe(400);
    expect(gone.body.error).toMatch(/another 10-digit mobile number/);
    expect((await call("GET", `/customers/${ID.pam}`, "office")).body.altPhone).toBe(shown(PAM));
    // Replaced by a new number in the other box (no cell phone): they stay signed in, under the new one.
    const moved = await portal("PUT", `/portal/customers/${ID.pam}`, pam, { phone: "", altPhone: PAM2, ...address });
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    const fresh = cookieOf(moved);
    expect(fresh).not.toBe("");
    expect((await ok(portal("GET", "/portal/me", fresh))).viewer.phone).toBe(`(405) 550-${tail}`);
    expect((await portal("GET", "/portal/me", pam)).status).toBe(401);
    await textChoices({ portalCodes: false });
  });
});
