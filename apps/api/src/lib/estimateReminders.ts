import { and, eq, gte, isNotNull, sql } from "drizzle-orm";
import { DEFAULT_ESTIMATE_REMINDERS, estimateNumber, estimateReminderDue, systemTemplate } from "@crewdesk/shared";
import { db } from "../db";
import { companies, customers, estimates, notificationLog } from "../db/schema";
import { emailTransport } from "./channels";
import { messageTemplates, sendTemplateEmail, sendTemplateText } from "./templates";
import { notify, staffWithRole } from "./notify";
import { localParts } from "./tz";

/**
 * Reminders for estimates nobody has answered (Settings → Company Defaults → Estimates): once a day, for each
 * company that turned them on, each pending estimate that's due one gets it, the way(s) it was last sent, with the
 * Estimate reminders templates. Never one past its good-until date, nor for one sent more than 120 days ago (so
 * turning reminders on doesn't wake up old ones), nor a sample customer's outside a test company.
 */
export async function runEstimateReminders(now = new Date()) {
  const cos = await db.select({ id: companies.id, tz: companies.timezone, billing: companies.billing, testOf: companies.testOfCompanyId }).from(companies)
    .where(sql`(${companies.billing}->'estimateReminders'->>'enabled')::boolean is true`);
  let total = 0;
  for (const co of cos) {
    const settings = { ...DEFAULT_ESTIMATE_REMINDERS, ...(co.billing?.estimateReminders ?? {}) };
    if (!settings.enabled) continue;
    const today = localParts(now, co.tz ?? "America/Chicago").date;
    const since = new Date(now.getTime() - 120 * 86_400_000);
    const rows = await db.select({ e: estimates, sample: customers.sample }).from(estimates).innerJoin(customers, eq(customers.id, estimates.customerId))
      .where(and(eq(estimates.companyId, co.id), eq(estimates.status, "sent"), isNotNull(estimates.token), isNotNull(estimates.sentAt), gte(estimates.sentAt, since),
        sql`(${estimates.validUntil} is null or ${estimates.validUntil} >= ${today}::date)`, sql`${estimates.remindersSent} < ${settings.max}`));
    const chosen = await messageTemplates(co.id, "estimate_reminder");
    const emailTpl = chosen.email ?? { id: null, subject: systemTemplate("estimate_reminder_email")!.subject!, body: systemTemplate("estimate_reminder_email")!.body };
    const textTpl = chosen.text ?? { body: systemTemplate("estimate_reminder_text")!.body };
    const sent: string[] = [], sentIds: string[] = [], problems: string[] = [];
    for (const { e, sample } of rows) {
      if (sample && !co.testOf) continue;
      const sentOn = localParts(e.sentAt!, co.tz ?? "America/Chicago").date;
      if (!estimateReminderDue(settings, { sentOn, sent: e.remindersSent, lastOn: e.lastRemindedOn, today })) continue;
      const via = e.sentVia ?? (e.emailedTo ? ["email"] : []);
      const byEmail = via.includes("email") && !!e.emailedTo && !!emailTransport(), byText = via.includes("text") && !!e.textedTo;
      if (!byEmail && !byText) continue;
      // Once each, even if two servers run the check.
      const [first] = await db.insert(notificationLog).values({ companyId: co.id, key: `estimate-reminder:${e.id}:${e.remindersSent + 1}` }).onConflictDoNothing().returning();
      if (!first) continue;
      let went = false;
      if (byEmail) {
        try { await sendTemplateEmail({ companyId: co.id, template: emailTpl, to: e.emailedTo!, ctx: { estimateId: e.id }, transactional: true, keep: { kind: "estimate-reminder" } }); went = true; }
        catch (err) { problems.push(`${estimateNumber(e.number)}: ${(err as Error).message}`); }
      }
      if (byText) {
        const r = await sendTemplateText({ companyId: co.id, template: textTpl, ctx: { estimateId: e.id }, by: null, source: "automation", to: e.textedTo, service: true }).catch((err) => ({ sent: false, error: (err as Error).message, skipped: undefined }));
        if (r.sent) went = true;
        else problems.push(`${estimateNumber(e.number)} text: ${("error" in r && r.error) || r.skipped || "not sent"}`);
      }
      if (!went) continue;
      await db.update(estimates).set({ remindersSent: e.remindersSent + 1, lastRemindedOn: today }).where(eq(estimates.id, e.id));
      sent.push(estimateNumber(e.number));
      sentIds.push(e.id);
    }
    total += sent.length;
    if (sent.length || problems.length) {
      notify(co.id, await staffWithRole(co.id, "manager", "customers"), {
        kind: "estimates.reminders",
        title: sent.length ? `Reminded ${sent.length} customer${sent.length === 1 ? "" : "s"} about their estimate${sent.length === 1 ? "" : "s"}` : "Some estimate reminders didn't go",
        body: [sent.length ? sent.slice(0, 8).join(", ") + (sent.length > 8 ? ", …" : "") : null, problems.length ? `Not sent: ${problems.slice(0, 4).join("; ")}` : null].filter(Boolean).join(". "),
        ...(sentIds.length === 1 ? { link: { screen: "estimate" as const, id: sentIds[0] } } : {}),
      });
    }
  }
  return total;
}
