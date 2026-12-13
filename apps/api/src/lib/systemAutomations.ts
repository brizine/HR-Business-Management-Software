import { and, eq, isNotNull, sql } from "drizzle-orm";
import {
  CARD_NEEDED_AUTOMATION_KEY, CARD_NEEDED_TEMPLATE_KEYS, cardNeededAutomation, FAILED_PAYMENT_AUTOMATION_KEY, FAILED_PAYMENT_TEMPLATE_KEYS, ON_MY_WAY_AUTOMATION_KEY, ON_MY_WAY_TEMPLATE_KEYS, ON_MY_WAY_TRIGGER, REVIEW_REQUEST_AUTOMATION_KEY, REVIEW_REQUEST_TEMPLATE_KEYS,
  SERVICE_DONE_AUTOMATION_KEY, SERVICE_DONE_TEMPLATE_KEYS, VISIT_REMINDER_AUTOMATION_KEY, VISIT_REMINDER_TEMPLATE_KEYS, failedPaymentAutomation, isInactive, onMyWayAutomation, reviewRequestAutomation,
  serviceDoneAutomation, visitReminderAutomation,
  type AutomationDef, type SequenceInput, type SimpleAutomationInput,
} from "@crewdesk/shared";
import { db } from "../db";
import { automations, employees, templates } from "../db/schema";
import { ensureSystemTemplates } from "./templates";

/** Every ready-made automation's key. */
export const SYSTEM_AUTOMATION_KEYS = [FAILED_PAYMENT_AUTOMATION_KEY, ON_MY_WAY_AUTOMATION_KEY, VISIT_REMINDER_AUTOMATION_KEY, SERVICE_DONE_AUTOMATION_KEY, REVIEW_REQUEST_AUTOMATION_KEY, CARD_NEEDED_AUTOMATION_KEY] as const;

/**
 * Crewdesk's own ready-made automations. Every company gets "Failed payment", "On my way", "Service reminder",
 * "Service completed", "Review request" and "Card on file needed": switched off, for the office to read, change and switch on. Each is
 * made once; after that it's theirs to edit (it can't be deleted, only turned off).
 */
export async function ensureSystemAutomations(companyId: string) {
  const have = new Set((await db.select({ key: automations.systemKey }).from(automations).where(and(eq(automations.companyId, companyId), isNotNull(automations.systemKey)))).map((r) => r.key));
  if (SYSTEM_AUTOMATION_KEYS.every((k) => have.has(k))) return;
  await ensureSystemTemplates(companyId);
  const system = new Map((await db.select({ id: templates.id, key: templates.systemKey }).from(templates).where(and(eq(templates.companyId, companyId), isNotNull(templates.systemKey)))).map((t) => [t.key!, t.id]));
  const make = async (systemKey: string, input: SequenceInput | SimpleAutomationInput) => {
    const { name, description, labels, enabled: _on, review, ...rest } = input;
    const def = rest as AutomationDef & { password?: unknown };
    delete def.password;
    const [{ n }] = await db.select({ n: sql<number>`coalesce(max(${automations.number}), 0)::int` }).from(automations).where(eq(automations.companyId, companyId));
    // Two requests at once: the second finds it made (or its number taken) and leaves it.
    await db.insert(automations).values({ companyId, number: n + 1, kind: input.kind, name, description, labels, enabled: false, enabledAt: null, review, def, systemKey }).onConflictDoNothing();
  };
  const pair = (keys: { email: string; text: string }) => { const [e, t] = [system.get(keys.email), system.get(keys.text)]; return e && t ? { emailTemplateId: e, textTemplateId: t } : null; };
  if (!have.has(FAILED_PAYMENT_AUTOMATION_KEY)) {
    const [tpl, textTpl] = [system.get(FAILED_PAYMENT_TEMPLATE_KEYS.email), system.get(FAILED_PAYMENT_TEMPLATE_KEYS.text)];
    if (tpl && textTpl) {
      // The to-do at the end goes to the owner until someone else is picked.
      const owners = (await db.select({ id: employees.id, status: employees.status }).from(employees).where(and(eq(employees.companyId, companyId), eq(employees.role, "owner")))).filter((p) => !isInactive(p.status));
      await make(FAILED_PAYMENT_AUTOMATION_KEY, failedPaymentAutomation({ emailTemplateId: tpl, textTemplateId: textTpl, employeeIds: owners.slice(0, 5).map((p) => p.id) }));
    }
  }
  if (!have.has(ON_MY_WAY_AUTOMATION_KEY)) {
    const [tpl, textTpl] = [system.get(ON_MY_WAY_TEMPLATE_KEYS.email), system.get(ON_MY_WAY_TEMPLATE_KEYS.text)];
    if (tpl && textTpl) await make(ON_MY_WAY_AUTOMATION_KEY, onMyWayAutomation({ emailTemplateId: tpl, textTemplateId: textTpl }));
  }
  if (!have.has(VISIT_REMINDER_AUTOMATION_KEY)) { const t = pair(VISIT_REMINDER_TEMPLATE_KEYS); if (t) await make(VISIT_REMINDER_AUTOMATION_KEY, visitReminderAutomation(t)); }
  if (!have.has(SERVICE_DONE_AUTOMATION_KEY)) { const t = pair(SERVICE_DONE_TEMPLATE_KEYS); if (t) await make(SERVICE_DONE_AUTOMATION_KEY, serviceDoneAutomation(t)); }
  if (!have.has(REVIEW_REQUEST_AUTOMATION_KEY)) { const t = pair(REVIEW_REQUEST_TEMPLATE_KEYS); if (t) await make(REVIEW_REQUEST_AUTOMATION_KEY, reviewRequestAutomation(t)); }
  if (!have.has(CARD_NEEDED_AUTOMATION_KEY)) { const t = pair(CARD_NEEDED_TEMPLATE_KEYS); if (t) await make(CARD_NEEDED_AUTOMATION_KEY, cardNeededAutomation(t)); }
}

/**
 * Is anything set to retry a failed payment by itself? (An automation that's on and has "Retry the Payment" in
 * it.) With Crewdesk's own one, so the "needs attention" list can say when nothing is and where to turn it on.
 */
export async function retryAutomation(companyId: string) {
  await ensureSystemAutomations(companyId);
  const rows = await db.select({ id: automations.id, name: automations.name, enabled: automations.enabled, systemKey: automations.systemKey, retries: sql<boolean>`${automations.def}::text like '%"retry_payment"%'` })
    .from(automations).where(eq(automations.companyId, companyId));
  const own = rows.find((r) => r.systemKey === FAILED_PAYMENT_AUTOMATION_KEY) ?? null;
  return { on: rows.some((r) => r.enabled && r.retries), own: own ? { id: own.id, name: own.name, enabled: own.enabled } : null };
}

/**
 * The master switch for the On my way button: is an automation that starts when a tech is on the way switched
 * on? (Crewdesk's own "On my way", or one the office made with that trigger.) While none is, techs don't see the button.
 */
export async function onMyWayOn(companyId: string): Promise<boolean> {
  const [on] = await db.select({ id: automations.id }).from(automations)
    .where(and(eq(automations.companyId, companyId), eq(automations.enabled, true), sql`${automations.def}::text like ${`%"${ON_MY_WAY_TRIGGER}"%`}`)).limit(1);
  return !!on;
}
