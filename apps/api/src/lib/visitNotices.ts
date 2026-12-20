import { and, eq } from "drizzle-orm";
import { DAY_CHANGE_TEMPLATE_KEYS, PREVISIT_MESSAGES, systemTemplate, type DayChange, type TemplateVars } from "@crewdesk/shared";
import { db } from "../db";
import { customers, templates } from "../db/schema";
import { emailTransport, isUndeliverable } from "./channels";
import { companyInfo } from "./customerMessages";
import { contactLabel, contactVars, contactsToNotify, reachContact, type NotifyContact } from "./propertyContacts";
import { ensureSystemTemplates, fillTemplateText, renderTemplateEmail, sendTemplateEmail, sendTemplateText, templateVars } from "./templates";
import { textingConfig } from "./texting";

/**
 * Telling customers about a visit the way each one asked (their Pre Visit Notification): a text,
 * an email, or a call from the office. Used when work is scheduled, moved to another day, or sent
 * back to the waiting list. A property's contacts who are ticked for service notifications (a
 * tenant, say) are told as well, each by their own form of contact.
 *
 * The words are the company's own: one email and one text template for each kind of change, under
 * Resources → Templates ("Reschedule", "Moved for the weather", "Back to the waiting list", and the other Pre Visit Notification messages).
 */

/** Who was told, and who couldn't be. `toCall` are the customers (and property contacts) the office should phone. */
export type Told = { texted: number; notTexted: number; emailed: number; notEmailed: number; toCall: string[] };
export const nobodyTold = (): Told => ({ texted: 0, notTexted: 0, emailed: 0, notEmailed: 0, toCall: [] });

/**
 * What to tell them: which change (its templates), the work order (its day, service, street and arrival
 * window fill the tags), and what only the caller knows (why it changed, the day it was on).
 */
export type VisitNotice = { change: DayChange; visitId: string; vars?: TemplateVars };

type Channel = "email" | "text";

/**
 * The Previsit notification messages Edit work orders offers, each with the company's own text wording (for the
 * preview under the menu) and the company's name to fill it in with.
 */
export async function previsitMessages(companyId: string) {
  await ensureSystemTemplates(companyId);
  const rows = await db.select({ key: templates.systemKey, body: templates.body }).from(templates).where(eq(templates.companyId, companyId));
  const own = new Map(rows.map((r) => [r.key, r.body]));
  const company = (await companyInfo(companyId)).name;
  return {
    company,
    messages: PREVISIT_MESSAGES.map((m) => ({ key: m.key, label: m.label, text: own.get(DAY_CHANGE_TEMPLATE_KEYS[m.key].text) ?? systemTemplate(DAY_CHANGE_TEMPLATE_KEYS[m.key].text)!.body })),
  };
}
type Template = { id?: string | null; subject: string | null; body: string };

/**
 * A teller for one request. `once`: a customer with several work orders hears about the first only
 * (a day moved for the weather); otherwise each work order gets its own notice.
 */
