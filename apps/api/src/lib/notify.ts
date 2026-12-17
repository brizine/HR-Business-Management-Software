import { and, eq, inArray, notInArray } from "drizzle-orm";
import { INACTIVE_STATUSES, NOTIFICATION_CATEGORY_INFO, OFFICE_NOTICES, categoryOfKind, isOfficeNotice, type NotificationKind, type OfficeNoticeKind, hasRole, toE164, webPathFor, type DeliveryMode, type NotificationLink, type PermissionArea, type Role, roleDefaultLevel, roleInArea } from "@crewdesk/shared";
import { db } from "../db";
import { loadPrefs, resolvePref } from "./notificationPrefs";
import { companies, employeePermissions, employees, notificationAudiences, notifications, pushTokens } from "../db/schema";
import { SmsError, SMS_UNSUBSCRIBED, WEB_URL, PUBLIC_API_URL, emailTransport, smsTransport, unsubscribeToken } from "./channels";

export interface PushMessage {
  to: string;
  title: string;
  body: string;
  data: { notificationId: string; link: NotificationLink | null };
  sound: "default";
  channelId: "default";
}

export type PushTicket = { status: "ok"; id: string } | { status: "error"; message: string; details?: { error?: string } };

export interface PushTransport {
  send(messages: PushMessage[]): Promise<PushTicket[]>;
}

/** Expo's push service, which relays to APNs (iOS) and FCM (Android). */
export class ExpoPushTransport implements PushTransport {
  async send(messages: PushMessage[]) {
    const tickets: PushTicket[] = [];
    // Expo accepts up to 100 messages per request.
    for (let i = 0; i < messages.length; i += 100) {
      const res = await fetch("https://exp.host/--/api/v2/push/send", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          ...(process.env.EXPO_ACCESS_TOKEN ? { Authorization: `Bearer ${process.env.EXPO_ACCESS_TOKEN}` } : {}),
        },
        body: JSON.stringify(messages.slice(i, i + 100)),
      });
      if (!res.ok) throw new Error(`Expo push failed ${res.status}: ${await res.text()}`);
      tickets.push(...((await res.json()) as { data: PushTicket[] }).data);
    }
    return tickets;
  }
}

let transport: PushTransport = new ExpoPushTransport();

/** Swap the transport (tests use an in-memory fake). */
export function setPushTransport(t: PushTransport) {
  transport = t;
}

export interface NotificationInput {
  /** Which notification this is (see NOTIFICATION_KINDS): it decides the category, and the setting that applies. */
  kind: NotificationKind;
  title: string;
  body: string;
  link?: NotificationLink;
}

/**
 * Push straight to someone's phones, ignoring their notification settings, and report what Apple /
 * Google (via Expo) said for each device. For "Send a test notification" in Settings.
 */
export async function sendTestPush(employeeId: string) {
  const devices = await db.select().from(pushTokens).where(eq(pushTokens.employeeId, employeeId));
  if (!devices.length) return { devices: 0, results: [] as { platform: string; lastSeenAt: Date; ok: boolean; error: string | null }[] };
  const tickets = await transport.send(devices.map((d) => ({
    to: d.token,
    title: "Test notification",
    body: "Push notifications are working on this phone. 🎉",
    data: { notificationId: "", link: null },
    sound: "default" as const,
    channelId: "default" as const,
  })));
  const results = devices.map((d, i) => {
    const t = tickets[i];
    const error = !t ? "No answer from the push service" : t.status === "error" ? (t.details?.error ? `${t.details.error}: ${t.message}` : t.message) : null;
    return { platform: d.platform, lastSeenAt: d.lastSeenAt, ok: !error, error };
  });
  // A phone that uninstalled the app or turned notifications off for good: forget it.
  const gone = devices.filter((_, i) => tickets[i]?.status === "error" && (tickets[i] as { details?: { error?: string } }).details?.error === "DeviceNotRegistered");
  if (gone.length) await db.delete(pushTokens).where(inArray(pushTokens.id, gone.map((d) => d.id)));
  return { devices: devices.length, results };
}

const pending = new Set<Promise<void>>();

/**
 * Delivers to each recipient by the channels their preferences allow:
 * inbox + push, email, and/or text. Runs in the background so API responses never wait on Expo;
 * failures are logged, never thrown to the caller.
 */
export function notify(companyId: string, employeeIds: Iterable<string | null | undefined>, n: NotificationInput, o: {
  /** People in their quiet hours: it waits in their inbox, with no push, email or text. */ inboxOnly?: Iterable<string>;
  /** An address that's already getting this by email another way (the office's copy of a customer's reply): no second email there. */ emailedAlready?: string | null;
} = {}) {
  const ids = [...new Set([...employeeIds].filter((x): x is string => !!x))];
  // An office notification can go to people picked for it, whoever it would normally go to.
  if (!ids.length && !isOfficeNotice(n.kind)) return;
  const p = (isOfficeNotice(n.kind) ? officeAudience(companyId, n.kind, ids) : Promise.resolve(ids))
    .then((to) => (to.length ? deliver(companyId, to, n, new Set(o.inboxOnly ?? []), o.emailedAlready?.trim().toLowerCase() || null) : undefined))
    .catch((err) => console.error("notify failed", err))
    .finally(() => pending.delete(p));
  pending.add(p);
}

