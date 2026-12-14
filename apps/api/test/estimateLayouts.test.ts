/** Estimate layouts: many of them, a default for email and for text, picked on estimates, templates and offers; the page and the PDF follow them. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { inflateSync } from "node:zlib";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { DEFAULT_ESTIMATE_LAYOUT, cleanEstimateDesign, estimateStarters, newBlock, newEstimateBlock, newRow, standardEstimateDesign, type EmailDesign } from "@crewdesk/shared";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { estimateLayouts, estimates, prepayOffers } from "../src/db/schema";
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
/** Whether a PDF draws anything in a color (its fill color set to it). */
function pdfHasColor(pdf: Uint8Array | Buffer, hex: string): boolean {
  const want = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const s = Buffer.from(pdf).toString("latin1");
  for (const m of s.matchAll(/stream\n([\s\S]*?)\nendstream/g)) {
    let body: string;
    try { body = inflateSync(Buffer.from(m[1], "latin1")).toString("latin1"); } catch { continue; }
    for (const c of body.matchAll(/([\d.]+) ([\d.]+) ([\d.]+) rg/g)) if ([1, 2, 3].every((i) => Math.abs(Number(c[i]) - want[i - 1]) < 0.003)) return true;
  }
  return false;
}
/** A design: a paragraph (with fill-ins), then the estimate's blocks. */
function design(o: { para?: string; accent?: string; blocks?: ReturnType<typeof newEstimateBlock>[] } = {}): EmailDesign {
  const para = { ...newBlock("paragraph"), p: { ...newBlock("paragraph").p, html: o.para ?? "<p>Hi {{CUSTOMER_FIRST_NAME}}, thanks for choosing {{COMPANY_NAME}}.</p>" } };
  const blocks = o.blocks ?? [newEstimateBlock("est_header"), newEstimateBlock("est_program", { heading: "Your Program" }), newEstimateBlock("est_totals"), newEstimateBlock("est_notes"), newEstimateBlock("est_accept")];
  return { v: 1, p: { ...standardEstimateDesign().p, accent: o.accent ?? "#1f7a3a" }, rows: [newRow([12], [para]), newRow([12], blocks)] };
}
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
  it("keeps designs: one default for email and one for text; older layouts open as designs", async () => {
    // A layout saved before the builder (settings) opens as a design.
    const old = cleanEstimateDesign({ ...DEFAULT_ESTIMATE_LAYOUT, sections: [{ key: "text", heading: "Why prepay?", body: "Save {{PREPAY_SAVINGS}}" }, ...DEFAULT_ESTIMATE_LAYOUT.sections] }, null);
    expect(old.rows[0].columns[0].blocks.map((b) => b.type)).toEqual(["est_header", "title", "paragraph", "est_offer", "est_program", "est_addons", "est_totals", "est_notes", "est_terms", "est_accept"]);
    // The HTML block isn't allowed in an estimate.
    const html = design();
    html.rows[0].columns[0].blocks.push({ ...newBlock("html"), p: { html: "<b>x</b>" } });
    expect((await call("POST", "/estimate-layouts", "office", { name: "With HTML", design: html })).status).toBe(400);
    expect((await call("POST", "/estimate-layouts", "office", { name: "", design: design() })).status).toBe(400);
    const email = await call("POST", "/estimate-layouts", "office", { name: "Email look", design: design({ accent: "#224488" }) });
    expect(email.status, JSON.stringify(email.body)).toBe(200);
    ID.email = email.body.id;
    const phone = await call("POST", "/estimate-layouts", "office", { name: "Phone look", design: design({
      para: '<p>Hi {{CUSTOMER_FIRST_NAME}}! Call {{COMPANY_PHONE}} with questions.<img src=x onerror="alert(1)"><script>alert(2)</script></p>',
      blocks: [newEstimateBlock("est_header", { dates: false, amount: "none" }), newEstimateBlock("est_program", { heading: "Your Program" }), newEstimateBlock("est_addons", { heading: "Add More", sub: "Tick what you'd like." }), newEstimateBlock("est_notes", { hideOn: "desktop" }), newEstimateBlock("est_accept", { acceptText: "Renew Now {{CUSTOMER_FIRST_NAME}}", bg: "#aa2200", note: '<p><strong>Questions?</strong> Call <span style="color: #aa2200">{{COMPANY_PHONE}}</span>.<img src=x onerror="alert(1)"></p>', paygSub: "<p>Billed <em>each</em> visit</p><p>no fees</p>" })],
    }) });
    expect(phone.status, JSON.stringify(phone.body)).toBe(200);
    ID.phone = phone.body.id;
    // Saved cleaned: no scripts, no event handlers.
    const savedPara = phone.body.design.rows[0].columns[0].blocks[0].p.html;
    expect(savedPara).not.toMatch(/script|onerror/);
    expect(savedPara).toContain("Hi {{CUSTOMER_FIRST_NAME}}!");
    expect((await call("PUT", `/estimate-layouts/${ID.email}/default`, "office", { for: "email", on: true })).body).toMatchObject({ isDefault: true, isTextDefault: false });
    expect((await call("PUT", `/estimate-layouts/${ID.phone}/default`, "office", { for: "text", on: true })).body).toMatchObject({ isDefault: false, isTextDefault: true });
    expect((await call("PUT", `/estimate-layouts/${ID.phone}/default`, "office", { for: "email", on: true })).body).toMatchObject({ isDefault: true, isTextDefault: true });
    let list = (await call("GET", "/estimate-layouts", "office")).body;
    expect(list.map((l: any) => [l.name, l.isDefault, l.isTextDefault])).toEqual([["Email look", false, false], ["Phone look", true, true]]);
    await call("PUT", `/estimate-layouts/${ID.email}/default`, "office", { for: "email", on: true });
    list = (await call("GET", "/estimate-layouts", "office")).body;
    expect(list.map((l: any) => [l.name, l.isDefault, l.isTextDefault])).toEqual([["Email look", true, false], ["Phone look", false, true]]);
    expect((await call("GET", `/estimate-layouts/${ID.email}`, "other")).status).toBe(404);
    const copy = await call("POST", `/estimate-layouts/${ID.phone}/copy`, "office");
    expect(copy.body).toMatchObject({ name: "Phone look (copy)", isDefault: false, isTextDefault: false });
    expect((await call("DELETE", `/estimate-layouts/${copy.body.id}`, "office")).body).toEqual({ ok: true });
    // A layout from before the builder, still in the database, opens as a design.
    const companyId = (await db.select().from(estimateLayouts).where(eq(estimateLayouts.id, ID.email)))[0].companyId;
    const [legacy] = await db.insert(estimateLayouts).values({ companyId, name: "Old settings", layout: DEFAULT_ESTIMATE_LAYOUT }).returning();
    const opened = (await call("GET", `/estimate-layouts/${legacy.id}`, "office")).body;
    expect(opened.design.rows.at(-1).columns[0].blocks.map((b: any) => b.type)).toContain("est_program");
    await db.delete(estimateLayouts).where(eq(estimateLayouts.id, legacy.id));
    // Starters are whole designs.
    expect(estimateStarters({ logoUrl: null, name: "Layout Co", phone: null, email: null }).map((x) => x.key)).toEqual(["clean", "band", "letter", "standard"]);
  });

  it("the customer's page gets its design filled in: the email one, or the text one when opened from a text", async () => {
    const e = await call("POST", "/estimates", "office", { customerId: ID.amy, propertyId: ID.amyProp, title: "Spring program", customerNotes: "See you soon", lines: [{ description: "Fertilizer", quantity: 1, unitPriceCents: 6000 }] });
    expect(e.status, JSON.stringify(e.body)).toBe(200);
    ID.est = e.body.id;
    texts.length = 0; mails.length = 0;
    expect((await call("POST", `/estimates/${ID.est}/send`, "office", { via: ["email", "text"] })).status).toBe(200);
    for (let i = 0; i < 50 && !texts.length; i++) await new Promise((r) => setTimeout(r, 30));
    // The text's link opens with the text layout; the email's doesn't.
    expect(texts[0].body).toMatch(/\/estimate\/[\w-]+\?v=t/);
    expect(mails[0].html).not.toContain("?v=t");
    const token = await tokenOf(ID.est);
    const byEmail = (await call("GET", `/public/estimates/${token}`, null)).body;
    expect(byEmail.design.p.accent).toBe("#224488");
    expect(byEmail.design.rows[0].columns[0].blocks[0].html).toContain("Hi Amy, thanks for choosing Layout Co.");
    const byText = (await call("GET", `/public/estimates/${token}?v=t`, null)).body;
    const blocks = byText.design.rows.flatMap((r: any) => r.columns.flatMap((c: any) => c.blocks));
    expect(blocks[0].html).toContain("Hi Amy! Call (405) 555-0100 with questions.");
    expect(blocks[0].html).not.toMatch(/script|onerror/);
    expect(blocks.find((b: any) => b.type === "est_header").p).toMatchObject({ dates: false, amount: "none" });
    expect(blocks.find((b: any) => b.type === "est_addons").p).toMatchObject({ heading: "Add More", sub: "Tick what you'd like." });
    // The Accept buttons' own words and color, filled in; settings left alone keep their defaults.
    const accept = blocks.find((b: any) => b.type === "est_accept").p;
    expect(accept).toMatchObject({ acceptText: "Renew Now Amy", prepayText: "", bg: "#aa2200", paygText: "Pay As We Go", declineText: "Decline" });
    // Formatted words keep their bold and colors, lose anything that runs, and one-line ones lose their paragraphs.
    expect(accept.note).toBe('<p><strong>Questions?</strong> Call <span style="color:#aa2200">(405) 555-0100</span>.</p>');
    expect(accept.paygSub).toBe("Billed <em>each</em> visit<br />no fees");
    // The estimate's own picks win; another company's layout can't be picked.
    const cur = (await call("GET", `/estimates/${ID.est}`, "office")).body;
    const body = (more: object) => ({ customerId: ID.amy, propertyId: ID.amyProp, title: cur.title, customerNotes: cur.customerNotes, lines: cur.lines, ...more });
    const theirs = await call("POST", "/estimate-layouts", "other", { name: "Theirs", design: design() });
    expect((await call("PUT", `/estimates/${ID.est}`, "office", body({ layoutId: theirs.body.id }))).body.error).toBe("That estimate layout doesn't exist");
    const upd = await call("PUT", `/estimates/${ID.est}`, "office", body({ layoutId: ID.phone, textLayoutId: ID.email }));
    expect(upd.body).toMatchObject({ layoutId: ID.phone, textLayoutId: ID.email });
    expect((await call("GET", `/public/estimates/${token}`, null)).body.design.rows[0].columns[0].blocks[0].html).toContain("Hi Amy!");
    expect((await call("GET", `/public/estimates/${token}?v=t`, null)).body.design.p.accent).toBe("#224488");
  });

  it("the PDF is drawn from the design: its words filled in, its order, hidden blocks left off", async () => {
    const token = await tokenOf(ID.est);
    // Email layout (the phone one, picked above): its paragraph first, the notes hidden on paper.
    const pdf = await call("GET", `/public/estimates/${token}/pdf`, null);
    expect(pdf.headers["content-type"]).toMatch(/pdf/);
    const words = pdfText(pdf.raw);
    expect(words).toContain("Hi Amy!");
    expect(words).toContain("Your Program");
    expect(words).toContain("Fertilizer");
    expect(words).not.toContain("See you soon");
    expect(words.indexOf("Hi Amy!")).toBeLessThan(words.indexOf("Your Program"));
    // The builder's PDF view: a sample estimate in a design that isn't saved yet.
    const sample = estimateStarters({ logoUrl: null, name: "Layout Co", phone: "(405) 555-0100", email: null }).find((x) => x.key === "letter")!.design;
    const prev = await call("POST", "/estimate-layouts/preview-pdf", "office", { design: sample, offer: true });
    expect(prev.headers["content-type"]).toMatch(/pdf/);
    const pw = pdfText(prev.raw);
    expect(pw).toContain("Hi Pat,");
    expect(pw).toMatch(/Prepay by January 31, \d{4} and save 5%\./);
    expect(pw).toContain("Prepay now");
    expect(pw).toContain("Tree & Shrub Program");
    expect(pw).not.toContain("{{");
  });

  it("a title typed in the layout takes the place of the estimate's own, merge tags filled in; blank keeps the estimate's", async () => {
    const titled = await call("POST", "/estimate-layouts", "office", { name: "Titled", design: design({ blocks: [
      newEstimateBlock("est_header", { title: '<p>Your <strong>{{ESTIMATE_TITLE}}</strong>, {{CUSTOMER_FIRST_NAME}}<script>alert(1)</script></p>' }),
      newEstimateBlock("est_program", { heading: "Your Program" }), newEstimateBlock("est_accept", { prepayText: "Pre Pay, {{CUSTOMER_FIRST_NAME}}!" }),
    ] }) });
    expect(titled.status, JSON.stringify(titled.body)).toBe(200);
    const saved = titled.body.design.rows[1].columns[0].blocks[0].p.title;
    expect(saved).toBe("Your <strong>{{ESTIMATE_TITLE}}</strong>, {{CUSTOMER_FIRST_NAME}}");
    const cur = (await call("GET", `/estimates/${ID.est}`, "office")).body;
    const pick = (layoutId: string) => call("PUT", `/estimates/${ID.est}`, "office", { customerId: ID.amy, propertyId: ID.amyProp, title: cur.title, customerNotes: cur.customerNotes, lines: cur.lines, layoutId, textLayoutId: cur.textLayoutId });
    expect((await pick(titled.body.id)).status).toBe(200);
    const token = await tokenOf(ID.est);
    const header = (d: any) => d.rows.flatMap((r: any) => r.columns.flatMap((c: any) => c.blocks)).find((b: any) => b.type === "est_header").p;
    const filled = (await call("GET", `/public/estimates/${token}`, null)).body.design;
    expect(header(filled).title).toBe("Your <strong>Spring program</strong>, Amy");
    // The Pre Pay words (plain, like the other button words) are filled in too.
    expect(filled.rows.flatMap((r: any) => r.columns.flatMap((c: any) => c.blocks)).find((b: any) => b.type === "est_accept").p.prepayText).toBe("Pre Pay, Amy!");
    let words = pdfText((await call("GET", `/public/estimates/${token}/pdf`, null)).raw);
    expect(words).toMatch(/Your\s+Spring program\s*,\s*Amy/);
    expect(words).not.toContain("{{");
    // Back on a layout whose header has no title of its own: the estimate's title.
    expect((await pick(cur.layoutId)).status).toBe(200);
    expect(header((await call("GET", `/public/estimates/${token}`, null)).body.design).title).toBe("");
    words = pdfText((await call("GET", `/public/estimates/${token}/pdf`, null)).raw);
    expect(words).toContain("Spring program");
    expect(words).not.toMatch(/Your\s+Spring program/);
    // The builder's PDF view fills the title's merge tags with the made-up estimate's.
    const prev = await call("POST", "/estimate-layouts/preview-pdf", "office", { design: titled.body.design, offer: false });
    expect(pdfText(prev.raw)).toMatch(/Your\s+Your \d{4} Lawn Program\s*,\s*Pat/);
    await call("DELETE", `/estimate-layouts/${titled.body.id}`, "office");
  });

  it("every block's words can be changed, buttons hidden and text lined up, on the page and the PDF", async () => {
    const worded = await call("POST", "/estimate-layouts", "office", { name: "Worded", design: design({ blocks: [
      newEstimateBlock("est_header", { preparedFor: "Made for", docTitle: "QUOTE", serviceLabel: "Where", declinedNote: "Sorry to see you go, {{CUSTOMER_FIRST_NAME}}.", acceptedThanks: "Talk soon!" }),
      newEstimateBlock("est_program", { heading: "Your Program", align: "center", descHead: "Service", amountHead: "Cost" }),
      newEstimateBlock("est_totals", { subtotalLabel: "Sum for {{CUSTOMER_FIRST_NAME}}", totalLabel: "Grand <b>total</b>", align: "left" }),
      newEstimateBlock("est_notes", { align: "right" }),
      newEstimateBlock("est_accept", { showChanges: false, showDecline: false, acceptOnline: "Approve online", acceptedBy: "Signed", changesHeading: "Tweak it" }),
    ] }) });
    expect(worded.status, JSON.stringify(worded.body)).toBe(200);
    const blocksOf = (d: any) => d.rows.flatMap((r: any) => r.columns.flatMap((c: any) => c.blocks));
    // Plain words lose markup when saved.
    expect(blocksOf(worded.body.design).find((b: any) => b.type === "est_totals").p.totalLabel).toBe("Grand total");
    const cur = (await call("GET", `/estimates/${ID.est}`, "office")).body;
    const pick = (layoutId: string) => call("PUT", `/estimates/${ID.est}`, "office", { customerId: ID.amy, propertyId: ID.amyProp, title: cur.title, customerNotes: cur.customerNotes, lines: cur.lines, layoutId, textLayoutId: cur.textLayoutId });
    expect((await pick(worded.body.id)).status).toBe(200);
    const token = await tokenOf(ID.est);
    const shown = blocksOf((await call("GET", `/public/estimates/${token}`, null)).body.design);
    expect(shown.find((b: any) => b.type === "est_totals").p).toMatchObject({ subtotalLabel: "Sum for Amy", totalLabel: "Grand total", align: "left" });
    expect(shown.find((b: any) => b.type === "est_accept").p).toMatchObject({ showChanges: false, showDecline: false, changesHeading: "Tweak it" });
    expect(shown.find((b: any) => b.type === "est_program").p.align).toBe("center");
    // The messages once it's answered, and the sentences on the steps, are words too (filled in like the rest).
    expect(shown.find((b: any) => b.type === "est_header").p).toMatchObject({ declinedNote: "Sorry to see you go, Amy.", acceptedThanks: "Talk soon!" });
    const words = pdfText((await call("GET", `/public/estimates/${token}/pdf`, null)).raw);
    for (const w of ["QUOTE", "Made for", "Where: ", "Service", "Cost", "Sum for Amy", "Grand total", "Approve online", "Signed"]) expect(words, w).toContain(w);
    for (const w of ["ESTIMATE", "Prepared for", "Subtotal", "Accept online", "Accepted by"]) expect(words, w).not.toContain(w);
    // A layout that changes nothing keeps the standard words.
    expect((await pick(cur.layoutId)).status).toBe(200);
    const plain = pdfText((await call("GET", `/public/estimates/${token}/pdf`, null)).raw);
    for (const w of ["Description", "Amount", "Accept online", "Accepted by"]) expect(plain, w).toContain(w);
    await call("DELETE", `/estimate-layouts/${worded.body.id}`, "office");
  });

  it("Notes and Terms can show words typed in the layout (the estimate's own as a merge tag), and the subtotal can be left off", async () => {
    const typed = await call("POST", "/estimate-layouts", "office", { name: "Typed notes", design: design({ blocks: [
      newEstimateBlock("est_header"), newEstimateBlock("est_program"),
      newEstimateBlock("est_totals", { subtotal: false }),
      newEstimateBlock("est_notes", { body: "<p>Thanks, {{CUSTOMER_FIRST_NAME}}!</p><p>{{ESTIMATE_NOTES}}</p>" }),
      newEstimateBlock("est_terms", { body: "<p><strong>No contracts.</strong> Cancel any time.</p><script>alert(1)</script>" }),
      newEstimateBlock("est_accept"),
    ] }) });
    expect(typed.status, JSON.stringify(typed.body)).toBe(200);
    const blocksOf = (d: any) => d.rows.flatMap((r: any) => r.columns.flatMap((c: any) => c.blocks));
    const cur = (await call("GET", `/estimates/${ID.est}`, "office")).body;
    const put = (layoutId: string, customerNotes: string | null, terms: string | null) =>
      call("PUT", `/estimates/${ID.est}`, "office", { customerId: ID.amy, propertyId: ID.amyProp, title: cur.title, customerNotes, terms, lines: cur.lines, layoutId, textLayoutId: cur.textLayoutId });
    expect((await put(typed.body.id, "See you in spring.", "Own terms here")).status).toBe(200);
    const token = await tokenOf(ID.est);
    const shown = blocksOf((await call("GET", `/public/estimates/${token}`, null)).body.design);
    // Filled in for this estimate: the customer's name and the estimate's own notes; nothing unsafe kept.
    expect(shown.find((b: any) => b.type === "est_notes").p.body).toBe("<p>Thanks, Amy!</p><p>See you in spring.</p>");
    const terms = shown.find((b: any) => b.type === "est_terms").p.body;
    expect(terms).toContain("<strong>No contracts.</strong> Cancel any time.");
    expect(terms).not.toContain("script");
    expect(shown.find((b: any) => b.type === "est_totals").p.subtotal).toBe(false);
    const words = pdfText((await call("GET", `/public/estimates/${token}/pdf`, null)).raw);
    for (const w of ["Thanks, Amy!", "See you in spring.", "No contracts.", "Cancel any time."]) expect(words, w).toContain(w);
    for (const w of ["Own terms here", "Subtotal"]) expect(words, w).not.toContain(w);
    // Blank text: each estimate's own notes and terms, as before (and the subtotal shows by default).
    const blank = await call("POST", "/estimate-layouts", "office", { name: "Own notes", design: design({ blocks: [
      newEstimateBlock("est_header"), newEstimateBlock("est_program"), newEstimateBlock("est_totals"), newEstimateBlock("est_notes"), newEstimateBlock("est_terms"), newEstimateBlock("est_accept"),
    ] }) });
    expect((await put(blank.body.id, "See you in spring.", "Own terms here")).status).toBe(200);
    const own = pdfText((await call("GET", `/public/estimates/${token}/pdf`, null)).raw);
    for (const w of ["See you in spring.", "Own terms here", "Subtotal"]) expect(own, w).toContain(w);
    expect(own).not.toContain("No contracts.");
    expect((await put(cur.layoutId, cur.customerNotes ?? null, cur.terms ?? null)).status).toBe(200);
    for (const id of [typed.body.id, blank.body.id]) await call("DELETE", `/estimate-layouts/${id}`, "office");
  });

  it("the pages after an answer (thank you, message sent, declined, the card page) take the layout's words: boxes cleaned and filled in, never on the PDF", async () => {
    const made = await call("POST", "/estimate-layouts", "office", { name: "After pages", design: design({ blocks: [
      newEstimateBlock("est_header"), newEstimateBlock("est_program"), newEstimateBlock("est_totals"),
      newEstimateBlock("est_accept", {
        thanksHeading: "All Set, {{CUSTOMER_FIRST_NAME}}!", changesPageHeading: "<b>Message received</b>",
        thanksBox: "<p>We'll call <strong>{{CUSTOMER_FIRST_NAME}}</strong> at {{COMPANY_PHONE}} to schedule.</p><ul><li>First visit in spring</li></ul><script>alert(1)</script>",
        changesBox: "<p>Got it. We'll reply within a day.</p><img src=x onerror=\"alert(1)\">",
        declinedBox: "<p>Sorry to see you go.</p>",
        cardBox: "<p>Put a card on file for <em>{{COMPANY_NAME}}</em>.</p>",
      }),
    ] }) });
    expect(made.status, JSON.stringify(made.body)).toBe(200);
    // Kept as typed (cleaned) on the saved layout.
    const saved = (await call("GET", `/estimate-layouts/${made.body.id}`, "office")).body;
    const keptP = saved.design.rows.flatMap((r: any) => r.columns.flatMap((c: any) => c.blocks)).find((b: any) => b.type === "est_accept").p;
    expect(keptP.thanksBox).not.toContain("script");
    const cur = (await call("GET", `/estimates/${ID.est}`, "office")).body;
    const put = (layoutId: string) => call("PUT", `/estimates/${ID.est}`, "office", { customerId: ID.amy, propertyId: ID.amyProp, title: cur.title, customerNotes: cur.customerNotes ?? null, terms: cur.terms ?? null, lines: cur.lines, layoutId, textLayoutId: cur.textLayoutId });
    expect((await put(made.body.id)).status).toBe(200);
    const token = await tokenOf(ID.est);
    const p = (await call("GET", `/public/estimates/${token}`, null)).body.design.rows.flatMap((r: any) => r.columns.flatMap((c: any) => c.blocks)).find((b: any) => b.type === "est_accept").p;
    // The headings are plain words; the boxes keep bold, lists and emphasis, filled in for Amy.
    expect(p.thanksHeading).toBe("All Set, Amy!");
    expect(p.changesPageHeading).toBe("Message received");
    expect(p.thanksBox).toContain("<strong>Amy</strong> at (405) 555-0100 to schedule.");
    expect(p.thanksBox).toContain("<li>First visit in spring</li>");
    expect(p.thanksBox).not.toContain("script");
    expect(p.changesBox).toBe("<p>Got it. We'll reply within a day.</p>");
    expect(p.declinedBox).toBe("<p>Sorry to see you go.</p>");
    expect(p.cardBox).toBe("<p>Put a card on file for <em>Layout Co</em>.</p>");
    // The pages are the page's alone: none of it on the PDF.
    const words = pdfText((await call("GET", `/public/estimates/${token}/pdf`, null)).raw);
    for (const w of ["All Set", "We'll call", "Got it.", "Sorry to see you go", "Put a card on file"]) expect(words, w).not.toContain(w);
    expect((await put(cur.layoutId)).status).toBe(200);
    await call("DELETE", `/estimate-layouts/${made.body.id}`, "office");
  });

  it("templates and prepay offers carry layouts to the estimates they make; a deleted layout falls back to the default", async () => {
    const tpl = await call("POST", "/estimate-templates", "office", { name: "With looks", lines: [{ description: "Aeration", unitPriceCents: 9000, optional: false }], layoutId: ID.email, textLayoutId: ID.phone });
    expect(tpl.status, JSON.stringify(tpl.body)).toBe(200);
    expect(tpl.body).toMatchObject({ layoutId: ID.email, textLayoutId: ID.phone });
    const saved = await call("POST", `/estimate-templates/from-estimate/${ID.est}`, "office", { name: "From the estimate" });
    expect(saved.body).toMatchObject({ layoutId: ID.phone, textLayoutId: ID.email });
    const today = (await call("GET", "/my-day", "office")).body.today;
    const deadline = new Date(Date.parse(`${today}T00:00:00Z`) + 30 * 86_400_000).toISOString().slice(0, 10);
    const o = await call("POST", "/prepay-offers", "office", { name: "Looks offer", seasonYear: 2027, templateId: tpl.body.id, discountKind: "percent", discountValue: 5, deadline, via: ["email"], tagName: "PrePay2027", textLayoutId: ID.email });
    expect(o.status, JSON.stringify(o.body)).toBe(200);
    expect((await call("POST", `/prepay-offers/${o.body.id}/send`, "office", { recipients: [{ customerId: ID.amy, propertyId: ID.amyProp }] })).body.made).toBe(1);
    for (let i = 0; i < 100 && (await call("GET", `/prepay-offers/${o.body.id}`, "office")).body.sending; i++) await new Promise((r) => setTimeout(r, 30));
    const [made] = await db.select().from(estimates).where(eq(estimates.prepayOfferId, o.body.id));
    // The offer's text layout; the template's email layout.
    expect(made).toMatchObject({ layoutId: ID.email, textLayoutId: ID.email });
    // Deleted: the estimate uses the company's default (the phone layout for text).
    await call("DELETE", `/estimate-layouts/${ID.email}`, "office");
    const token = await tokenOf(ID.est);
    expect((await call("GET", `/public/estimates/${token}?v=t`, null)).body.design.rows[0].columns[0].blocks[0].html).toContain("Hi Amy!");
    expect((await call("GET", `/estimates/${ID.est}`, "office")).body.textLayoutId).toBeNull();
  });
  it("prepay offers have their own default layouts, apart from regular estimates'", async () => {
    const make = async (name: string, title: string) => {
      const r = await call("POST", "/estimate-layouts", "office", { name, design: design({ blocks: [newEstimateBlock("est_header", { title }), newEstimateBlock("est_program"), newEstimateBlock("est_accept")] }) });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      return r.body.id as string;
    };
    const est = await make("Estimates look", "EST LOOK"), offerEmail = await make("Offer look", "OFFER LOOK"), offerText = await make("Offer phone look", "OFFER PHONE LOOK");
    const tick = (id: string, which: string, on = true) => call("PUT", `/estimate-layouts/${id}/default`, "office", { for: which, on });
    await tick(est, "email"); await tick(est, "text");
    // Each tick is its own: an offer default leaves the estimates' defaults alone, and one layout can be several.
    expect((await tick(offerEmail, "offerEmail")).body).toMatchObject({ isDefault: false, isTextDefault: false, isOfferDefault: true, isOfferTextDefault: false });
    expect((await call("GET", `/estimate-layouts/${est}`, "office")).body).toMatchObject({ isDefault: true, isTextDefault: true, isOfferDefault: false });
    const titleOf = async (id: string, text = false) => {
      const d = (await call("GET", `/public/estimates/${await tokenOf(id)}${text ? "?v=t" : ""}`, null)).body.design;
      return d.rows.flatMap((r: any) => r.columns.flatMap((c: any) => c.blocks)).find((b: any) => b.type === "est_header").p.title as string;
    };
    // A regular estimate and one an offer made, neither with a layout of its own.
    const mk = async () => (await call("POST", "/estimates", "office", { customerId: ID.amy, propertyId: ID.amyProp, title: "Looks", lines: [{ description: "Fertilizer", quantity: 1, unitPriceCents: 6000 }] })).body.id as string;
    const regular = await mk(), offered = await mk();
    const [offer] = await db.select().from(prepayOffers).where(eq(prepayOffers.name, "Looks offer"));
    await db.update(estimates).set({ prepayOfferId: offer.id, layoutId: null, textLayoutId: null }).where(eq(estimates.id, offered));
    for (const id of [regular, offered]) expect((await call("POST", `/estimates/${id}/send`, "office", { via: ["email"] })).status).toBe(200);
    expect(await titleOf(regular)).toContain("EST LOOK");
    expect(await titleOf(regular, true)).toContain("EST LOOK");
    expect(await titleOf(offered)).toContain("OFFER LOOK");
    // From a text with no text default for offers: the offer's email layout, not the estimates' text one.
    expect(await titleOf(offered, true)).toContain("OFFER LOOK");
    await tick(offerText, "offerText");
    expect(await titleOf(offered, true)).toContain("OFFER PHONE LOOK");
    expect(await titleOf(regular, true)).toContain("EST LOOK");
    // An offer estimate's own layout still comes first; with no offer defaults it uses the estimates' ones, as before.
    await db.update(estimates).set({ layoutId: est }).where(eq(estimates.id, offered));
    expect(await titleOf(offered)).toContain("EST LOOK");
    await db.update(estimates).set({ layoutId: null }).where(eq(estimates.id, offered));
    await tick(offerEmail, "offerEmail", false); await tick(offerText, "offerText", false);
    expect(await titleOf(offered)).toContain("EST LOOK");
    expect(await titleOf(offered, true)).toContain("EST LOOK");
    expect((await call("PUT", `/estimate-layouts/${est}/default`, "office", { for: "nonsense", on: true })).status).toBe(400);
    for (const id of [est, offerEmail, offerText]) await call("DELETE", `/estimate-layouts/${id}`, "office");
  });
  it("the lines, the totals and the header's total have colors of their own, on the page and the PDF; a phone's own are the page's only", async () => {
    const d = design({ blocks: [
      newEstimateBlock("est_header", { amountColor: "#118833" }),
      newEstimateBlock("est_program", { color: "#223366", priceColor: "#aa3300" }),
      newEstimateBlock("est_totals", { color: "#445566", totalColor: "#7a1fa2" }),
    ] });
    // On a phone the total is another color: the Mobile view's.
    d.rows[1].columns[0].blocks[2].m = { totalColor: "#00aaff" };
    const saved = await call("POST", "/estimate-layouts", "office", { name: "Colors", design: d });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    const e = await call("POST", "/estimates", "office", { customerId: ID.amy, propertyId: ID.amyProp, title: "Colors", lines: [{ description: "Fertilizer", quantity: 1, unitPriceCents: 6000 }], layoutId: saved.body.id });
    expect((await call("POST", `/estimates/${e.body.id}/send`, "office", { via: ["email"] })).status).toBe(200);
    const token = await tokenOf(e.body.id);
    const blocks = (await call("GET", `/public/estimates/${token}`, null)).body.design.rows[1].columns[0].blocks;
    expect(blocks.find((b: any) => b.type === "est_program").p).toMatchObject({ color: "#223366", priceColor: "#aa3300" });
    const totals = blocks.find((b: any) => b.type === "est_totals");
    expect(totals.p).toMatchObject({ color: "#445566", totalColor: "#7a1fa2" });
    expect(totals.m).toEqual({ totalColor: "#00aaff" });
    expect(blocks.find((b: any) => b.type === "est_header").p.amountColor).toBe("#118833");
    const pdf = (await call("GET", `/public/estimates/${token}/pdf`, null)).raw;
    for (const c of ["#118833", "#223366", "#aa3300", "#445566", "#7a1fa2"]) expect(pdfHasColor(pdf, c), c).toBe(true);
    expect(pdfHasColor(pdf, "#00aaff")).toBe(false);
    await call("DELETE", `/estimate-layouts/${saved.body.id}`, "office");
  });

  it("a layout's phone-only settings (its Mobile view) are kept, cleaned, filled in for the page, and left off the PDF", async () => {
    const d = design({ para: "<p>Computer words</p>", blocks: [newEstimateBlock("est_header", { title: "COMPUTER TITLE" }), newEstimateBlock("est_program"), newEstimateBlock("est_accept")] });
    d.rows[0].columns[0].blocks[0].m = { html: "<p>Phone words for {{CUSTOMER_FIRST_NAME}}</p><script>alert(1)</script>" };
    d.rows[1].columns[0].blocks[0].m = { title: "PHONE TITLE {{CUSTOMER_FIRST_NAME}}", titleSize: 18, hideOn: "mobile" };
    d.rows[1].columns[0].m = { padLeft: 4 };
    const saved = await call("POST", "/estimate-layouts", "office", { name: "Phone look", design: d });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    const sd = saved.body.design;
    // Saved: the phone words cleaned like the computer's; a screen setting isn't a phone setting.
    expect(sd.rows[0].columns[0].blocks[0].m.html).toContain("Phone words");
    expect(sd.rows[0].columns[0].blocks[0].m.html).not.toContain("script");
    expect(sd.rows[1].columns[0].blocks[0].m).toEqual({ title: "PHONE TITLE {{CUSTOMER_FIRST_NAME}}", titleSize: 18 });
    expect(sd.rows[1].columns[0].m).toEqual({ padLeft: 4 });
    // The customer's page: the phone settings come with it, filled in; the builder's block has its phone HTML.
    const e = await call("POST", "/estimates", "office", { customerId: ID.amy, propertyId: ID.amyProp, title: "Phones", lines: [{ description: "Fertilizer", quantity: 1, unitPriceCents: 6000 }], layoutId: saved.body.id });
    expect(e.status, JSON.stringify(e.body)).toBe(200);
    expect((await call("POST", `/estimates/${e.body.id}/send`, "office", { via: ["email"] })).status).toBe(200);
    const token = await tokenOf(e.body.id);
    const shown = (await call("GET", `/public/estimates/${token}`, null)).body.design;
    const para = shown.rows[0].columns[0].blocks[0];
    expect(para.html).toContain("Computer words");
    expect(para.htmlPhone).toContain("Phone words for Amy");
    expect(para.htmlPhone).not.toContain("script");
    const header = shown.rows[1].columns[0].blocks.find((b: any) => b.type === "est_header");
    expect(header.p.title).toContain("COMPUTER TITLE");
    expect(header.m).toMatchObject({ title: "PHONE TITLE Amy", titleSize: 18 });
    expect(shown.rows[1].columns[0].m).toEqual({ padLeft: 4 });
    // The PDF follows the computer's.
    const words = pdfText((await call("GET", `/public/estimates/${token}/pdf`, null)).raw);
    expect(words).toContain("COMPUTER TITLE");
    expect(words).not.toContain("PHONE TITLE");
    // A layout without phone settings sends no phone HTML.
    const plain = await call("POST", "/estimate-layouts", "office", { name: "No phone", design: design() });
    expect(JSON.stringify(plain.body.design)).not.toContain('"m":');
    for (const id of [saved.body.id, plain.body.id]) await call("DELETE", `/estimate-layouts/${id}`, "office");
  });

  it("a layout's PDF-only settings (its PDF view) are kept, cleaned and drawn on the PDF, and never reach the page", async () => {
    const d = design({ para: "<p>Page words</p>", blocks: [newEstimateBlock("est_header", { title: "PAGE TITLE" }), newEstimateBlock("est_program"), newEstimateBlock("est_accept")] });
    d.rows[0].columns[0].blocks[0].pdf = { html: "<p>Paper words for {{CUSTOMER_FIRST_NAME}}</p><script>alert(1)</script>" };
    d.rows[1].columns[0].blocks[0].pdf = { title: "PAPER TITLE {{CUSTOMER_FIRST_NAME}}", docTitle: "QUOTE", fullMobile: true };
    // A paragraph left off the PDF only.
    d.rows[1].columns[0].blocks.push({ ...newBlock("paragraph"), p: { ...newBlock("paragraph").p, html: "<p>Online only line</p>" }, pdf: { hideOn: "pdf" } });
    const saved = await call("POST", "/estimate-layouts", "office", { name: "Paper look", design: d });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    const sd = saved.body.design;
    // Saved: the PDF words cleaned like the computer's; a phone-only setting isn't the PDF's.
    expect(sd.rows[0].columns[0].blocks[0].pdf.html).toContain("Paper words");
    expect(sd.rows[0].columns[0].blocks[0].pdf.html).not.toContain("script");
    expect(sd.rows[1].columns[0].blocks[0].pdf).toEqual({ title: "PAPER TITLE {{CUSTOMER_FIRST_NAME}}", docTitle: "QUOTE" });
    // The builder's PDF view draws them.
    const prev = await call("POST", "/estimate-layouts/preview-pdf", "office", { design: sd, offer: false });
    expect(prev.status).toBe(200);
    const pw = pdfText(prev.raw);
    expect(pw).toContain("QUOTE");
    expect(pw).toContain("Paper words");
    expect(pw).not.toContain("Online only line");
    // A real estimate: the PDF has the PDF's, the customer's page only the computer's.
    const e = await call("POST", "/estimates", "office", { customerId: ID.amy, propertyId: ID.amyProp, title: "Paper", lines: [{ description: "Fertilizer", quantity: 1, unitPriceCents: 6000 }], layoutId: saved.body.id });
    expect(e.status, JSON.stringify(e.body)).toBe(200);
    expect((await call("POST", `/estimates/${e.body.id}/send`, "office", { via: ["email"] })).status).toBe(200);
    const token = await tokenOf(e.body.id);
    const words = pdfText((await call("GET", `/public/estimates/${token}/pdf`, null)).raw);
    expect(words).toContain("PAPER TITLE Amy");
    expect(words).toContain("Paper words for Amy");
    expect(words).not.toContain("PAGE TITLE");
    expect(words).not.toContain("Page words");
    expect(words).not.toContain("Online only line");
    const shown = (await call("GET", `/public/estimates/${token}`, null)).body.design;
    expect(JSON.stringify(shown)).not.toContain("PAPER TITLE");
    expect(JSON.stringify(shown)).not.toContain('"pdf":');
    expect(shown.rows[0].columns[0].blocks[0].html).toContain("Page words");
    expect(JSON.stringify(shown)).toContain("Online only line");
    await call("DELETE", `/estimate-layouts/${saved.body.id}`, "office");
  });
});