export function visitTeller(companyId: string, by: string | null, o: { once?: boolean } = {}) {
  const told = nobodyTold();
  const heard = new Set<string>();
  let texting: boolean | null = null;
  let company: Awaited<ReturnType<typeof companyInfo>> | null = null;
  const co = async () => (company ??= await companyInfo(companyId));
  const kept = new Map<string, Template>();
  let ensured = false;

  /** The company's template for this change and channel (Crewdesk's own words until they change them). */
  async function template(change: DayChange, channel: Channel): Promise<Template> {
    const key = DAY_CHANGE_TEMPLATE_KEYS[change][channel];
    const have = kept.get(key);
    if (have) return have;
    if (!ensured) { await ensureSystemTemplates(companyId); ensured = true; }
    const [row] = await db.select({ id: templates.id, subject: templates.subject, body: templates.body }).from(templates)
      .where(and(eq(templates.companyId, companyId), eq(templates.systemKey, key)));
    const own = systemTemplate(key)!;
    const t = row ?? { id: null, subject: own.subject ?? null, body: own.body };
    kept.set(key, t);
    return t;
  }

  async function email(customerId: string, n: VisitNotice) {
    const [cust] = await db.select().from(customers).where(eq(customers.id, customerId));
    const to = cust?.email?.trim();
    // A service notice (like an invoice): bulk-email unsubscribes don't stop it, but sample customers and dead addresses do.
    if (!cust || cust.companyId !== companyId || cust.sample || !to || isUndeliverable(to) || !emailTransport()) return false;
    try {
      await sendTemplateEmail({
        companyId, template: await template(n.change, "email"), to, ctx: { customerId: cust.id, visitId: n.visitId }, transactional: true, vars: n.vars,
        keep: { kind: "visit", byId: by },
      });
      return true;
    } catch {
      return false;
    }
  }

  /**
   * A property contact's copy: the work order's tags, the change's own, and the contact's name where the
   * customer's would be. Nothing else of the customer's account (a tenant isn't shown the owner's balance).
   */
  async function contactCopy(k: NotifyContact, n: VisitNotice) {
    const all = { ...(await templateVars(companyId, { visitId: n.visitId, forText: true })), ...(n.vars ?? {}) };
    const c = await co();
    const who = contactVars(k, c);
    const vars: TemplateVars = Object.fromEntries(Object.entries(all).filter(([tag]) => tag.startsWith("COMPANY_") || tag.startsWith("EVENT_") || tag in (n.vars ?? {})));
    Object.assign(vars, { CUSTOMER_FIRST_NAME: who.first_name, CUSTOMER_LAST_NAME: who.last_name, CUSTOMER_NAME: k.name });
    const [mail, text] = [await template(n.change, "email"), await template(n.change, "text")];
    const m = await renderTemplateEmail(companyId, mail, vars);
    return { subject: m.subject, body: "", text: fillTemplateText(text.body, vars), ready: { html: m.html, text: m.text } };
  }

  return {
    told,
    /** Tells one customer, by the preference given ("text", "email", "call"; anything else: nothing). */
    async tell(pref: string | null | undefined, customer: { id: string; name: string }, n: VisitNotice) {
      if (pref === "call") { if (!told.toCall.includes(customer.name)) told.toCall.push(customer.name); return; }
      if (pref !== "text" && pref !== "email") return;
      if (o.once && heard.has(customer.id)) return;
      heard.add(customer.id);
      if (pref === "email") {
        if (await email(customer.id, n)) told.emailed++; else told.notEmailed++;
        return;
      }
      texting ??= !!(await textingConfig(companyId));
      if (!texting) { told.notTexted++; return; }
      const s = await sendTemplateText({ companyId, template: await template(n.change, "text"), ctx: { customerId: customer.id, visitId: n.visitId }, by, source: "office", vars: n.vars });
      if (s.sent) told.texted++; else told.notTexted++;
    },
    /**
     * The property's contacts who get its service notifications hear the same news, whatever the
     * customer's own preference is (a landlord may want nothing while the tenant wants a text).
     */
    async tellContacts(propertyId: string | null | undefined, n: VisitNotice) {
      if (!propertyId) return;
      for (const k of await contactsToNotify(companyId, [propertyId])) {
        if (o.once && heard.has(`contact:${k.id}`)) continue;
        heard.add(`contact:${k.id}`);
        const r = await reachContact(companyId, k, await co(), await contactCopy(k, n), { by, source: "office" });
        if (r.status === "call") { const who = contactLabel(k); if (!told.toCall.includes(who)) told.toCall.push(who); }
        else if (r.channel === "text") { if (r.status === "sent") told.texted++; else told.notTexted++; }
        else if (r.channel === "email") { if (r.status === "sent") told.emailed++; else told.notEmailed++; }
      }
    },
  };
}