/**
 * Who an office notification goes to: the people picked for it in Settings → Notifications (those who can still open
 * Customers & billing at the level it needs), else everyone it normally goes to (`normally`).
 */
export async function officeAudience(companyId: string, kind: OfficeNoticeKind, normally: string[]) {
  const [row] = await db.select({ ids: notificationAudiences.employeeIds }).from(notificationAudiences)
    .where(and(eq(notificationAudiences.companyId, companyId), eq(notificationAudiences.kind, kind)));
  if (!row) return normally;
  const can = new Set(await staffWithRole(companyId, OFFICE_NOTICES[kind].min, "customers"));
  return row.ids.filter((id) => can.has(id));
}

/** Waits for in-flight notifications (used by tests and graceful shutdown). */
export async function flushNotifications() {
  while (pending.size) await Promise.all([...pending]);
}

async function deliver(companyId: string, employeeIds: string[], n: NotificationInput, quiet: Set<string>, emailedAlready: string | null = null) {
  // Only notify active staff in this company.
  const people = await db
    .select()
    .from(employees)
    .where(and(eq(employees.companyId, companyId), inArray(employees.id, employeeIds), notInArray(employees.status, INACTIVE_STATUSES)));
  if (!people.length) return;
  const ids = people.map((p) => p.id);

  const category = categoryOfKind(n.kind);
  const [[company], prefs, tokens] = await Promise.all([
    db.select().from(companies).where(eq(companies.id, companyId)),
    loadPrefs(companyId, people, [category, n.kind]),
    db.select().from(pushTokens).where(inArray(pushTokens.employeeId, ids)),
  ]);
  // Their own setting for this notification, else for its category, else their role's, else the standard.
  const pref = (id: string) => resolvePref(n.kind, category, prefs.own.get(id), prefs.role.get(people.find((p) => p.id === id)!.role));
  const hasApp = (id: string) => tokens.some((t) => t.employeeId === id);
  const wants = (mode: DeliveryMode, id: string) => mode === "always" || (mode === "no_app" && !hasApp(id));

  const inApp = people.filter((p) => pref(p.id).app);
  const byEmail = emailTransport() ? people.filter((p) => !quiet.has(p.id) && p.email && p.email.trim().toLowerCase() !== emailedAlready && wants(pref(p.id).email, p.id)) : [];
  const bySms =
    smsTransport() && company.smsEnabled
      ? people.filter((p) => !quiet.has(p.id) && p.smsOptInAt && toE164(p.phone) && wants(pref(p.id).sms, p.id))
      : [];

  const results = await Promise.allSettled([
    sendInApp(companyId, inApp.map((p) => p.id), tokens.filter((t) => !quiet.has(t.employeeId)), n),
    ...byEmail.map((p) => sendEmail(p, company.name, n)),
    ...bySms.map((p) => sendSms(p, company.name, n)),
  ]);
  for (const r of results) if (r.status === "rejected") console.error("notification delivery failed", r.reason);
}

async function sendInApp(companyId: string, ids: string[], allTokens: (typeof pushTokens.$inferSelect)[], n: NotificationInput) {
  if (!ids.length) return;
  const rows = await db
    .insert(notifications)
    .values(ids.map((employeeId) => ({ companyId, employeeId, category: categoryOfKind(n.kind), title: n.title, body: n.body, link: n.link ?? null })))
    .returning();
  const tokens = allTokens.filter((t) => ids.includes(t.employeeId));
  if (!tokens.length) return;

  const byEmployee = new Map(rows.map((r) => [r.employeeId, r.id]));
  const messages: PushMessage[] = tokens.map((t) => ({
    to: t.token,
    title: n.title,
    body: n.body,
    data: { notificationId: byEmployee.get(t.employeeId)!, link: n.link ?? null },
    sound: "default",
    channelId: "default",
  }));
  const tickets = await transport.send(messages);

  // Tokens for uninstalled apps or revoked permissions are dead; stop sending to them.
  const dead = tickets
    .map((t, i) => (t.status === "error" && t.details?.error === "DeviceNotRegistered" ? messages[i].to : null))
    .filter((x): x is string => !!x);
  if (dead.length) await db.delete(pushTokens).where(inArray(pushTokens.token, dead));
}

type Person = typeof employees.$inferSelect;

const escapeHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

