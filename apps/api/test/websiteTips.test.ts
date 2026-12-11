/**
 * Lawn tips for the public website: the office's list starts from the three tips the site came with, the office
 * adds, changes, hides and deletes tips, what it writes is cleaned before it is kept, and the site's build is
 * handed the ones that show (or told to use its own, until the office has opened Lawn Tips). A tip is built in the
 * builder the email templates use: its design is kept, the page the site shows is drawn from it, and its pictures
 * are the company's own uploads, with their sizes.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { TIPS_MAX, emptyTipDesign, newBlock, newRow, seasonOfDay, type Block, type BlockType, type EmailDesign, type TipSeason } from "@crewdesk/shared";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { emailImages, employees, websiteTips } from "../src/db/schema";
import { imageSize } from "../src/lib/images";
import { setPushTransport } from "../src/lib/notify";
import { builtInTips, cleanTipHtml } from "../src/lib/websiteTips";
import { previewFacts } from "../src/routes/website";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@tips.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};
let companyId = "";
let season: TipSeason = "spring";

async function call(method: string, url: string, who: string | null, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: who ? { authorization: `Bearer ${T[who]}` } : {} });
  let body: any = null;
  try { body = res.json(); } catch { body = res.rawPayload; }
  return { status: res.statusCode, body };
}
const ok = async (method: string, url: string, who: string | null, payload?: unknown) => { const r = await call(method, url, who, payload); expect(r.status, `${method} ${url}: ${JSON.stringify(r.body).slice(0, 400)}`).toBe(200); return r.body; };
/** Why a request was refused: the field's own message, or the error. */
const why = (r: { body: any }) => r.body?.issues?.map((i: { message: string }) => i.message).join("; ") || r.body?.error || "";
const SUMMARY = "How much water a lawn needs in the heat of July, and the best time of day to give it.";
const tip = (extra: Record<string, unknown> = {}) => ({ title: "Watering in the Heat", summary: SUMMARY, body: "<p>About an inch a week.</p>", seasons: ["summer"], published: true, ...extra });
const site = async () => (await ok("GET", `/public/website/tips?company=${companyId}`, null)).tips;

beforeAll(async () => {
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  app = await buildApp({ logger: false });
  for (const [who, name] of [["owner", "Tips Co"], ["other", "Other Co"]] as const) {
    T[who] = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: name, firstName: "Lee", lastName: who === "owner" ? "Owner" : "Other", email: email(who), password: "password123" } })).json().token;
    await call("PUT", "/auth/policy", who, { twoFactorRequiredFor: "none" });
  }
  await ok("PUT", "/company", "owner", { name: "Tips Co", addressLine1: "1 Main", city: "Norman", state: "OK", zip: "73069", phone: "(405) 555-0916", email: "office@tips.test", timezone: "America/Chicago" });
  for (const [key, first, role] of [["office", "Oli", "manager"], ["tech", "Tad", "employee"]] as const) {
    ID[key] = (await ok("POST", "/employees", "owner", { firstName: first, lastName: "Field", email: email(key), password: "password123", role })).id;
    T[key] = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email(key), password: "password123" } })).json().token;
  }
  [{ companyId }] = await db.select({ companyId: employees.companyId }).from(employees).where(eq(employees.id, ID.office));
  season = seasonOfDay((await ok("GET", "/todos?limit=1", "owner")).today);
});

afterAll(async () => {
  await app.close();
  await pool.end();
});

