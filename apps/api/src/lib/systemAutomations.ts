import { and, eq, sql } from "drizzle-orm";
import { FAILED_PAYMENT_AUTOMATION_KEY, FAILED_PAYMENT_TEMPLATE_KEYS, failedPaymentAutomation, isInactive, type AutomationDef } from "@crewdesk/shared";
import { db } from "../db";
import { automations, employees, templates } from "../db/schema";
import { ensureSystemTemplates } from "./templates";

/**
 * Crewdesk's own ready-made automations. Every company gets "Failed payment": switched off, for the office to
 * read, change and switch on. It's made once; after that it's theirs to edit (it can't be deleted, only turned off).
 */
export async function ensureSystemAutomations(companyId: string) {
  const [have] = await db.select({ id: automations.id }).from(automations).where(and(eq(automations.companyId, companyId), eq(automations.systemKey, FAILED_PAYMENT_AUTOMATION_KEY)));
  if (have) return;
  await ensureSystemTemplates(companyId);
  const [tpl] = await db.select({ id: templates.id }).from(templates).where(and(eq(templates.companyId, companyId), eq(templates.systemKey, FAILED_PAYMENT_TEMPLATE_KEYS.email)));
  const [textTpl] = await db.select({ id: templates.id }).from(templates).where(and(eq(templates.companyId, companyId), eq(templates.systemKey, FAILED_PAYMENT_TEMPLATE_KEYS.text)));
  if (!tpl || !textTpl) return;
  // The to-do at the end goes to the owner until someone else is picked.
  const owners = (await db.select({ id: employees.id, status: employees.status }).from(employees).where(and(eq(employees.companyId, companyId), eq(employees.role, "owner")))).filter((p) => !isInactive(p.status));
  const { name, description, labels, enabled: _on, review, password: _pw, ...def } = failedPaymentAutomation({ emailTemplateId: tpl.id, textTemplateId: textTpl.id, employeeIds: owners.slice(0, 5).map((p) => p.id) });
  const [{ n }] = await db.select({ n: sql<number>`coalesce(max(${automations.number}), 0)::int` }).from(automations).where(eq(automations.companyId, companyId));
  // Two requests at once: the second finds it made (or its number taken) and leaves it.
  await db.insert(automations).values({ companyId, number: n + 1, kind: "sequence", name, description, labels, enabled: false, enabledAt: null, review, def: def as AutomationDef, systemKey: FAILED_PAYMENT_AUTOMATION_KEY })
    .onConflictDoNothing();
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
