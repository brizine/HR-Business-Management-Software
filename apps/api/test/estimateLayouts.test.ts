/** Estimate layouts: many of them, a default for email and for text, picked on estimates, templates and offers; the page and the PDF follow them. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { inflateSync } from "node:zlib";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { DEFAULT_ESTIMATE_LAYOUT, cleanEstimateLayout } from "@crewdesk/shared";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { estimates } from "../src/db/schema";
import { setEmailTransport, type EmailMessage } from "../src/lib/channels";
import { flushNotifications, setPushTransport } from "../src/lib/notify";
import { TEXT_QUEUE, setTextingProvider } from "../src/lib/texting";

let app: FastifyInstance;
const suffix = Date.now();
const email = (x: string) => `${x}-${suffix}@layout.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};
const mails: EmailMessage[] = [];
const texts: { to: string; body: string }[] = [];
const KEY = `layout-key-${suffix}`;
TEXT_QUEUE.gapMs = 0;
setTextingProvider({
  ready: true,
  async check(c) { if (c.key !== KEY) throw new Error("Talkroute didn't accept that API key"); return { accountName: "Test" }; },
  async numbers() { return [{ number: "+14055550199", label: "Office", canSend: true }]; },
  async send(_c, to, body) { texts.push({ to, body }); return { id: `m_${suffix}_${texts.length}` }; },
  async inbound() { return []; },
});

async function call(method: string, url: string, who: string | null, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: who ? { authorization: `Bearer ${T[who]}` } : {} });
  let body: any = null;
  try { body = res.json(); } catch { body = res.rawPayload; }
  return { status: res.statusCode, body, headers: res.headers, raw: res.rawPayload };
}
/** The words drawn in a PDF (pdf-lib writes text as hex strings in compressed streams). */
function pdfText(pdf: Uint8Array | Buffer): string {
  const s = Buffer.from(pdf).toString("latin1");
  let out = "";
  for (const m of s.matchAll(/stream\n([\s\S]*?)\nendstream/g)) {
    let body: string;
    try { body = inflateSync(Buffer.from(m[1], "latin1")).toString("latin1"); } catch { continue; }
    for (const t of body.matchAll(/<([0-9A-Fa-f]+)> Tj/g)) out += Buffer.from(t[1], "hex").toString("latin1") + " ";
    out += "\n";
  }
  return out.replace(/ +/g, " ");
}
const layout = (more: object = {}) => ({ ...DEFAULT_ESTIMATE_LAYOUT, ...more });
const tokenOf = async (id: string) => (await db.select().from(estimates).where(eq(estimates.id, id)))[0].token!;

beforeAll(async () => {
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  setEmailTransport({ send: async (m) => { mails.push(m); } });
  app = await buildApp({ logger: false });
  T.owner = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Layout Co", firstName: "Lee", lastName: "Owner", email: email("owner"), password: "password123" } })).json().token;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  await call("PUT", "/company", "owner", { name: "Layout Co", addressLine1: "1 Main", city: "Norman", state: "OK", zip: "73069", email: "office@layout.test", phone: "(405) 555-0100", timezone: "America/Chicago" });
  await call("POST", "/employees", "owner", { firstName: "Olive", lastName: "Office", email: email("office"), password: "password123", role: "manager" });
  T.office = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email("office"), password: "password123" } })).json().token;
  T.other = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Other Co", firstName: "Oz", lastName: "Other", email: email("other"), password: "password123" } })).json().token;
  await call("PUT", "/auth/policy", "other", { twoFactorRequiredFor: "none" });
  ID.amy = (await call("POST", "/customers", "office", { firstName: "Amy", lastName: "Aster", email: email("amy"), phone: "(405) 555-0101", delivery: ["email", "text"], property: { street: "5 Elm St", city: "Norman", zip: "73069" } })).body.id;
  ID.amyProp = (await call("GET", `/customers/${ID.amy}`, "office")).body.properties[0].id;
  await call("PUT", "/texting/settings", "owner", { apiKey: KEY, fromNumber: "405-555-0199" });
});

afterAll(async () => {
  setTextingProvider(null);
  setEmailTransport(null);
  await app.close();
  await flushNotifications();
  await pool.end();
});

