/** Notification preferences and email/SMS delivery, with in-memory transports. */
import { NOTIFICATION_CATEGORIES, NOTIFICATION_KIND_KEYS } from "@crewdesk/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app";
import { pool } from "../src/db";
import { SmsError, setEmailTransport, setSmsTransport, type EmailMessage } from "../src/lib/channels";
import { flushNotifications, setPushTransport, type PushMessage } from "../src/lib/notify";

let app: FastifyInstance;
let pushes: PushMessage[] = [];
let emails: EmailMessage[] = [];
let texts: { to: string; body: string }[] = [];
let stopped = new Set<string>();
const suffix = Date.now();
const people: Record<"owner" | "app" | "noapp", { token: string; id: string; email: string }> = {} as never;
const device = `ExponentPushToken[app-${suffix}]`;

async function call(method: string, url: string, who?: keyof typeof people, payload?: unknown, headers: Record<string, string> = {}) {
  const res = await app.inject({
    method: method as never,
    url,
    payload: payload as never,
    headers: { ...(who ? { authorization: `Bearer ${people[who].token}` } : {}), ...headers },
  });
  return { status: res.statusCode, body: res.json() };
}

/** Triggers a "documents" notification to `who` (a document that needs their signature). */
async function sendDocTo(who: keyof typeof people) {
  const boundary = "----x";
  const payload = [
    `--${boundary}\r\nContent-Disposition: form-data; name="employeeId"\r\n\r\n${people[who].id}`,
    `--${boundary}\r\nContent-Disposition: form-data; name="requiresSignature"\r\n\r\ntrue`,
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="handbook.txt"\r\nContent-Type: text/plain\r\n\r\nhello`,
    `--${boundary}--\r\n`,
  ].join("\r\n");
  const res = await call("POST", "/documents", "owner", payload, { "content-type": `multipart/form-data; boundary=${boundary}` });
  expect(res.status).toBe(200);
  await flushNotifications();
}

beforeAll(async () => {
  setPushTransport({ send: async (m) => (pushes.push(...m), m.map(() => ({ status: "ok" as const, id: "t" }))) });
  setEmailTransport({ send: async (m) => void emails.push(m) });
  setSmsTransport({
    send: async (to, body) => {
      if (stopped.has(to)) throw new SmsError(21610, "Unsubscribed");
      texts.push({ to, body });
    },
  });
  app = await buildApp({ logger: false });
  const signup = await call("POST", "/auth/signup", undefined, {
    companyName: "Prefs Co", firstName: "Pat", lastName: "Owner", email: `pat-${suffix}@test.dev`, password: "password123",
  });
  people.owner = { token: signup.body.token, id: signup.body.user.id, email: `pat-${suffix}@test.dev` };
  for (const [key, phone] of [["app", "(512) 555-0100"], ["noapp", "512.555.0199"]] as const) {
    const email = `${key}-${suffix}@test.dev`;
    const e = await call("POST", "/employees", "owner", { firstName: key, lastName: "Person", email, phone, password: "password123" });
    const login = await call("POST", "/auth/login", undefined, { email, password: "password123" });
    people[key] = { token: login.body.token, id: e.body.id, email };
  }
  await call("POST", "/notifications/devices", "app", { token: device, platform: "android" });
});

beforeEach(async () => {
  await flushNotifications();
  pushes = [];
  emails = [];
  texts = [];
});

afterAll(async () => {
  await app.close();
  await flushNotifications();
  setEmailTransport(null);
  setSmsTransport(null);
  await pool.end();
});

describe("defaults", () => {
  it("app users get push; people without the app get email instead", async () => {
    await sendDocTo("app");
    expect(pushes.map((p) => p.to)).toEqual([device]);
    expect(emails).toHaveLength(0);

    await sendDocTo("noapp");
    expect(emails.map((e) => e.to)).toEqual([people.noapp.email]);
    expect(emails[0].subject).toBe("Document ready for your signature");
    expect(emails[0].text).toContain("/documents");
    expect(emails[0].headers?.["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
    expect(texts).toHaveLength(0); // texts are off by default
  });

  it("reports defaults and which channels are available", async () => {
    const res = await call("GET", "/notifications/preferences", "noapp");
    expect(res.body.hasApp).toBe(false);
    expect(res.body.channels).toEqual({ email: true, sms: false });
    expect(res.body.preferences).toHaveLength(NOTIFICATION_CATEGORIES.length);
    expect(res.body.preferences[0]).toEqual({ category: "pto", app: true, email: "no_app", sms: "never", source: "standard" });
    expect(res.body.kinds).toHaveLength(NOTIFICATION_KIND_KEYS.length);
    expect(res.body.kinds.find((k: { kind: string }) => k.kind === "time.forgot_clock_out")).toEqual({ kind: "time.forgot_clock_out", app: true, email: "no_app", sms: "never", source: "category" });
  });
});

describe("muting and channels", () => {
  it("muting a category's app channel stops inbox and push for it only", async () => {
    await call("PUT", "/notifications/preferences", "app", { preferences: [{ category: "documents", app: false, email: "never", sms: "never" }] });
    const before = (await call("GET", "/notifications/unread-count", "app")).body.unread;
    await sendDocTo("app");
    expect(pushes).toHaveLength(0);
    expect(emails).toHaveLength(0);
    expect((await call("GET", "/notifications/unread-count", "app")).body.unread).toBe(before);
  });

  it("email 'always' sends even with the app installed", async () => {
    await call("PUT", "/notifications/preferences", "app", { preferences: [{ category: "documents", app: true, email: "always", sms: "never" }] });
    await sendDocTo("app");
    expect(pushes).toHaveLength(1);
    expect(emails.map((e) => e.to)).toEqual([people.app.email]);
  });

  it("texts need the company switch, opt-in and a valid number", async () => {
    const prefs = { preferences: [{ category: "documents", app: true, email: "never", sms: "no_app" }] };
    await call("PUT", "/notifications/preferences", "noapp", { ...prefs, smsOptIn: true });
    await sendDocTo("noapp");
    expect(texts).toHaveLength(0); // company hasn't enabled SMS

    expect((await call("PUT", "/notifications/company-settings", "noapp", { smsEnabled: true })).status).toBe(403);
    await call("PUT", "/notifications/company-settings", "owner", { smsEnabled: true });
    await sendDocTo("noapp");
    expect(texts).toEqual([{ to: "+15125550199", body: expect.stringContaining("Prefs Co: Document ready for your signature") }]);
    expect(texts[0].body).toMatch(/Reply STOP to opt out\.$/);
  });

  it("records an opt-out when the carrier says the number replied STOP", async () => {
    stopped.add("+15125550199");
    await sendDocTo("noapp");
    expect(texts).toHaveLength(0);
    expect((await call("GET", "/notifications/preferences", "noapp")).body.employee.smsOptIn).toBe(false);
    stopped.clear();
  });

  it("won't opt in to texts without a usable phone number", async () => {
    await call("PATCH", `/employees/${people.app.id}`, "owner", { phone: "123" });
    const res = await call("PUT", "/notifications/preferences", "app", { smsOptIn: true });
    expect(res.status).toBe(400);
  });
});

describe("permissions and unsubscribe", () => {
  it("employees can't change someone else's settings; admins can", async () => {
    expect((await call("GET", `/notifications/preferences?employeeId=${people.noapp.id}`, "app")).status).toBe(403);
    const res = await call("PUT", `/notifications/preferences?employeeId=${people.noapp.id}`, "owner", {
      preferences: [{ category: "hiring", app: false, email: "never", sms: "never" }],
    });
    expect(res.body.preferences.find((p: { category: string }) => p.category === "hiring").app).toBe(false);
  });

  it("one-click unsubscribe turns off that category's emails", async () => {
    await call("PUT", "/notifications/preferences", "noapp", { preferences: [{ category: "documents", app: true, email: "no_app", sms: "never" }] });
    await sendDocTo("noapp");
    const header = emails[0].headers!["List-Unsubscribe"];
    const url = new URL(header.slice(1, -1));

    // Mail clients POST "List-Unsubscribe=One-Click" as a form.
    const res = await app.inject({
      method: "POST",
      url: url.pathname + url.search,
      payload: "List-Unsubscribe=One-Click",
      headers: { "content-type": "application/x-www-form-urlencoded" },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().label).toBe("Documents");

    emails = [];
    await sendDocTo("noapp");
    expect(emails).toHaveLength(0);
  });

  it("rejects tampered tokens", async () => {
    const res = await call("POST", "/public/unsubscribe?token=abc.def");
    expect(res.status).toBe(400);
  });
});

type Row = { category?: string; kind?: string; app: boolean; email: string; sms: string; source: string };
const cat = (body: { preferences: Row[] }, c: string) => body.preferences.find((p) => p.category === c)!;
const kind = (body: { kinds: Row[] }, k: string) => body.kinds.find((p) => p.kind === k)!;
async function unsubscribeFrom(email: EmailMessage) {
  const url = new URL(email.headers!["List-Unsubscribe"].slice(1, -1));
  const res = await app.inject({
    method: "POST", url: url.pathname + url.search, payload: "List-Unsubscribe=One-Click",
    headers: { "content-type": "application/x-www-form-urlencoded" },
  });
  expect(res.statusCode).toBe(200);
}

describe("each notification on its own", () => {
  it("saving one group leaves the others alone", async () => {
    await call("PUT", "/notifications/preferences", "noapp", { clearCategories: [...NOTIFICATION_CATEGORIES] });
    const res = await call("PUT", "/notifications/preferences", "noapp", { preferences: [{ category: "time", app: false, email: "never", sms: "never" }] });
    expect(cat(res.body, "time")).toMatchObject({ app: false, source: "here" });
    expect(cat(res.body, "pto").source).toBe("standard");
    expect(kind(res.body, "time.forgot_clock_out")).toMatchObject({ app: false, email: "never", source: "category" });
  });

  it("a notification set apart wins over its group, and can follow the group again", async () => {
    await call("PUT", "/notifications/preferences", "noapp", { preferences: [{ category: "documents", app: true, email: "never", sms: "never" }] });
    let res = await call("PUT", "/notifications/preferences", "noapp", { kinds: [{ kind: "documents.sign", app: true, email: "always", sms: "never" }] });
    expect(kind(res.body, "documents.sign")).toMatchObject({ email: "always", source: "here" });
    await sendDocTo("noapp");
    expect(emails.map((e) => e.to)).toEqual([people.noapp.email]);

    // Changing the group keeps the one set apart…
    res = await call("PUT", "/notifications/preferences", "noapp", { preferences: [{ category: "documents", app: false, email: "never", sms: "never" }] });
    expect(kind(res.body, "documents.sign")).toMatchObject({ app: true, email: "always", source: "here" });
    // …until it's told to follow the group.
    res = await call("PUT", "/notifications/preferences", "noapp", { clearKinds: ["documents.sign"] });
    expect(kind(res.body, "documents.sign")).toMatchObject({ app: false, email: "never", source: "category" });
    emails = [];
    await sendDocTo("noapp");
    expect(emails).toHaveLength(0);
  });

  it("'make all match' puts every notification in the group back on the group's setting", async () => {
    await call("PUT", "/notifications/preferences", "noapp", { kinds: [{ kind: "time.forgot_clock_out", app: true, email: "always", sms: "never" }, { kind: "time.off_site", app: true, email: "always", sms: "never" }] });
    const res = await call("PUT", "/notifications/preferences", "noapp", { preferences: [{ category: "time", app: false, email: "never", sms: "never" }], resetCategories: ["time"] });
    expect(res.body.kinds.filter((k: Row) => k.kind!.startsWith("time.") && k.source !== "category")).toEqual([]);
  });

  it("unsubscribing from a group's emails also stops its notifications set apart", async () => {
    await call("PUT", "/notifications/preferences", "noapp", { clearCategories: ["documents"], kinds: [{ kind: "documents.sign", app: true, email: "always", sms: "never" }] });
    await sendDocTo("noapp");
    expect(emails).toHaveLength(1);
    await unsubscribeFrom(emails[0]);
    emails = [];
    await sendDocTo("noapp");
    expect(emails).toHaveLength(0);
    const res = await call("GET", "/notifications/preferences", "noapp");
    expect(kind(res.body, "documents.sign").email).toBe("never");
    expect(cat(res.body, "documents").email).toBe("never");
  });
});

describe("settings by role", () => {
  it("only admins can see or change a role's settings", async () => {
    expect((await call("GET", "/notifications/role-preferences?role=employee", "app")).status).toBe(403);
    expect((await call("PUT", "/notifications/role-preferences?role=employee", "app", { preferences: [] })).status).toBe(403);
    expect((await call("GET", "/notifications/role-preferences?role=boss", "owner")).status).toBe(400);
  });

  it("people follow their role's settings until they change their own", async () => {
    await call("PUT", "/notifications/preferences", "app", { clearCategories: [...NOTIFICATION_CATEGORIES] });
    const role = await call("PUT", "/notifications/role-preferences?role=employee", "owner", { preferences: [{ category: "documents", app: true, email: "always", sms: "never" }] });
    expect(role.status).toBe(200);
    expect(cat(role.body, "documents")).toMatchObject({ email: "always", source: "here" });
    expect(cat(role.body, "pto").source).toBe("standard");

    const mine = await call("GET", "/notifications/preferences", "app");
    expect(mine.body.employee.role).toBe("employee");
    expect(cat(mine.body, "documents")).toMatchObject({ email: "always", source: "role" });
    await sendDocTo("app");
    expect(pushes).toHaveLength(1);
    expect(emails.map((e) => e.to)).toEqual([people.app.email]); // the role says always, though they have the app

    // The owner isn't an employee, so the employee role's settings don't reach them.
    const owner = await call("GET", "/notifications/preferences", "owner");
    expect(cat(owner.body, "documents").source).toBe("standard");
  });

  it("a role's setting for one notification beats the role's group", async () => {
    let res = await call("PUT", "/notifications/role-preferences?role=employee", "owner", { kinds: [{ kind: "documents.sign", app: true, email: "never", sms: "never" }] });
    expect(kind(res.body, "documents.sign")).toMatchObject({ email: "never", source: "here" });
    res = await call("GET", "/notifications/preferences", "app");
    expect(kind(res.body, "documents.sign")).toMatchObject({ email: "never", source: "role" });
    await sendDocTo("app");
    expect(emails).toHaveLength(0);
  });

  it("a person's own setting comes first, even over the role's setting for one notification", async () => {
    let res = await call("PUT", "/notifications/preferences", "app", { preferences: [{ category: "documents", app: true, email: "always", sms: "never" }] });
    expect(kind(res.body, "documents.sign")).toMatchObject({ email: "always", source: "category" });
    await sendDocTo("app");
    expect(emails.map((e) => e.to)).toEqual([people.app.email]);

    // Back on the role's settings.
    res = await call("PUT", "/notifications/preferences", "app", { clearCategories: ["documents"] });
    expect(cat(res.body, "documents").source).toBe("role");
    expect(kind(res.body, "documents.sign").source).toBe("role");
  });

  it("counts who changed their own, and can put everyone with the role on its settings", async () => {
    await call("PUT", "/notifications/preferences", "app", { preferences: [{ category: "hiring", app: false, email: "never", sms: "never" }] });
    let res = await call("GET", "/notifications/role-preferences?role=employee", "owner");
    expect(res.body.people).toBe(2);
    expect(res.body.ownSettings).toBe(2); // app (hiring) and noapp (time, documents)

    res = await call("POST", "/notifications/role-preferences/apply?role=employee", "owner");
    expect(res.body.ownSettings).toBe(0);
    const mine = await call("GET", "/notifications/preferences", "noapp");
    expect(mine.body.preferences.every((p: Row) => p.source !== "here")).toBe(true);
    expect(cat(mine.body, "documents").source).toBe("role");
    // The owner's own settings are untouched.
    await call("PUT", "/notifications/preferences", "owner", { preferences: [{ category: "wiki", app: false, email: "never", sms: "never" }] });
    await call("POST", "/notifications/role-preferences/apply?role=employee", "owner");
    expect(cat((await call("GET", "/notifications/preferences", "owner")).body, "wiki").source).toBe("here");
  });

  it("unsubscribing keeps the rest of what the role set for that group", async () => {
    await call("PUT", "/notifications/role-preferences?role=employee", "owner", { preferences: [{ category: "documents", app: false, email: "always", sms: "always" }], clearKinds: ["documents.sign"] });
    await call("PUT", "/notifications/preferences", "noapp", { clearCategories: ["documents"] });
    await sendDocTo("noapp");
    expect(emails.map((e) => e.to)).toEqual([people.noapp.email]);
    await unsubscribeFrom(emails[0]);
    const res = await call("GET", "/notifications/preferences", "noapp");
    expect(cat(res.body, "documents")).toMatchObject({ app: false, email: "never", sms: "always", source: "here" });
  });

  it("putting a role's group back returns it to the standard", async () => {
    const res = await call("PUT", "/notifications/role-preferences?role=employee", "owner", { clearCategories: ["documents"] });
    expect(cat(res.body, "documents").source).toBe("standard");
    expect(kind(res.body, "documents.sign").source).toBe("category");
  });
});
