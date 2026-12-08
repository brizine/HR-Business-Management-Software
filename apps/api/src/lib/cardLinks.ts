import { and, desc, eq, gt, inArray, isNull } from "drizzle-orm";
import {
  CARD_LINK_DAYS, CARD_LINK_TEMPLATE_KEYS, billToEmail, cardExpired, customerName, formatAddress, isAutopayPreference, methodKindFor, paymentMethodLabel, pickMethod,
  type CardLinkPurpose, type PreferredPayment,
} from "@crewdesk/shared";
import { db } from "../db";
import { companies, customerPaymentMethods, customers, paymentSetupLinks, properties, templates } from "../db/schema";
import { WEB_URL, emailTransport } from "./channels";
import { recordConsent, type ConsentBy } from "./consents";
import { customerInCompany } from "./crm";
import { randomToken } from "./crypto";
import { HttpError } from "./errors";
import { autopayAgreement, billToOf, finishSetup, makeDefault, methodsFor, othersMethodIds, removeMethod, startSetup } from "./paymentMethods";
import { companyToday } from "./payRates";
import { stripeConfig } from "./stripe";

/**
 * A customer's own link for putting a card or bank account on file, with no sign-in. "autopay" also asks whether
 * to pay automatically (the office's "Set up autopay"); "card" only saves it. The same page serves both. What's
 * saved becomes the customer's default, or the property's own when the link is for a property that pays with a
 * card of its own. Automatic payments are only ever turned on by the customer pressing a button that says so,
 * with the wording they agree to beside it, and that goes on the record with their device.
 */

type Link = typeof paymentSetupLinks.$inferSelect;

const urlOf = (l: Pick<Link, "token">) => `${WEB_URL}/card/${l.token}`;

/** The property, when this customer is the one billed for it now (else the link is for the customer as a whole). */
async function ownProperty(companyId: string, customerId: string, propertyId: string | null | undefined) {
  if (!propertyId) return null;
  return (await billToOf(companyId, propertyId)) === customerId ? propertyId : null;
}

/**
 * The customer's link (and the property's, when it's for one). One that still works is kept and given 30 more
 * days, so an email sent twice carries the same link.
 */
export async function cardLinkFor(companyId: string, customerId: string, o: { purpose: CardLinkPurpose; propertyId?: string | null; by?: string | null }) {
  const propertyId = await ownProperty(companyId, customerId, o.propertyId);
  const expiresAt = new Date(Date.now() + CARD_LINK_DAYS * 86_400_000);
  const [have] = await db.select().from(paymentSetupLinks)
    .where(and(eq(paymentSetupLinks.companyId, companyId), eq(paymentSetupLinks.customerId, customerId), eq(paymentSetupLinks.purpose, o.purpose),
      propertyId ? eq(paymentSetupLinks.propertyId, propertyId) : isNull(paymentSetupLinks.propertyId), gt(paymentSetupLinks.expiresAt, new Date())))
    .orderBy(desc(paymentSetupLinks.createdAt)).limit(1);
  const [row] = have
    ? await db.update(paymentSetupLinks).set({ expiresAt }).where(eq(paymentSetupLinks.id, have.id)).returning()
    : await db.insert(paymentSetupLinks).values({ companyId, customerId, propertyId, purpose: o.purpose, token: randomToken(24), expiresAt, createdById: o.by ?? null }).returning();
  return { url: urlOf(row), expiresAt: row.expiresAt.toISOString(), propertyId };
}

async function byToken(token: string) {
  const [l] = /^[A-Za-z0-9_-]{20,64}$/.test(token) ? await db.select().from(paymentSetupLinks).where(eq(paymentSetupLinks.token, token)) : [];
  if (!l) throw new HttpError(404, "This link isn't one of ours. Check that you have all of it, or ask us for a new one");
  if (l.expiresAt < new Date()) throw new HttpError(410, "This link has expired. Ask us for a new one");
  return l;
}