describe("estimate layouts", () => {
  it("keeps layouts whole and makes one the default for email and one for text", async () => {
    // A layout saved without some sections gets them back where they'd usually be; extra copies are dropped.
    const clean = cleanEstimateLayout({ sections: [{ key: "terms" }, { key: "program", heading: "Your Program" }, { key: "program" }, { key: "text", heading: "Why prepay?", body: "Save {{PREPAY_SAVINGS}}" }] });
    expect(clean.sections.map((s) => s.key)).toEqual(["offer", "terms", "program", "addons", "totals", "notes", "text"]);
    expect(clean.sections.find((s) => s.key === "text")!.id).toBe("t1");
    expect(clean.accent).toBe("#1f7a3a");

    const bad = await call("POST", "/estimate-layouts", "office", { name: "", layout: layout() });
    expect(bad.status).toBe(400);
    const email = await call("POST", "/estimate-layouts", "office", { name: "Email look", layout: layout({ accent: "#224488", header: { ...DEFAULT_ESTIMATE_LAYOUT.header, number: false } }) });
    expect(email.status, JSON.stringify(email.body)).toBe(200);
    ID.email = email.body.id;
    const phone = await call("POST", "/estimate-layouts", "office", { name: "Phone look", layout: layout({
      header: { ...DEFAULT_ESTIMATE_LAYOUT.header, dates: false, amount: "none" },
      sections: [
        { key: "text", id: "hi", heading: "Hi {{CUSTOMER_FIRST_NAME}}!", body: "Thanks for being with {{COMPANY_NAME}}. Call {{COMPANY_PHONE}} with questions." },
        { key: "program", heading: "Your Program" }, { key: "addons", heading: "Add More", body: "Tick what you'd like." }, { key: "totals" }, { key: "notes", show: false }, { key: "terms" },
      ],
    }) });
    expect(phone.status, JSON.stringify(phone.body)).toBe(200);
    ID.phone = phone.body.id;
    expect(phone.body.layout.sections.map((s: any) => s.key)).toEqual(["offer", "text", "program", "addons", "totals", "notes", "terms"]);
    // One default for each.
    expect((await call("PUT", `/estimate-layouts/${ID.email}/default`, "office", { for: "email", on: true })).body).toMatchObject({ isDefault: true, isTextDefault: false });
    expect((await call("PUT", `/estimate-layouts/${ID.phone}/default`, "office", { for: "text", on: true })).body).toMatchObject({ isDefault: false, isTextDefault: true });
    expect((await call("PUT", `/estimate-layouts/${ID.phone}/default`, "office", { for: "email", on: true })).body).toMatchObject({ isDefault: true, isTextDefault: true });
    let list = (await call("GET", "/estimate-layouts", "office")).body;
    expect(list.map((l: any) => [l.name, l.isDefault, l.isTextDefault])).toEqual([["Email look", false, false], ["Phone look", true, true]]);
    await call("PUT", `/estimate-layouts/${ID.email}/default`, "office", { for: "email", on: true });
    list = (await call("GET", "/estimate-layouts", "office")).body;
    expect(list.map((l: any) => [l.name, l.isDefault, l.isTextDefault])).toEqual([["Email look", true, false], ["Phone look", false, true]]);
    // Another company can't see or use them.
    expect((await call("GET", `/estimate-layouts/${ID.email}`, "other")).status).toBe(404);
    const copy = await call("POST", `/estimate-layouts/${ID.phone}/copy`, "office");
    expect(copy.body).toMatchObject({ name: "Phone look (copy)", isDefault: false, isTextDefault: false });
    expect((await call("DELETE", `/estimate-layouts/${copy.body.id}`, "office")).body).toEqual({ ok: true });
  });

  it("the customer's page uses the email layout, or the text one when opened from a text", async () => {
    const e = await call("POST", "/estimates", "office", { customerId: ID.amy, propertyId: ID.amyProp, title: "Spring program", customerNotes: "See you soon", lines: [{ description: "Fertilizer", quantity: 1, unitPriceCents: 6000 }] });
    expect(e.status, JSON.stringify(e.body)).toBe(200);
    ID.est = e.body.id;
    expect(e.body).toMatchObject({ layoutId: null, textLayoutId: null });
    texts.length = 0; mails.length = 0;
    expect((await call("POST", `/estimates/${ID.est}/send`, "office", { via: ["email", "text"] })).status).toBe(200);
    for (let i = 0; i < 50 && !texts.length; i++) await new Promise((r) => setTimeout(r, 30));
    // The text's link opens with the text layout; the email's doesn't.
    expect(texts[0].body).toMatch(/\/estimate\/[\w-]+\?v=t/);
    expect(mails[0].html).not.toContain("?v=t");
    const token = await tokenOf(ID.est);
    const byEmail = (await call("GET", `/public/estimates/${token}`, null)).body;
    expect(byEmail.layout).toMatchObject({ accent: "#224488", header: { number: false, dates: true } });
    const byText = (await call("GET", `/public/estimates/${token}?v=t`, null)).body;
    expect(byText.layout.header).toMatchObject({ dates: false, amount: "none" });
    // Its words filled in for this customer.
    expect(byText.layout.sections.find((s: any) => s.key === "text")).toMatchObject({ heading: "Hi Amy!", body: "Thanks for being with Layout Co. Call (405) 555-0100 with questions." });
    expect(byText.layout.sections.find((s: any) => s.key === "addons")).toMatchObject({ heading: "Add More", body: "Tick what you'd like." });
    // The estimate's own picks win; another company's layout can't be picked.
    const cur = (await call("GET", `/estimates/${ID.est}`, "office")).body;
    const body = (more: object) => ({ customerId: ID.amy, propertyId: ID.amyProp, title: cur.title, lines: cur.lines, ...more });
    const theirs = await call("POST", "/estimate-layouts", "other", { name: "Theirs", layout: layout() });
    expect((await call("PUT", `/estimates/${ID.est}`, "office", body({ layoutId: theirs.body.id }))).body.error).toBe("That estimate layout doesn't exist");
    const upd = await call("PUT", `/estimates/${ID.est}`, "office", body({ layoutId: ID.phone, textLayoutId: ID.email }));
    expect(upd.body).toMatchObject({ layoutId: ID.phone, textLayoutId: ID.email });
    expect((await call("GET", `/public/estimates/${token}`, null)).body.layout.header.amount).toBe("none");
    expect((await call("GET", `/public/estimates/${token}?v=t`, null)).body.layout.accent).toBe("#224488");
  });

  it("the PDF follows the layout: its order, headings, hidden sections and text", async () => {
    const token = await tokenOf(ID.est);
    // Email layout (the phone one, picked above): its text block first, notes hidden.
    const pdf = await call("GET", `/public/estimates/${token}/pdf`, null);
    expect(pdf.headers["content-type"]).toMatch(/pdf/);
    const words = pdfText(pdf.raw);
    expect(words).toContain("Hi Amy!");
    expect(words).toContain("Your Program");
    expect(words).not.toContain("See you soon");
    expect(words.indexOf("Hi Amy!")).toBeLessThan(words.indexOf("Your Program"));
    // The editor's preview: a sample estimate in a layout that isn't saved yet.
    const prev = await call("POST", "/estimate-layouts/preview-pdf", "office", { layout: layout({ sections: [{ key: "text", heading: "Why Prepay?", body: "Save {{PREPAY_SAVINGS}} with {{COMPANY_NAME}}." }, ...DEFAULT_ESTIMATE_LAYOUT.sections] }), offer: true });
    expect(prev.headers["content-type"]).toMatch(/pdf/);
    const pw = pdfText(prev.raw);
    expect(pw).toContain("Why Prepay?");
    expect(pw).toContain("Save 5% with Layout Co.");
    expect(pw).toContain("Prepay now");
    expect(pw).toMatch(/Prepay by January 31, \d{4} and save 5%\./);
    expect(pw).not.toContain("{{");
    expect(pw).toContain("Tree & Shrub Program");
  });

  it("templates and prepay offers carry layouts to the estimates they make; a deleted layout falls back to the default", async () => {
    const tpl = await call("POST", "/estimate-templates", "office", { name: "With looks", lines: [{ description: "Aeration", unitPriceCents: 9000, optional: false }], layoutId: ID.email, textLayoutId: ID.phone });
    expect(tpl.status, JSON.stringify(tpl.body)).toBe(200);
    expect(tpl.body).toMatchObject({ layoutId: ID.email, textLayoutId: ID.phone });
    const saved = await call("POST", `/estimate-templates/from-estimate/${ID.est}`, "office", { name: "From the estimate" });
    expect(saved.body).toMatchObject({ layoutId: ID.phone, textLayoutId: ID.email });
    const today = (await call("GET", "/my-day", "office")).body.today;
    const deadline = new Date(Date.parse(`${today}T00:00:00Z`) + 30 * 86_400_000).toISOString().slice(0, 10);
    const o = await call("POST", "/prepay-offers", "office", {
      name: "Looks offer", seasonYear: 2027, templateId: tpl.body.id, discountKind: "percent", discountValue: 5, deadline, via: ["email"], tagName: "PrePay2027",
      emailSubject: "Renew", emailBody: "Hi {{ESTIMATE_LINK}}", textBody: "Hi {{ESTIMATE_LINK}}", textLayoutId: ID.email,
    });
    expect(o.status, JSON.stringify(o.body)).toBe(200);
    expect((await call("POST", `/prepay-offers/${o.body.id}/send`, "office", { recipients: [{ customerId: ID.amy, propertyId: ID.amyProp }] })).body.made).toBe(1);
    for (let i = 0; i < 100 && (await call("GET", `/prepay-offers/${o.body.id}`, "office")).body.sending; i++) await new Promise((r) => setTimeout(r, 30));
    const [made] = await db.select().from(estimates).where(eq(estimates.prepayOfferId, o.body.id));
    // The offer's text layout; the template's email layout.
    expect(made).toMatchObject({ layoutId: ID.email, textLayoutId: ID.email });
    // Deleted: the estimate uses the company's default.
    await call("DELETE", `/estimate-layouts/${ID.email}`, "office");
    const token = await tokenOf(ID.est);
    expect((await call("GET", `/public/estimates/${token}?v=t`, null)).body.layout.header.amount).toBe("none");
    expect((await call("GET", `/estimates/${ID.est}`, "office")).body.textLayoutId).toBeNull();
  });
});
