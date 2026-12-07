/**
 * Emails to a list, beyond sending them: who they go to (the customers picked, the residents at the properties
 * they pay for, or both), written to go later, by the bulk email service, with opens and clicks counted by the
 * email itself, deliveries and bounces as the mail service reports them (made-up reports in Postmark's published
 * shape), a bounced address skipped next time, and the people who clicked tagged.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app";
import { pool } from "../src/db";
import { bulkEmailSetup, setEmailTransport, trackCampaignHtml, type EmailMessage } from "../src/lib/channels";
import { drainCustomerMessages, releaseScheduledMessages, setMessageGap, setMessageQueueScope } from "../src/lib/customerMessages";
import { flushNotifications, setPushTransport } from "../src/lib/notify";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@campaign.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};
const sent: EmailMessage[] = [];
/** Every email of this file's, kept when `sent` is emptied between steps. */
const kept: EmailMessage[] = [];
const API = "http://localhost:4000";

async function call(method: string, url: string, who: string | null, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: who ? { authorization: `Bearer ${T[who]}` } : {} });
  let body: any = null;
  try { body = res.json(); } catch { body = null; }
  return { status: res.statusCode, body, headers: res.headers };
}
const send = async (payload: Record<string, unknown>) => { const r = await call("POST", "/customer-messages", "office", payload); expect(r.status, JSON.stringify(r.body)).toBe(200); return r.body; };
const detail = async (id: string) => (await call("GET", `/customer-messages/${id}`, "office")).body;
const row = async (id: string, name: string) => (await detail(id)).recipients.find((r: any) => r.name === name);
const copyTo = (k: string) => sent.filter((m) => m.to === email(k)).at(-1)!;
/** The mail service calling with a report. */
const report = (payload: Record<string, unknown>) => call("POST", ID.hook, null, payload);
const noted = (m: EmailMessage) => m.headers!["X-PM-Metadata-cd-recipient"];

beforeAll(async () => {
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  setEmailTransport({ send: async (m) => { sent.push(m); kept.push(m); } });
  setMessageGap(0);
  app = await buildApp({ logger: false });
  T.owner = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Campaign Co", firstName: "Lee", lastName: "Owner", email: email("owner"), password: "password123" } })).json().token;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  setMessageQueueScope((await pool.query("select company_id from employees where email = $1", [email("owner")])).rows.map((r) => r.company_id));
  await call("PUT", "/company", "owner", { name: "Campaign Co", phone: "(405) 555-0600", email: "office@campaign.test", addressLine1: "1 Main St", city: "Norman", state: "OK", zip: "73069", timezone: "America/Chicago" });
  await call("POST", "/employees", "owner", { firstName: "Olive", lastName: "Office", email: email("office"), password: "password123", role: "manager" });
  T.office = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email("office"), password: "password123" } })).json().token;
  const mk = async (key: string, body: Record<string, unknown>) => { const r = await call("POST", "/customers", "office", { email: email(key), delivery: ["email"], ...body }); expect(r.status, JSON.stringify(r.body)).toBe(200); ID[key] = r.body.id; return r.body; };
  await mk("ann", { firstName: "Ann", lastName: "Apple" });
  await mk("bob", { firstName: "Bob", lastName: "Berry" });
  await mk("cy", { firstName: "Cy", lastName: "Cedar" });
  await mk("dee", { firstName: "Dee", lastName: "Dale" });
  // Lou pays for a rental; Tia lives there.
  const lou = await mk("lou", { firstName: "Lou", lastName: "Landlord", property: { street: "20 Rental Rd", city: "Norman", zip: "73069" } });
  await mk("tia", { firstName: "Tia", lastName: "Tenant" });
  expect((await call("POST", `/properties/${lou.propertyId}/assign`, "office", { customerId: ID.tia, role: "resident" })).status).toBe(200);
  ID.tag = (await call("POST", "/crm/tags", "owner", { name: `Clicked ${suffix}`, color: "blue" })).body.id;
  expect(ID.tag).toBeTruthy();
});

afterAll(async () => {
  setMessageQueueScope(null);
  await app.close();
  await flushNotifications();
  await pool.end();
});