/** Where things stand for a link: who it's for, what's on file for it, and whether automatic payments are on. */
async function stateOf(l: Link) {
  const [c] = await db.select().from(customers).where(and(eq(customers.id, l.customerId), eq(customers.companyId, l.companyId)));
  if (!c) throw new HttpError(404, "This link isn't one of ours. Ask us for a new one");
  const propertyId = await ownProperty(l.companyId, l.customerId, l.propertyId);
  const [p] = propertyId ? await db.select().from(properties).where(and(eq(properties.id, propertyId), eq(properties.companyId, l.companyId))) : [];
  const methods = await methodsFor(l.customerId);
  const today = await companyToday(l.companyId);
  // A property that pays with a card of its own (or whose invoices go to its own email) keeps its own.
  const ownCard = !!p && (!!p.paymentMethodId || !!p.billingEmail);
  // Its own way of paying, when it has one; else the customer's.
  const ownPref = !!p?.preferredPayment;
  const preferred = (p?.preferredPayment ?? c.preferredPayment ?? "autopay") as PreferredPayment;
  // What a charge would go on: of the kind they pay with, else whatever is there. A property with its own only has
  // that one; the customer's are theirs less what's someone else's (a tenant's, on a property billed to its own email).
  const others = ownCard ? null : await othersMethodIds(l.companyId, methods.map((m) => m.id));
  const own = ownCard ? methods.filter((m) => m.id === p!.paymentMethodId) : methods.filter((m) => !others!.has(m.id));
  const current = pickMethod(own, { kind: methodKindFor(preferred), propertyMethodId: p?.paymentMethodId }) ?? pickMethod(own, { kind: null, propertyMethodId: p?.paymentMethodId });
  const problem = !current ? null : cardExpired(current, today) ? ("expired" as const) : current.lastFailedAt ? ("failed" as const) : null;
  // Running now: they're set to pay automatically and there's something to charge.
  const autopayOn = isAutopayPreference(preferred) && !!current;
  // The page asks about automatic payments on a "set up autopay" link, and on any link when saving a card would
  // start them by itself (the account is set to autopay with nothing on file yet): nobody is put on autopay unasked.
  const asks = !autopayOn && (l.purpose !== "card" || isAutopayPreference(preferred));
  // A property that pays its own way has automatic payments set on it, not on its customer (who may have other properties).
  return { c, p: p ?? null, ownCard, atProperty: !!p && (ownCard || ownPref), preferred, current, problem, autopayOn, asks };
}
type State = Awaited<ReturnType<typeof stateOf>>;

/** What the customer's page shows: the company, their name, what's on file (by its label only) and the words they'd agree to. */
export async function cardLinkView(token: string) {
  const l = await byToken(token);
  const s = await stateOf(l);
  const [co] = await db.select().from(companies).where(eq(companies.id, l.companyId));
  const cfg = await stripeConfig(l.companyId);
  return {
    company: { id: co.id, name: co.name, phone: co.phone, email: co.email, website: co.website, hasLogo: !!co.logoKey, isTest: !!co.testOfCompanyId, canText: !!co.texting },
    payments: cfg ? { enabled: true as const, testMode: cfg.mode === "test" } : { enabled: false as const },
    purpose: (l.purpose === "card" ? "card" : "autopay") as CardLinkPurpose,
    customerName: customerName(s.c),
    // Named when the card is for one property only.
    property: s.ownCard && s.p ? formatAddress(s.p) || s.p.name || null : null,
    onFile: s.current ? { label: paymentMethodLabel(s.current), type: s.current.type === "ach" ? ("ach" as const) : ("card" as const), problem: s.problem } : null,
    autopay: { on: s.autopayOn, ask: s.asks, wording: await autopayAgreement(l.companyId) },
    expiresAt: l.expiresAt.toISOString(),
  };
}

/** Stripe's form, to save a card or bank account. The setup carries the link, so it's saved by this page and not behind its back. */
export async function startCardLink(token: string) {
  const l = await byToken(token);
  return startSetup(l.companyId, l.customerId, "customer", { crewdeskCardLink: l.id });
}

/**
 * The new one is what's used from now on: this property's own, or the customer's default. On a property billed to
 * someone else (a tenant), it's theirs alone: never the customer's default, and the one it replaces is taken off
 * file so it can't end up paying for the customer's other properties.
 */
async function place(l: Link, s: State, methodId: string) {
  if (!s.ownCard || !s.p) return void (await makeDefault(l.companyId, l.customerId, methodId));
  const was = s.p.paymentMethodId;
  await db.update(properties).set({ paymentMethodId: methodId, updatedAt: new Date() }).where(eq(properties.id, s.p.id));
  if (!s.p.billingEmail?.trim()) return;
  await db.update(customerPaymentMethods).set({ isDefault: false }).where(eq(customerPaymentMethods.id, methodId));
  if (!was || was === methodId) return;
  const [shared] = await db.select({ id: properties.id }).from(properties).where(and(eq(properties.companyId, l.companyId), eq(properties.paymentMethodId, was))).limit(1);
  if (!shared) await removeMethod(l.companyId, l.customerId, was).catch(() => undefined);
}

/** How they pay from now on: on the property when it pays its own way, else on the customer. */
async function setPreferred(l: Link, s: State, pref: PreferredPayment) {
  if (s.atProperty && s.p) await db.update(properties).set({ preferredPayment: pref, updatedAt: new Date() }).where(eq(properties.id, s.p.id));
  else await db.update(customers).set({ preferredPayment: pref, autopay: isAutopayPreference(pref), updatedAt: new Date() }).where(eq(customers.id, l.customerId));
}

