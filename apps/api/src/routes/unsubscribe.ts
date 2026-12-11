import type { FastifyPluginAsync } from "fastify";
import { and, eq, like, sql } from "drizzle-orm";
import { NOTIFICATION_CATEGORY_INFO } from "@crewdesk/shared";
import { db } from "../db";
import { companies, customers, employees, notificationPreferences } from "../db/schema";
import { loadPrefs, resolvePref } from "../lib/notificationPrefs";
import { readUnsubscribeToken } from "../lib/channels";
import { readCustomerUnsubscribeToken } from "../lib/customerMessages";
import { HttpError } from "../lib/errors";

/**
 * Unsubscribe links in emails. No login needed: the signed token says who
 * and which category. Supports RFC 8058 one-click (POST from the mail client).
 */
const routes: FastifyPluginAsync = async (app) => {
  // Mail clients send one-click unsubscribes as a form post.
  app.addContentTypeParser("application/x-www-form-urlencoded", { parseAs: "string" }, (_req, body, done) => done(null, body));

  app.post<{ Querystring: { token?: string }; Body: { token?: string } | string }>("/", async (req) => {
    const token = req.query.token ?? (typeof req.body === "object" ? req.body?.token : undefined);
    const parsed = token ? readUnsubscribeToken(token) : null;
    if (!parsed || !(parsed.category in NOTIFICATION_CATEGORY_INFO)) throw new HttpError(400, "This unsubscribe link is invalid");
    const [emp] = await db.select().from(employees).where(eq(employees.id, parsed.employeeId));
    if (!emp) throw new HttpError(400, "This unsubscribe link is invalid");

    // What the group is now (their own setting, else their role's, else the standard), with email turned off.
    const prefs = await loadPrefs(emp.companyId, [emp], [parsed.category]);
    const now = resolvePref(null, parsed.category, prefs.own.get(emp.id), prefs.role.get(emp.role));
    const base = { companyId: emp.companyId, employeeId: emp.id, category: parsed.category, app: now.app, email: now.email, sms: now.sms };
    const values = { ...base, email: "never" };
    await db
      .insert(notificationPreferences)
      .values(values)
      .onConflictDoUpdate({ target: [notificationPreferences.employeeId, notificationPreferences.category], set: values });
    // Its notifications set one by one stop emailing too.
    await db.update(notificationPreferences).set({ email: "never" })
      .where(and(eq(notificationPreferences.employeeId, emp.id), like(notificationPreferences.category, `${parsed.category}.%`)));
    return { ok: true, category: parsed.category, label: NOTIFICATION_CATEGORY_INFO[parsed.category].label, email: emp.email };
  });

  /** A customer unsubscribing from emails sent to many customers (invoices and receipts still go). */
  app.post<{ Querystring: { token?: string }; Body: { token?: string } | string }>("/customer", async (req) => {
    const token = req.query.token ?? (typeof req.body === "object" ? req.body?.token : undefined);
    const id = token ? readCustomerUnsubscribeToken(token) : null;
    const [c] = id ? await db.select({ id: customers.id, email: customers.email, emailOptOutAt: customers.emailOptOutAt, company: companies.name })
      .from(customers).innerJoin(companies, eq(companies.id, customers.companyId)).where(eq(customers.id, id)) : [];
    if (!c) throw new HttpError(400, "This unsubscribe link is invalid");
    if (!c.emailOptOutAt) {
      await db.update(customers).set({ emailOptOutAt: new Date() }).where(eq(customers.id, c.id));
      // The email to a list they most recently got (in the last 60 days) is the one they unsubscribed after.
      await db.execute(sql`update customer_message_recipients set unsubscribed_at = now() where id = (
        select r.id from customer_message_recipients r where r.customer_id = ${c.id} and r.status = 'sent' and r.sent_at > now() - interval '60 days'
        order by r.sent_at desc limit 1)`).catch(() => {});
    }
    return { ok: true, company: c.company, email: c.email };
  });
};

export default routes;