async function sendEmail(p: Person, companyName: string, n: NotificationInput) {
  const url = `${WEB_URL}${webPathFor(n.link) ?? "/notifications"}`;
  const settings = `${WEB_URL}/settings/notifications`;
  const category = categoryOfKind(n.kind);
  const token = unsubscribeToken(p.id, category);
  const unsubscribe = `${WEB_URL}/unsubscribe?token=${token}`;
  const label = NOTIFICATION_CATEGORY_INFO[category].label;
  await emailTransport()!.send({
    to: p.email,
    subject: n.title,
    text: `${n.body}\n\nOpen: ${url}\n\n--\n${companyName} via Crewdesk. Stop ${label.toLowerCase()} emails: ${unsubscribe}\nAll notification settings: ${settings}\n`,
    html: `<div style="font-family:system-ui,sans-serif;max-width:520px;color:#1c2330">
<p style="font-size:16px;font-weight:600;margin:0 0 8px">${escapeHtml(n.title)}</p>
<p style="margin:0 0 16px">${escapeHtml(n.body)}</p>
<p><a href="${url}" style="background:#1f6feb;color:#fff;padding:9px 14px;border-radius:7px;text-decoration:none">Open in Crewdesk</a></p>
<p style="color:#667085;font-size:12px;margin-top:24px">${escapeHtml(companyName)} via Crewdesk ·
<a href="${unsubscribe}" style="color:#667085">Stop ${escapeHtml(label.toLowerCase())} emails</a> ·
<a href="${settings}" style="color:#667085">Notification settings</a></p></div>`,
    headers: {
      "List-Unsubscribe": `<${PUBLIC_API_URL}/public/unsubscribe?token=${token}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    },
  });
}

const SMS_MAX = 300;

async function sendSms(p: Person, companyName: string, n: NotificationInput) {
  const path = webPathFor(n.link);
  const suffix = `${path ? ` ${WEB_URL}${path}` : ""} Reply STOP to opt out.`;
  let text = `${companyName}: ${n.title}. ${n.body}`;
  if (text.length + suffix.length > SMS_MAX) text = text.slice(0, SMS_MAX - suffix.length - 1) + "…";
  try {
    await smsTransport()!.send(toE164(p.phone)!, text + suffix);
  } catch (err) {
    // They replied STOP to our number: record the opt-out so we stop trying.
    if (err instanceof SmsError && err.code === SMS_UNSUBSCRIBED) {
      await db.update(employees).set({ smsOptInAt: null }).where(eq(employees.id, p.id));
      return;
    }
    throw err;
  }
}

/** Active staff at or above `min` role, e.g. everyone who manages the fleet. */
/** Active staff with at least `min`, in `area` if given (counting levels set on the Permissions page). */
export async function staffWithRole(companyId: string, min: Role, area?: PermissionArea) {
  return (await staffAccess(companyId, area)).filter((r) => hasRole(r.level, min)).map((r) => r.id);
}

/** Each active person's level in an area, and whether it was set for them on the Permissions page. */
async function staffAccess(companyId: string, area?: PermissionArea) {
  const rows = await db
    .select({ id: employees.id, role: employees.role })
    .from(employees)
    .where(and(eq(employees.companyId, companyId), notInArray(employees.status, INACTIVE_STATUSES)));
  const grants = area
    ? await db.select({ employeeId: employeePermissions.employeeId, level: employeePermissions.level }).from(employeePermissions).where(and(eq(employeePermissions.companyId, companyId), eq(employeePermissions.area, area)))
    : [];
  const custom = new Map(grants.map((g) => [g.employeeId, g.level as Role]));
  const [company] = area ? await db.select({ roleAccess: companies.roleAccess }).from(companies).where(eq(companies.id, companyId)) : [];
  return rows.map((r) => ({
    id: r.id,
    // Set for them personally, else what their role gets in this area.
    level: area && custom.has(r.id) ? roleInArea(r.role as Role, { [area]: custom.get(r.id) }, area) : area ? roleDefaultLevel(r.role as Role, company?.roleAccess, area) : (r.role as Role),
    custom: custom.has(r.id),
  }));
}

/** Who approves things for an employee: their manager, or the admins if none is set. */
/**
 * Who should approve something for this employee in an area: their own manager (if they can approve
 * there) plus anyone given approval access in that area on the Permissions page; with neither,
 * the area's admins.
 */
export async function approversFor(companyId: string, employeeId: string, area?: PermissionArea, min: Role = "manager") {
  const [emp] = await db.select().from(employees).where(eq(employees.id, employeeId));
  const staff = (await staffAccess(companyId, area)).filter((s) => s.id !== employeeId);
  const canApprove = (s: { level: Role }) => hasRole(s.level, min);
  const manager = staff.find((s) => s.id === emp?.managerId && canApprove(s));
  const granted = staff.filter((s) => s.custom && canApprove(s)).map((s) => s.id);
  if (manager || granted.length) return [...new Set([...(manager ? [manager.id] : []), ...granted])];
  return staff.filter((s) => hasRole(s.level, "admin")).map((s) => s.id);
}

/** Removes the person who triggered an event so nobody is notified of their own action. */
export function except(ids: Iterable<string | null | undefined>, actorId: string) {
  return [...ids].filter((id) => id && id !== actorId);
}