describe("emails to a list", () => {
  it("go to the customers picked, the residents at the properties they pay for, or both", async () => {
    const preview = async (sendTo?: string) => (await call("POST", "/customer-messages/preview", "office", { ids: [ID.lou], subject: "Hi", body: "Hello {first_name}", ...(sendTo ? { sendTo } : {}) })).body;
    expect(await preview()).toMatchObject({ total: 1, sending: 1, sample: { name: "Lou Landlord" }, bulk: { needed: false } });
    expect(await preview("residents")).toMatchObject({ total: 1, sending: 1, sample: { name: "Tia Tenant" } });
    expect(await preview("both")).toMatchObject({ total: 2, sending: 2, bulk: { needed: true, ok: true } });
    expect((await call("POST", "/customer-messages/preview", "office", { ids: [ID.lou], sendTo: "everyone" })).status).toBe(400);
    sent.length = 0;
    const m = await send({ ids: [ID.lou, ID.ann], subject: "Aeration next week", body: "Hi {first_name}, we're aerating next week.", sendTo: "both", audience: "2 customers" });
    expect(m).toMatchObject({ status: "sending", sendTo: "both", bulk: true, audience: "2 customers · Customers and residents" });
    await drainCustomerMessages();
    // Each customer, then the residents they pay for. A resident gets their own name and their own unsubscribe link.
    expect(sent.map((x) => x.to)).toEqual([email("lou"), email("tia"), email("ann")]);
    expect(copyTo("tia").text).toMatch(/^Hi Tia, we're aerating next week\./);
    // Several people on it: it goes the bulk way, and each copy tells the mail service which one it is.
    expect(sent.every((x) => x.bulk === true)).toBe(true);
    expect(noted(copyTo("tia"))).toBe((await row(m.id, "Tia Tenant")).id);
    // One person's email is theirs alone: not bulk.
    sent.length = 0;
    const one = await send({ ids: [ID.lou], subject: "Your gate", body: "Hi {first_name}", sendTo: "residents" });
    await drainCustomerMessages();
    expect(one.bulk).toBe(false);
    expect(sent.map((x) => [x.to, !!x.bulk])).toEqual([[email("tia"), false]]);
  });

  it("need the bulk email service set up when Postmark is the sender, and say so before anything goes", async () => {
    expect(bulkEmailSetup({ SMTP_URL: "smtps://x:y@smtp.postmarkapp.com" }, "Emails to several customers")).toEqual({ ok: false, why: "Emails to several customers go out on Postmark's Broadcast stream, which isn't set up on the server yet (SMTP_BULK_URL, or EMAIL_BULK_STREAM)" });
    expect(bulkEmailSetup({ SMTP_URL: "smtps://x:y@smtp.postmarkapp.com", EMAIL_BULK_STREAM: "broadcast" })).toEqual({ ok: true, stream: "broadcast" });
    const before = { url: process.env.SMTP_URL, bulk: process.env.SMTP_BULK_URL, stream: process.env.EMAIL_BULK_STREAM };
    process.env.SMTP_URL = "smtps://x:y@smtp.postmarkapp.com"; delete process.env.SMTP_BULK_URL; delete process.env.EMAIL_BULK_STREAM;
    try {
      const two = await call("POST", "/customer-messages", "office", { ids: [ID.ann, ID.bob], subject: "News", body: "Hello" });
      expect(two.status).toBe(400);
      expect(two.body.error).toMatch(/^Emails to several customers go out on Postmark's Broadcast stream/);
      expect((await call("POST", "/customer-messages/preview", "office", { ids: [ID.ann, ID.bob], subject: "News", body: "Hello" })).body.bulk).toMatchObject({ needed: true, ok: false });
      // One customer's email is still fine.
      expect((await call("POST", "/customer-messages", "office", { ids: [ID.ann], subject: "Just you", body: "Hello" })).status).toBe(200);
    } finally {
      for (const [k, v] of [["SMTP_URL", before.url], ["SMTP_BULK_URL", before.bulk], ["EMAIL_BULK_STREAM", before.stream]] as const) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    }
    await drainCustomerMessages();
  });

  it("count their own opens and clicks, and the people who clicked can be tagged", async () => {
    sent.length = 0;
    const m = await send({ ids: [ID.ann, ID.bob, ID.cy], subject: "Spring special", body: "Hi {first_name},\n\nSee the offer: https://example.com/spring?a=1&b=2\n\nThanks" });
    await drainCustomerMessages();
    const [ann, bob] = [await row(m.id, "Ann Apple"), await row(m.id, "Bob Berry")];
    const html = copyTo("ann").html;
    // Her link goes through Crewdesk; the unsubscribe link doesn't; an image counts the open. The plain-text part keeps the real link.
    const link = html.match(/href="(http:\/\/localhost:4000\/public\/t\/c\/l\/[^"]+)"/)![1].replace(/&amp;/g, "&");
    expect(link.startsWith(`${API}/public/t/c/l/${ann.id}?u=${encodeURIComponent("https://example.com/spring?a=1&b=2")}&s=`)).toBe(true);
    expect(html).toContain(`<img src="${API}/public/t/c/o/${ann.id}.gif"`);
    expect(html).toMatch(/href="http:\/\/localhost:3000\/unsubscribe\?customer=/);
    expect(copyTo("ann").text).toContain("https://example.com/spring?a=1&b=2");
    expect((await detail(m.id)).results).toEqual({ delivered: 0, opened: 0, clicked: 0, bounced: 0, unsubscribed: 0 });
    // Ann opens it twice; Bob clicks without his mail app ever loading the image.
    const pixel = await call("GET", `/public/t/c/o/${ann.id}.gif`, null);
    expect([pixel.status, pixel.headers["content-type"]]).toEqual([200, "image/gif"]);
    await call("GET", `/public/t/c/o/${ann.id}.gif`, null);
    const bobLink = copyTo("bob").html.match(/href="(http:\/\/localhost:4000\/public\/t\/c\/l\/[^"]+)"/)![1].replace(/&amp;/g, "&").replace(API, "");
    const click = await call("GET", bobLink, null);
    expect([click.status, click.headers.location]).toEqual([302, "https://example.com/spring?a=1&b=2"]);
    expect((await detail(m.id)).results).toMatchObject({ opened: 2, clicked: 1 });
    expect(await row(m.id, "Ann Apple")).toMatchObject({ openCount: 2, clickCount: 0 });
    expect(await row(m.id, "Bob Berry")).toMatchObject({ clickCount: 1 });
    expect((await row(m.id, "Bob Berry")).openedAt).toBeTruthy();
    // The address can't be used to send people somewhere else, or to count a made-up copy.
    expect((await call("GET", bobLink.replace(encodeURIComponent("https://example.com/spring?a=1&b=2"), encodeURIComponent("https://evil.example/")), null)).status).toBe(404);
    expect((await call("GET", bobLink.replace(bob.id, ann.id), null)).status).toBe(404);
    expect((await call("GET", "/public/t/c/l/not-an-id?u=https%3A%2F%2Fexample.com&s=x", null)).status).toBe(404);
    // Links that aren't web addresses, and the unsubscribe link, are left alone.
    const left = trackCampaignHtml('<a href="mailto:a@b.co">a</a> <a href="tel:1">t</a> <a href="http://localhost:3000/unsubscribe?customer=x">u</a>', ann.id);
    expect(left).toContain('href="mailto:a@b.co"');
    expect(left).toContain('href="http://localhost:3000/unsubscribe?customer=x"');
    // The list shows the results too.
    expect((await call("GET", "/customer-messages", "office")).body.rows.find((x: any) => x.id === m.id).results).toMatchObject({ opened: 2, clicked: 1 });
    // Tag the people who clicked: Bob, once.
    expect((await call("POST", `/customer-messages/${m.id}/tag-clicked`, "office", { tagId: ID.tag })).body).toEqual({ clicked: 1, tagged: 1, already: 0 });
    expect((await call("POST", `/customer-messages/${m.id}/tag-clicked`, "office", { tagId: ID.tag })).body).toEqual({ clicked: 1, tagged: 0, already: 1 });
    expect((await call("GET", `/customers/${ID.bob}`, "office")).body.tagIds).toEqual([ID.tag]);
    expect((await call("GET", `/customers/${ID.ann}`, "office")).body.tagIds).toEqual([]);
    ID.spring = m.id;
  });

  it("show delivered and bounced as the mail service reports them; a bounced address is skipped next time", async () => {
    // The address to give the mail service is for admins, and is the only key.
    expect((await call("GET", "/customer-messages/events-address", "office")).status).toBe(403);
    const url = (await call("GET", "/customer-messages/events-address", "owner")).body.url as string;
    expect(url).toMatch(/^http:\/\/localhost:4000\/public\/email-events\/postmark\/[A-Za-z0-9_-]{32}$/);
    expect((await call("GET", "/customer-messages/events-address", "owner")).body.url).toBe(url);
    ID.hook = url.replace(API, "");
    expect((await call("POST", "/public/email-events/postmark/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", null, { RecordType: "Delivery" })).status).toBe(403);
    expect((await detail(ID.spring)).reports).toBe(false);

    const [ann, bob, cy] = [await row(ID.spring, "Ann Apple"), await row(ID.spring, "Bob Berry"), await row(ID.spring, "Cy Cedar")];
    const meta = (id: string) => ({ Metadata: { "cd-recipient": id } });
    // Delivered.
    expect((await report({ RecordType: "Delivery", MessageID: "m-1", Recipient: email("ann"), DeliveredAt: "2026-12-07T10:00:00Z", MessageStream: "broadcast", ...meta(ann.id) })).status).toBe(200);
    expect((await row(ID.spring, "Ann Apple")).deliveredAt).toBe("2026-12-07T10:00:00.000Z");
    // A soft bounce is noted on the email, and the address is still used.
    await report({ RecordType: "Bounce", Type: "SoftBounce", TypeCode: 4096, Name: "Soft bounce", Description: "Mailbox full", Email: email("cy"), Inactive: false, BouncedAt: "2026-12-07T10:01:00Z", ...meta(cy.id) });
    expect(await row(ID.spring, "Cy Cedar")).toMatchObject({ bounceKind: "soft", bounceDetail: "Soft bounce: Mailbox full" });
    // A hard bounce: the address doesn't work.
    await report({ RecordType: "Bounce", Type: "HardBounce", TypeCode: 1, Name: "Hard bounce", Description: "The server was unable to deliver your message (ex: unknown user)", Email: email("bob"), Inactive: true, BouncedAt: "2026-12-07T10:02:00Z", ...meta(bob.id) });
    expect(await row(ID.spring, "Bob Berry")).toMatchObject({ bounceKind: "hard" });
    expect(await detail(ID.spring)).toMatchObject({ reports: true, results: { delivered: 1, bounced: 2 } });
    // Something it doesn't know is taken quietly (so the mail service doesn't keep trying).
    expect((await report({ RecordType: "Open", Recipient: email("ann") })).status).toBe(200);
    expect((await report({})).status).toBe(200);

    // Next time Bob is skipped, with why; Cy (a soft bounce) isn't.
    const next = (await call("POST", "/customer-messages/preview", "office", { ids: [ID.ann, ID.bob, ID.cy], subject: "Next", body: "Hello" })).body;
    expect(next).toMatchObject({ total: 3, sending: 2 });
    expect(next.skipped).toEqual([{ reason: "bounced", label: "Their address bounced before (fix it on their page, or clear the bounce there)", n: 1 }]);
    // His page says so; clearing it (the address was fixed) puts him back on.
    const box = async () => (await call("GET", `/customer-messages/customer/${ID.bob}`, "office")).body;
    expect((await box()).bounced).toMatchObject({ kind: "hard", email: email("bob"), detail: "Hard bounce: The server was unable to deliver your message (ex: unknown user)" });
    expect((await box()).messages[0]).toMatchObject({ subject: "Spring special" });
    expect((await box()).messages[0].bouncedAt).toBeTruthy();
    expect((await call("POST", `/customer-messages/customer/${ID.bob}/clear-bounce`, "office")).status).toBe(200);
    expect((await box()).bounced).toBeNull();
    expect((await call("POST", "/customer-messages/preview", "office", { ids: [ID.ann, ID.bob, ID.cy], subject: "Next", body: "Hello" })).body.sending).toBe(3);

    // Marked as spam: they're unsubscribed here and the address is skipped.
    await report({ RecordType: "SpamComplaint", Email: email("cy"), BouncedAt: "2026-12-07T10:05:00Z", ...meta(cy.id) });
    expect(await row(ID.spring, "Cy Cedar")).toMatchObject({ bounceKind: "complaint" });
    expect((await row(ID.spring, "Cy Cedar")).unsubscribedAt).toBeTruthy();
    expect((await call("GET", `/customers/${ID.cy}`, "office")).body.emailOptOutAt).toBeTruthy();
    // Unsubscribed at the mail service (its own link): unsubscribed here too. Being put back on there changes nothing here.
    await report({ RecordType: "SubscriptionChange", Recipient: email("dee"), SuppressSending: false, ChangedAt: "2026-12-07T10:06:00Z" });
    expect((await call("GET", `/customers/${ID.dee}`, "office")).body.emailOptOutAt).toBeNull();
    await report({ RecordType: "SubscriptionChange", Recipient: email("dee"), SuppressSending: true, SuppressionReason: "ManualSuppression", ChangedAt: "2026-12-07T10:06:00Z" });
    expect((await call("GET", `/customers/${ID.dee}`, "office")).body.emailOptOutAt).toBe("2026-12-07T10:06:00.000Z");
  });

  it("can be written to go later, taken back before then, and leave out anyone who unsubscribed while it waited", async () => {
    const soon = new Date(Date.now() + 2 * 3_600_000).toISOString();
    expect((await call("POST", "/customer-messages", "office", { ids: [ID.ann], subject: "Late", body: "Hello", sendAt: new Date(Date.now() - 60_000).toISOString() })).status).toBe(400);
    sent.length = 0;
    const m = await send({ ids: [ID.ann, ID.lou, ID.tia], subject: "Winter hours", body: "Hi {first_name}", sendAt: soon });
    expect(m).toMatchObject({ status: "scheduled", sendAt: soon, counts: { queued: 3 } });
    await drainCustomerMessages();
    expect(sent).toEqual([]);
    expect((await call("GET", "/customer-messages", "office")).body.rows[0]).toMatchObject({ id: m.id, status: "scheduled" });
    // Tia unsubscribes while it waits (from the link in an earlier email).
    const token = decodeURIComponent(kept.filter((x) => x.to === email("tia")).at(-1)!.headers!["List-Unsubscribe"].match(/token=([^>]+)>/)![1]);
    expect((await call("POST", `/public/unsubscribe/customer?token=${encodeURIComponent(token)}`, null)).status).toBe(200);
    // Before its time nothing moves; at its time it goes, without Tia.
    expect(await releaseScheduledMessages(new Date(Date.now() + 3_600_000))).toBe(0);
    expect(await releaseScheduledMessages(new Date(Date.now() + 3 * 3_600_000))).toBe(1);
    await drainCustomerMessages();
    expect(sent.map((x) => x.to).sort()).toEqual([email("ann"), email("lou")]);
    expect(await detail(m.id)).toMatchObject({ status: "sent", counts: { sent: 2, skipped: 1 } });
    expect(await row(m.id, "Tia Tenant")).toMatchObject({ status: "skipped", skipLabel: "Unsubscribed from these emails" });
    // Her unsubscribing is credited to the email she last got.
    const credited = (await call("GET", "/customer-messages", "office")).body.rows.filter((x: any) => x.results?.unsubscribed).map((x: any) => x.subject);
    expect(credited).toContain("Your gate");
    // One taken back never goes.
    sent.length = 0;
    const gone = await send({ ids: [ID.ann, ID.lou], subject: "Never mind", body: "Hello", sendAt: soon });
    expect((await call("POST", `/customer-messages/${gone.id}/stop`, "office")).status).toBe(200);
    await releaseScheduledMessages(new Date(Date.now() + 3 * 3_600_000));
    await drainCustomerMessages();
    expect(sent).toEqual([]);
    expect(await detail(gone.id)).toMatchObject({ status: "stopped", counts: { skipped: 2 } });
  });
});