/**
 * Their answer about automatic payments, kept as proof with their device: on (charging a card, or a bank account by
 * ACH), with the words they agreed to; or off, when they chose to save without them.
 */
async function answerAutopay(l: Link, s: State, on: boolean, kind: "card" | "ach", label: string | null, by: ConsentBy) {
  await setPreferred(l, s, on ? (kind === "ach" ? "autopay_ach" : "autopay") : kind);
  await recordConsent({ companyId: l.companyId, customerId: l.customerId, propertyId: s.atProperty && s.p ? s.p.id : null, kind: "autopay", granted: on, by, method: label, wording: on ? await autopayAgreement(l.companyId) : null });
}

/**
 * After Stripe's form: the new card or bank account is the one that's used from now on (the customer's default,
 * or this property's own). `autopay` is the button they pressed where the page asked: "Save and pay
 * automatically", or "Save without automatic payments" (which also takes an account that was set to autopay off
 * it, so nothing is charged that they didn't agree to). When automatic payments were already running they carry
 * on, with the new one. A bank account that still has to be confirmed isn't saved yet: their answer is kept, and
 * Stripe tells us when it's confirmed (see `cardLinkSetupConfirmed`). Each setup is finished once; asking again
 * changes nothing.
 */
export async function finishCardLink(token: string, setupIntentId: string, autopay: boolean, device: { ip: string | null; userAgent: string | null }) {
  const l = await byToken(token);
  // Where things stood before this one is saved.
  const before = await stateOf(l);
  const done = await finishSetup(l.companyId, setupIntentId, l.customerId);
  const out = async (autopayWhenConfirmed = false) => ({ saved: !!done.method, status: done.status, autopayWhenConfirmed, ...(await cardLinkView(token)) });
  if (l.lastSetupId === setupIntentId) return out(!done.method && !!l.autopayWhenConfirmed);
  const by: ConsentBy = { source: "card_link", ...device };
  // Automatic payments from this one: they were running already, or the page asked and they pressed the button for it.
  const yes = before.autopayOn || (before.asks && autopay);
  // They were asked and chose not to, on an account that was set to autopay: it comes off it.
  const no = !yes && before.asks && isAutopayPreference(before.preferred);
  if (!done.method) {
    // Waiting on the bank (a small deposit to confirm), or it didn't go through.
    if (done.status !== "requires_action" && done.status !== "processing") return out();
    // What they agreed to is on the record now, with their device; how they pay changes when the account is confirmed
    // (until then, automatic payments that were running stay on what's on file). A "no" holds from now.
    if (yes) await recordConsent({ companyId: l.companyId, customerId: l.customerId, propertyId: before.atProperty && before.p ? before.p.id : null, kind: "autopay", granted: true, by, method: "A bank account, once it's confirmed", wording: await autopayAgreement(l.companyId) });
    else if (no) await answerAutopay(l, before, false, "ach", null, by);
    await db.update(paymentSetupLinks).set({ lastSetupId: setupIntentId, autopayWhenConfirmed: yes }).where(eq(paymentSetupLinks.id, l.id));
    return out(yes);
  }
  const m = done.method;
  await place(l, before, m.id);
  const kind = m.type === "ach" ? "ach" : "card";
  if (yes || no) await answerAutopay(l, before, yes, kind, m.label, by);
  // Charged by the office from what's on file: the kind follows what's on file now.
  else if (methodKindFor(before.preferred) && methodKindFor(before.preferred) !== kind) await setPreferred(l, before, kind);
  await db.update(paymentSetupLinks).set({ lastSetupId: setupIntentId, autopayWhenConfirmed: null, usedAt: new Date() }).where(eq(paymentSetupLinks.id, l.id));
  return out();
}

/**
 * From Stripe, when a setup started on a link's page goes through. The page saves it itself with the customer's
 * answer, so there's nothing to do here unless the page already finished it as "waiting": a bank account they had to
 * confirm, days later. That one is saved now, put where the link says, and automatic payments use it if that's what
 * they pressed. Anything else is left for the page: a card is never on file, or charged, before their answer about
 * automatic payments is.
 */