describe("lawn tips for the website", () => {
  it("what the office writes is cleaned: formatting and links stay, anything that could run goes", () => {
    const dirty = '<h1>Big</h1><h2 style="text-align:center;color:red">Sections</h2><p onclick="steal()">Water <b>deeply</b> and <i>early</i>.</p><script>alert(1)</script><img src="x.png" onerror="steal()">'
      + '<ul><li>One</li></ul><a href="javascript:steal()">bad</a> <a href="/weed-control/">ours</a> <a href="https://example.com/x" target="_blank">theirs</a> <a href="//evil.example/x">odd</a><iframe src="https://example.com"></iframe><p>{{TOWNS}}</p>';
    const clean = cleanTipHtml(dirty);
    expect(clean).toBe('<h3>Big</h3><h3 style="text-align:center">Sections</h3><p>Water <strong>deeply</strong> and <em>early</em>.</p><ul><li>One</li></ul>bad <a href="/weed-control/">ours</a> <a href="https://example.com/x">theirs</a> odd<p>{{TOWNS}}</p>');
    expect(cleanTipHtml("<p>Plain &amp; simple</p>")).toBe("<p>Plain &amp; simple</p>");
  });

  it("the site is told to use its own tips until the office opens Lawn Tips; then the list starts from those three", async () => {
    // Nothing to read while requests from the website are switched off.
    expect((await call("GET", `/public/website/tips?company=${companyId}`, null)).status).toBe(404);
    await ok("PUT", "/website/settings", "owner", { enabled: true });
    expect(await site()).toBeNull();
    expect((await call("GET", "/website/tips", "tech")).status).toBe(403);
    expect((await call("GET", "/website/tips", null)).status).toBe(401);

    const own = builtInTips();
    expect(own.map((t) => t.slug)).toEqual(["six-step-lawn-program", "when-to-apply-pre-emergent-oklahoma", "grub-damage-or-drought"]);
    const first = await ok("GET", "/website/tips", "office");
    expect(first.season).toBe(season);
    expect(first.tips.map((t: any) => t.slug).sort()).toEqual(own.map((t) => t.slug).sort());
    for (const t of first.tips) {
      const was = own.find((o) => o.slug === t.slug)!;
      expect(t).toMatchObject({ title: was.title, summary: was.summary, body: was.body, published: true, service: was.service, seasons: was.seasons, confirmNote: was.confirm ?? null, updatedBy: null, inSeason: was.seasons!.includes(season) });
    }
    // This season's tips come first.
    const flags = first.tips.map((t: any) => t.inSeason);
    expect(flags).toEqual([...flags].sort((a: boolean, b: boolean) => Number(b) - Number(a)));
    // Opening the list again starts nothing twice.
    expect((await ok("GET", "/website/tips", "office")).tips).toHaveLength(3);
    // The site now reads the office's list: the same three, with the notes asking for a check still on them.
    const shown = await site();
    expect(shown.map((t: any) => t.slug).sort()).toEqual(own.map((t) => t.slug).sort());
    expect(shown.filter((t: any) => t.confirm).map((t: any) => t.slug).sort()).toEqual(own.filter((t) => t.confirm).map((t) => t.slug).sort());
    expect(Object.keys(shown[0]).sort()).toEqual(expect.arrayContaining(["body", "seasons", "service", "slug", "summary", "title"]));
    // Another company's list is its own.
    expect((await ok("GET", "/website/tips", "other")).tips.every((t: any) => !first.tips.some((x: any) => x.id === t.id))).toBe(true);
  });

  it("adding a tip: an address from its title, seasons in order, and what's written cleaned", async () => {
    expect((await call("POST", "/website/tips", "tech", tip())).status).toBe(403);
    expect(why(await call("POST", "/website/tips", "office", tip({ summary: "Too short." })))).toMatch(/at least 50 characters/);
    expect((await call("POST", "/website/tips", "office", tip({ title: " " }))).status).toBe(400);
    expect(why(await call("POST", "/website/tips", "office", tip({ body: "<p> </p><script>x</script>" })))).toMatch(/Write the tip/);
    expect((await call("POST", "/website/tips", "office", tip({ seasons: ["monsoon"] }))).status).toBe(400);
    expect((await call("POST", "/website/tips", "office", tip({ service: "tree-trimming" }))).status).toBe(400);
    expect((await call("POST", "/website/tips", "office", tip({ slug: "Not An Address!" }))).status).toBe(400);

    const made = await ok("POST", "/website/tips", "office", tip({ seasons: ["winter", "summer"], service: "lawn-care-program", body: '<h2>When</h2><p onclick="x()">Early. See <a href="/eco-lawn-service/">our program</a> in {{TOWNS}}.</p><script>alert(1)</script>' }));
    const mine = made.tips.find((t: any) => t.id === made.id);
    expect(mine).toMatchObject({
      slug: "watering-in-the-heat", title: "Watering in the Heat", summary: SUMMARY, seasons: ["summer", "winter"], service: "lawn-care-program", published: true, confirmNote: null, updatedBy: "Oli Field",
      body: '<h3>When</h3><p>Early. See <a href="/eco-lawn-service/">our program</a> in {{TOWNS}}.</p>',
    });
    ID.water = made.id;
    // A second tip with the same title gets an address of its own; one that's hidden isn't handed to the site.
    const twin = await ok("POST", "/website/tips", "office", tip({ published: false, seasons: [] }));
    expect(twin.tips.find((t: any) => t.id === twin.id)).toMatchObject({ slug: "watering-in-the-heat-2", published: false, seasons: [], service: null, inSeason: false });
    ID.twin = twin.id;
    const shown = await site();
    expect(shown.map((t: any) => t.slug)).toContain("watering-in-the-heat");
    expect(shown.map((t: any) => t.slug)).not.toContain("watering-in-the-heat-2");
    // Crewdesk's own preview of the site is handed the same list.
    const facts = await previewFacts();
    if (facts && (facts.info as any)?.company?.id === companyId) expect(facts.tips).toEqual(shown);
  });

  it("saving a tip: the note asking for a check goes, the address changes only when asked, and never onto another tip's", async () => {
    const list = (await ok("GET", "/website/tips", "office")).tips;
    const six = list.find((t: any) => t.slug === "six-step-lawn-program");
    expect(six.confirmNote).toBeTruthy();
    const body = { title: "What Each Round Does", summary: six.summary, body: six.body, seasons: ["spring"], service: six.service, published: true };
    const saved = await ok("PUT", `/website/tips/${six.id}`, "office", body);
    expect(saved.tips.find((t: any) => t.id === six.id)).toMatchObject({ slug: "six-step-lawn-program", title: "What Each Round Does", seasons: ["spring"], confirmNote: null, updatedBy: "Oli Field" });
    expect((await site()).find((t: any) => t.slug === "six-step-lawn-program").confirm).toBeUndefined();

    expect(why(await call("PUT", `/website/tips/${six.id}`, "office", { ...body, slug: "watering-in-the-heat" }))).toMatch(/already has that address/);
    const moved = await ok("PUT", `/website/tips/${six.id}`, "office", { ...body, slug: "what-each-round-does" });
    expect(moved.tips.find((t: any) => t.id === six.id).slug).toBe("what-each-round-does");
    // Hiding it takes it off the site and keeps it on the list.
    await ok("PUT", `/website/tips/${six.id}`, "office", { ...body, published: false });
    expect((await site()).some((t: any) => t.slug === "what-each-round-does")).toBe(false);
    expect((await ok("GET", "/website/tips", "office")).tips.find((t: any) => t.id === six.id)).toMatchObject({ published: false, slug: "what-each-round-does" });
    // Nobody reaches another company's tip, or one that isn't there.
    expect((await call("PUT", `/website/tips/${six.id}`, "other", body)).status).toBe(404);
    expect((await call("DELETE", `/website/tips/${six.id}`, "other")).status).toBe(404);
    expect((await call("PUT", "/website/tips/not-an-id", "office", body)).status).toBe(404);
    expect((await call("DELETE", `/website/tips/${six.id}`, "tech")).status).toBe(403);
  });

  it("the office drags the tips into order: the list and the website follow it, and a new tip starts at the top", async () => {
    const before = (await ok("GET", "/website/tips", "office")).tips;
    expect(before.length).toBeGreaterThanOrEqual(4);
    // The tip added last is at the top; the three the site came with follow in the order the site showed them.
    expect(before.slice(0, 2).map((t: any) => t.id).sort()).toEqual([ID.water, ID.twin].sort());
    expect(before[0].id).toBe(ID.twin);

    // Turned right round: the list comes back that way, and the site lists the ones that show in the same order.
    const turned = [...before].reverse().map((t: any) => t.id);
    expect((await call("PUT", "/website/tips/order", "tech", { ids: turned })).status).toBe(403);
    const after = await ok("PUT", "/website/tips/order", "office", { ids: turned });
    expect(after.tips.map((t: any) => t.id)).toEqual(turned);
    expect((await ok("GET", "/website/tips", "office")).tips.map((t: any) => t.id)).toEqual(turned);
    const shows = after.tips.filter((t: any) => t.published).map((t: any) => t.slug);
    expect((await site()).map((t: any) => t.slug)).toEqual(shows);
    expect(shows).not.toContain("watering-in-the-heat-2");
    // The order is the office's whatever the season: a tip for this season can sit under one that isn't.
    const flags = after.tips.map((t: any) => t.inSeason);
    expect(after.tips.some((t: any) => t.inSeason)).toBe(true);
    expect(flags).not.toEqual([...flags].sort((a: boolean, b: boolean) => Number(b) - Number(a)));
    // Crewdesk's own preview of the site is handed the same order.
    const facts = await previewFacts();
    if (facts && (facts.info as any)?.company?.id === companyId) expect((facts.tips as any[]).map((t) => t.slug)).toEqual(shows);

    // One tip moved to the top by itself: the rest keep the order they were in.
    const last = turned[turned.length - 1];
    const one = await ok("PUT", "/website/tips/order", "office", { ids: [last] });
    expect(one.tips.map((t: any) => t.id)).toEqual([last, ...turned.slice(0, -1)]);
    // Saving a tip doesn't move it.
    const kept = one.tips[2];
    await ok("PUT", `/website/tips/${kept.id}`, "office", { title: kept.title, summary: kept.summary, body: kept.body, seasons: kept.seasons, published: kept.published });
    expect((await ok("GET", "/website/tips", "office")).tips.map((t: any) => t.id)).toEqual([last, ...turned.slice(0, -1)]);

    // Only this company's tips, and at least one of them.
    const theirs = (await ok("GET", "/website/tips", "other")).tips[0].id;
    expect((await call("PUT", "/website/tips/order", "office", { ids: [theirs] })).status).toBe(404);
    expect((await call("PUT", "/website/tips/order", "office", { ids: ["00000000-0000-4000-8000-000000000000"] })).status).toBe(404);
    expect((await call("PUT", "/website/tips/order", "office", { ids: [] })).status).toBe(400);
    expect((await call("PUT", "/website/tips/order", "office", { ids: ["not-an-id"] })).status).toBe(400);
    expect((await ok("GET", "/website/tips", "office")).tips.map((t: any) => t.id)).toEqual([last, ...turned.slice(0, -1)]);

    // A new tip starts at the top; deleting it leaves the rest as they were.
    const fresh = await ok("POST", "/website/tips", "office", tip({ title: "Mulching Leaves", slug: null }));
    expect(fresh.tips[0].id).toBe(fresh.id);
    await ok("DELETE", `/website/tips/${fresh.id}`, "office");
    expect((await ok("GET", "/website/tips", "office")).tips.map((t: any) => t.id)).toEqual([last, ...turned.slice(0, -1)]);
  });

  it("reads how big a picture is from the file, turning a phone photo the way it's shown", () => {
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
    expect(imageSize(png)).toEqual({ width: 1, height: 1 });
    expect(imageSize(Buffer.from("GIF89a\x40\x01\xf0\x00rest", "latin1"))).toEqual({ width: 320, height: 240 });
    // A JPEG: its frame header says 4000 wide by 3000 high; with the camera's "turned a quarter" mark it's shown 3000 by 4000.
    const frame = Buffer.from([0xff, 0xc0, 0x00, 0x11, 0x08, 0x0b, 0xb8, 0x0f, 0xa0, 0x03, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, 0xff, 0xd9]);
    const exif = (turn: number) => Buffer.concat([Buffer.from([0xff, 0xe1, 0x00, 0x22]), Buffer.from("Exif\0\0MM\0*", "latin1"), Buffer.from([0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, turn, 0, 0, 0, 0, 0, 0])]);
    const soi = Buffer.from([0xff, 0xd8]);
    expect(imageSize(Buffer.concat([soi, frame]))).toEqual({ width: 4000, height: 3000 });
    expect(imageSize(Buffer.concat([soi, exif(1), frame]))).toEqual({ width: 4000, height: 3000 });
    expect(imageSize(Buffer.concat([soi, exif(6), frame]))).toEqual({ width: 3000, height: 4000 });
    expect(imageSize(Buffer.from("<svg onload=alert(1)>"))).toBeNull();
    expect(imageSize(soi)).toBeNull();
  });

  it("a tip built in the builder: its design is kept, the site's page is drawn from it, and its pictures are the company's own", async () => {
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
    const upload = async (who: string) => {
      const boundary = "----cdtips";
      const payload = Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="lawn.png"\r\nContent-Type: image/png\r\n\r\n`), png, Buffer.from(`\r\n--${boundary}--\r\n`)]);
      const res = await app.inject({ method: "POST", url: "/templates/images", payload, headers: { authorization: `Bearer ${T[who]}`, "content-type": `multipart/form-data; boundary=${boundary}` } });
      expect(res.statusCode).toBe(200);
      return res.json() as { id: string; url: string };
    };
    const pic = await upload("office");
    // The upload keeps the picture's size.
    expect((await db.select().from(emailImages).where(eq(emailImages.id, pic.id)))[0]).toMatchObject({ width: 1, height: 1, contentType: "image/png" });

    const block = (type: BlockType, p: Record<string, string | number | boolean>): Block => ({ ...newBlock(type), p: { ...newBlock(type).p, ...p } });
    const design = (left: Block[], right: Block[] = []): EmailDesign => {
      const row = newRow(right.length ? [6, 6] : [12], left);
      if (right.length) row.columns[1].blocks = right;
      return { ...emptyTipDesign(), rows: [row] };
    };
    const built = design([
      block("title", { level: "h1", html: "How High <em>to Mow</em>" }),
      block("paragraph", { html: '<p onclick="x()">Mow Bermuda at one to two inches in {{TOWNS}}. See <a href="/weed-control/">weed control</a>.</p><script>alert(1)</script>' }),
      block("image", { src: pic.url, alt: "A mower on a lawn", autoWidth: false, width: 60 }),
      block("html", { html: "<b>Raw HTML has no place on the site</b>" }),
    ], [
      block("image", { src: "https://elsewhere.example/someone-elses.jpg", alt: "Not ours" }),
      block("button", { text: "Get an estimate", href: "/free-estimate/" }),
      block("button", { text: "Goes nowhere", href: "" }),
      block("list", { html: "<ul><li>Sharpen the blade</li></ul>" }),
    ]);
    const made = await ok("POST", "/website/tips", "office", { title: "How High to Mow", summary: SUMMARY, design: built, seasons: ["summer"], published: true });
    const mine = made.tips.find((t: any) => t.id === made.id);
    ID.mow = made.id;
    // The design comes back cleaned: nothing that runs, and no raw HTML block.
    const blocks = mine.design.rows.flatMap((r: any) => r.columns.flatMap((c: any) => c.blocks));
    expect(blocks.map((b: any) => b.type)).toEqual(["title", "paragraph", "image", "image", "button", "button", "list"]);
    expect(JSON.stringify(mine.design)).not.toMatch(/script|onclick|Raw HTML/);
    // The page: rows and columns, the builder's H1 as the page's h2, the company's own picture with its size, links to the site's own pages.
    expect(mine.body).toMatch(/^<div class="cdp"><div class="cdp-row cdp-stack"/);
    expect(mine.body.match(/class="cdp-col"/g)).toHaveLength(2);
    expect(mine.body).toMatch(/<h2 style="[^"]*">How High <em>to Mow<\/em><\/h2>/);
    expect(mine.body).not.toMatch(/font-family:inherit|<h1/);
    expect(mine.body).toContain(`<img src="${pic.url}" alt="A mower on a lawn" width="1" height="1" loading="lazy" decoding="async"`);
    expect(mine.body).toContain("width:60%");
    expect(mine.body).toContain('href="/weed-control/"');
    expect(mine.body).toMatch(/<a href="\/free-estimate\/" style="[^"]*">Get an estimate<\/a>/);
    expect(mine.body).toContain("<li>Sharpen the blade</li>");
    // Left off the page: someone else's picture, the button with no link, anything that runs.
    expect(mine.body).not.toMatch(/elsewhere\.example|Goes nowhere|script|onclick|Raw HTML/);
    // The site's build is handed that page, and Crewdesk's own preview the picture's file with it.
    expect((await site()).find((t: any) => t.slug === "how-high-to-mow").body).toBe(mine.body);
    const facts = await previewFacts();
    if (facts && (facts.info as any)?.company?.id === companyId) {
      expect(facts.pictures).toHaveLength(1);
      expect(facts.pictures![0]).toMatchObject({ id: pic.id, type: "image/png" });
      expect(facts.pictures![0].data.equals(png)).toBe(true);
    }

    // Saving again from the builder keeps working, and a design with nothing to show is refused.
    const again = await ok("PUT", `/website/tips/${made.id}`, "office", { title: "How High to Mow", summary: SUMMARY, design: design([block("paragraph", { html: "<p>Never take off more than a third of the blade.</p>" })]), seasons: [], published: true });
    expect(again.tips.find((t: any) => t.id === made.id).body).toContain("<p style=\"margin:0\">Never take off more than a third of the blade.</p>");
    expect(why(await call("PUT", `/website/tips/${made.id}`, "office", { title: "How High to Mow", summary: SUMMARY, design: design([block("spacer", {}), block("html", { html: "<p>Only raw HTML</p>" })]), seasons: [], published: true }))).toMatch(/Write the tip/);
    expect(why(await call("PUT", `/website/tips/${made.id}`, "office", { title: "How High to Mow", summary: SUMMARY, seasons: [], published: true }))).toMatch(/Write the tip/);
    // Another company can't put this company's picture on its site.
    const theirs = await ok("POST", "/website/tips", "other", { title: "Borrowed Picture", summary: SUMMARY, design: design([block("paragraph", { html: "<p>Words.</p>" }), block("image", { src: pic.url, alt: "Theirs" })]), seasons: [], published: true });
    expect(theirs.tips.find((t: any) => t.id === theirs.id).body).not.toContain("<img");
  });

  it("what's set on the builder's Mobile view goes on the site's page as a copy only phones show", async () => {
    const block = (type: BlockType, p: Record<string, string | number | boolean>, m?: Record<string, string | number | boolean>): Block => ({ ...newBlock(type), p: { ...newBlock(type).p, ...p }, ...(m ? { m } : {}) });
    const words = "<p>" + "Water early in the morning so the grass dries before evening. ".repeat(8) + "</p>";
    const design: EmailDesign = { ...emptyTipDesign(), rows: [
      newRow([12], [block("paragraph", { html: words })]),
      newRow([12], [block("title", { level: "h1", html: "Big on a computer", size: 32 }, { size: 20, html: "Small on a phone<script>x()</script>" })]),
    ] };
    const made = await ok("POST", "/website/tips", "office", { title: "Phone Settings Tip", summary: SUMMARY, design, seasons: [], published: true });
    const mine = made.tips.find((t: any) => t.id === made.id);
    expect(mine.design.rows[1].columns[0].blocks[0].m).toEqual({ size: 20, html: "Small on a phone" });
    // Only the row with phone settings is there twice: hidden on phones, and shown only on phones.
    expect(mine.body.match(/Water early/g)).toHaveLength(8);
    expect(mine.body).toMatch(/class="cdp-row cdp-stack cd-hide-m"[^>]*>.*Big on a computer/);
    expect(mine.body).toMatch(/<div class="cd-only-m"><div class="cdp-row cdp-stack"[^>]*>.*font-size:20px.*Small on a phone/);
    expect(mine.body).not.toMatch(/script/);
    await ok("DELETE", `/website/tips/${made.id}`, "office");
  });

  it("a tip written before the builder opens in it as blocks, and is kept as it was until it's saved", async () => {
    const [old] = await db.insert(websiteTips).values({ companyId, slug: "from-before", title: "From Before", summary: SUMMARY, body: "<h3>When</h3><p>Early. See <a href=\"/eco-lawn-service/\">our program</a>.</p><ul><li>One</li><li>Two</li></ul>" }).returning();
    const listed = (await ok("GET", "/website/tips", "office")).tips.find((t: any) => t.id === old.id);
    const blocks = listed.design.rows.flatMap((r: any) => r.columns.flatMap((c: any) => c.blocks));
    expect(blocks.map((b: any) => b.type)).toEqual(["title", "paragraph", "list"]);
    expect(blocks[0].p).toMatchObject({ html: "When", level: "h2", size: 22, padLeft: 0 });
    expect(blocks[1].p).toMatchObject({ size: 16, color: "#666666", linkColor: "#4e7e0c" });
    expect(listed.body).toBe(old.body);
    // Saved from the builder, the page is drawn from the blocks: the same words, the heading still an h3.
    const saved = await ok("PUT", `/website/tips/${old.id}`, "office", { title: "From Before", summary: SUMMARY, design: listed.design, seasons: [], published: true });
    const body = saved.tips.find((t: any) => t.id === old.id).body;
    expect(body).toMatch(/<h3 style="[^"]*">When<\/h3>/);
    expect(body).toContain('our program</a>.</p>');
    expect(body).toContain("<li>One</li><li>Two</li>");
    await ok("DELETE", `/website/tips/${old.id}`, "office");
  });

  it("deleting every tip leaves the site with none, not its own three again; and the list has a limit", async () => {
    for (const t of (await ok("GET", "/website/tips", "office")).tips) await ok("DELETE", `/website/tips/${t.id}`, "office");
    expect((await ok("GET", "/website/tips", "office")).tips).toEqual([]);
    expect(await site()).toEqual([]);
    await db.insert(websiteTips).values(Array.from({ length: TIPS_MAX }, (_, i) => ({ companyId, slug: `tip-${i}`, title: `Tip ${i}`, summary: SUMMARY, body: "<p>x</p>" })));
    expect(why(await call("POST", "/website/tips", "office", tip()))).toMatch(new RegExp(`Up to ${TIPS_MAX} tips`));
  });
});