export async function cardLinkSetupConfirmed(companyId: string, setupIntentId: string, linkId: string) {
  const [l] = await db.select().from(paymentSetupLinks).where(and(eq(paymentSetupLinks.id, linkId), eq(paymentSetupLinks.companyId, companyId)));
  if (!l || l.lastSetupId !== setupIntentId) return;
  const had = new Set((await methodsFor(l.customerId)).map((m) => m.id));
  const before = await stateOf(l);
  const done = await finishSetup(companyId, setupIntentId, l.customerId);
  if (!done.method || had.has(done.method.id)) return;
  await place(l, before, done.method.id);
  const kind = done.method.type === "ach" ? "ach" : "card";
  if (l.autopayWhenConfirmed) await setPreferred(l, before, kind === "ach" ? "autopay_ach" : "autopay");
  else if (!isAutopayPreference(before.preferred) && methodKindFor(before.preferred) && methodKindFor(before.preferred) !== kind) await setPreferred(l, before, kind);
  await db.update(paymentSetupLinks).set({ autopayWhenConfirmed: null, usedAt: new Date() }).where(eq(paymentSetupLinks.id, l.id));
}

/** "Pay automatically" with what's already on file (no new card): only from a set up autopay link, and only when that one still works. */
export async function autopayFromLink(token: string, device: { ip: string | null; userAgent: string | null }) {
  const l = await byToken(token);
  if (l.purpose === "card") throw new HttpError(400, "This link is for adding a card or bank account");
  const s = await stateOf(l);
  if (!s.current) throw new HttpError(400, "Add a card or bank account first");
  if (s.problem) throw new HttpError(400, s.problem === "expired" ? "The card on file has expired. Add another one first" : "The last charge to what's on file didn't go through. Add another card or bank account first");
  if (!s.autopayOn) {
    await answerAutopay(l, s, true, s.current.type === "ach" ? "ach" : "card", paymentMethodLabel(s.current), { source: "card_link", ...device });
    await db.update(paymentSetupLinks).set({ usedAt: new Date() }).where(eq(paymentSetupLinks.id, l.id));
  }
  return cardLinkView(token);
}

/**
 * From the office: makes the link and, if asked, emails and/or texts it. A text that can't go (no mobile number,
 * they replied STOP, texting not connected) is reported, not an error: the link is still there to copy.
 */
export async function sendCardLink(companyId: string, customerId: string, o: { purpose: CardLinkPurpose; propertyId?: string | null; via: ("email" | "text")[]; emailTo?: string | null; textTo?: string | null; message?: string | null }, by: string | null) {
  const c = await customerInCompany(db, companyId, customerId);
  if (!(await stripeConfig(companyId))) throw new HttpError(400, "Online payments aren't set up yet (Settings → Integrations → Stripe), so there's nowhere for the link to take them");
  if (o.propertyId && !(await ownProperty(companyId, customerId, o.propertyId))) throw new HttpError(400, "That property isn't billed to this customer");
  // Where its invoices go: the property's bill to email, else the customer's.
  const [prop] = o.propertyId ? await db.select({ billingEmail: properties.billingEmail }).from(properties).where(and(eq(properties.id, o.propertyId), eq(properties.companyId, companyId))) : [];
  const emailTo = o.via.includes("email") ? o.emailTo?.trim() || billToEmail(c, prop) : null;
  if (o.via.includes("email")) {
    if (!emailTo) throw new HttpError(400, "This customer has no email address. Enter where to send it, text it, or copy the link");
    if (!emailTransport()) throw new HttpError(400, "Email isn't set up on this server yet. Text it, or copy the link");
  }
  const link = await cardLinkFor(companyId, customerId, { purpose: o.purpose, propertyId: o.propertyId, by });
  const { ensureSystemTemplates, sendTemplateEmail, sendTemplateText } = await import("./templates");
  await ensureSystemTemplates(companyId);
  const keys = CARD_LINK_TEMPLATE_KEYS[o.purpose];
  const rows = await db.select().from(templates).where(and(eq(templates.companyId, companyId), inArray(templates.systemKey, [keys.email, keys.text])));
  const tpls = { email: rows.find((t) => t.systemKey === keys.email)!, text: rows.find((t) => t.systemKey === keys.text)! };
  const vars = { AUTOPAY_SETUP_LINK: link.url, CLIENT_PORTAL_ADD_CREDIT_CARD_LINK: link.url };
  const what = o.purpose === "card" ? "Link to add a card" : "Link to set up autopay";
  let emailed: string | null = null, texted: string | null = null, textError: string | null = null;
  if (emailTo) {
    await sendTemplateEmail({ companyId, template: tpls.email, to: emailTo, ctx: { customerId, message: o.message ?? undefined }, transactional: true, vars, keep: { kind: "card-link", byId: by, label: what } });
    emailed = emailTo;
  }
  if (o.via.includes("text")) {
    const r = await sendTemplateText({ companyId, template: tpls.text, ctx: { customerId }, by, to: o.textTo?.trim() || null, vars });
    if (r.sent) texted = r.phone ?? null;
    else textError = r.skipped ?? r.error ?? "The text didn't go";
  }
  return { url: link.url, expiresAt: link.expiresAt, emailed, texted, textError };
}
