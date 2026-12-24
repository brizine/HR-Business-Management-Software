import type { FastifyInstance, FastifyPluginAsync, FastifyReply, FastifyRequest } from "fastify";
import { randomInt } from "node:crypto";
import { and, asc, desc, eq, gt, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import { NOTIFY_BEFORE, PORTAL_CODE_MINUTES, PORTAL_MESSAGES_A_DAY, PORTAL_MESSAGE_TOPICS, PORTAL_REQUESTS_A_DAY, PORTAL_REQUEST_PHOTOS, PORTAL_TEXT_CODES_A_DAY, WEBSITE_SERVICES, autopayWording, customerName, normalizePhone, formatAddress, formatPhone, invoiceBalance, invoicePageWords, invoicePhoneWords, isAutopayPreference, isInactive, isOverdue, portalMessageSchema, portalMessageSubject, portalRequestSchema, portalRequestStateWords, propertyAccessSchema, signInCodeText, textOffersWording, textServiceWording, textingChoices, toE164, websiteKindWords } from "@crewdesk/shared";
import { db } from "../db";
import { billingSettings } from "../lib/invoices";
import { invoiceLayoutFor } from "../lib/invoiceLayouts";
import { companies, creditApplications, customerContacts, customerCredits, customerNotes, customerPaymentMethods, customerTexts, customers, employees, estimates, invoiceLines, invoicePayments, invoices, paymentRefunds, portalCodes, prepayments, properties, propertyAssignments, websiteRequests } from "../db/schema";
import { billToOf, finishSetup, makeDefault, methodView, offeredMethods, offeredView, removeMethod, setAutopay, setPropertyPayment, startSetup } from "../lib/paymentMethods";
import { authenticate, requireRole, WEB_CLIENT_HEADER, type AuthUser } from "../lib/auth";
import { HttpError, parse } from "../lib/errors";
import { WEB_URL, sendSystemEmail } from "../lib/channels";
import { randomToken, sha256 } from "../lib/crypto";
import { companyToday } from "../lib/payRates";
import { portalAgreements } from "../lib/levelBilling";
import { invoicePdf } from "../lib/invoicePdf";
import { queueBillingSync, syncCustomer, REVERSED_REASON } from "../lib/billingSync";
import { MAX_INVOICES_PER_PAYMENT, recordPaymentIntent, startAccountPayment, startInvoicePayment, startPrepaymentPayment, stripeConfig, type SaveChoice } from "../lib/stripe";
import { deviceOf } from "../lib/consents";
import { offersFollowNumber, sendSignInCode, setTextOffers, setTextService, textNumberFor, textServiceWordingFor } from "../lib/texting";
import { cashLeft, nextPrepaymentNumber } from "../lib/prepayments";
import { prepaymentView } from "./prepayments";
import { companyForPdf, pdfInvoice, sendPdf } from "./invoices";
import { statementFile } from "../lib/statements";
import { nextService, portalPlaces, portalServices, portalVisit, servicesOnly } from "../lib/portalServices";
import { summaryPhoto, visitSummary } from "../lib/serviceSummary";
import { acceptOffer, offersFor } from "../lib/portalOffers";
import { keepPortalMessage, portalMessages, portalMessagesToday } from "../lib/emailReplies";
import { sendStored } from "../lib/attachments";
import { receiptFile } from "../lib/receiptPdf";
import { notify, staffWithRole } from "../lib/notify";
import { addRequestPhoto, lastServiceAt, priceAt, requestOptions, requestState, requestableServices, straightToWaitlist, workOrderFromRequest } from "../lib/portalRequests";
import { tripChargeCents } from "../lib/mapCodes";
import { serviceTypes, visits } from "../db/schema";

/**
 * The customer portal: customers sign in with a code emailed to the address on their account (no
 * password), see their invoices and balance, download PDFs, and pay by card or bank account. Staff
 * can open it read-only for one customer ("View as customer").
 *
 * Also the pay link in invoice emails (/pay/<token>): one invoice, no sign-in, for 30 days.
 */

export const PORTAL_COOKIE = "crewdesk_portal";
const PORTAL_DAYS = 30;
const STAFF_VIEW_MINUTES = 60;
const CODE_MINUTES = PORTAL_CODE_MINUTES;
const MAX_TRIES = 5;

const limited = { config: { rateLimit: { max: Number(process.env.AUTH_RATE_LIMIT ?? 20), timeWindow: "15 minutes" } } };
const uuidRe = /^[0-9a-f-]{36}$/i;
const emailSchema = z.string().trim().toLowerCase().email("Enter the email address we send your invoices to").max(200);
/** A mobile number as it's typed, kept as +1XXXXXXXXXX. */
const phoneSchema = z.string().trim().max(40).transform((s, ctx) => { const n = toE164(s); if (!n) { ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Enter your 10-digit mobile number" }); return z.NEVER; } return n; });
const codeHash = (companyId: string, email: string, code: string) => sha256(`portal-code:${companyId}:${email}:${code}`);
const esc = (t: string) => t.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The company a customer is signing in to: the one named, or the only real company on this server. */
async function portalCompany(companyId?: string | null) {
  if (companyId) {
    if (!uuidRe.test(companyId)) throw new HttpError(404, "Not found");
    const [c] = await db.select().from(companies).where(eq(companies.id, companyId));
    if (!c) throw new HttpError(404, "Not found");
    return c;
  }
  const real = await db.select().from(companies).where(isNull(companies.testOfCompanyId)).limit(2);
  if (real.length !== 1) throw new HttpError(400, "Please use the sign-in link from your invoice email");
  return real[0];
}

/** Customers this email may see: the account's own email, or a contact set to get its invoices. */
async function customerIdsFor(companyId: string, email: string) {
  const direct = await db.select({ id: customers.id }).from(customers)
    .where(and(eq(customers.companyId, companyId), sql`lower(${customers.email}) = ${email}`));
  const contacts = await db.select({ id: customerContacts.customerId }).from(customerContacts)
    .where(and(eq(customerContacts.companyId, companyId), eq(customerContacts.getsInvoices, true), sql`lower(${customerContacts.email}) = ${email}`));
  return [...new Set([...direct, ...contacts].map((r) => r.id))];
}

const digits10 = (col: unknown) => sql`right(regexp_replace(coalesce(${col}, ''), '\\D', '', 'g'), 10)`;
/** Customers this mobile number may see: the ones it's on, as their phone or their other phone. */
async function customerIdsForPhone(companyId: string, e164: string) {
  const ten = e164.replace(/\D/g, "").slice(-10);
  if (ten.length < 10) return [];
  const rows = await db.select({ id: customers.id }).from(customers)
    .where(and(eq(customers.companyId, companyId), or(sql`${digits10(customers.phone)} = ${ten}`, sql`${digits10(customers.altPhone)} = ${ten}`))).orderBy(asc(customers.number));
  return rows.map((r) => r.id);
}

/** Whether customers can have their sign-in code by text: texting is connected and the office turned it on. */
const textSignIn = (c: Pick<typeof companies.$inferSelect, "texting" | "textingKey" | "textingOptions">) => !!(c.texting && c.textingKey) && textingChoices(c.textingOptions).portalCodes === true;

/** email: the address they signed in with ("" when it was a code by text, and then `phone` is that number). */
interface Viewer { companyId: string; email: string; phone: string | null; customerIds: string[]; staff: string | null }
/** Who is signed in, as the pages are told. */
const signedInAs = (v: Viewer) => ({ email: v.email, phone: v.phone ? formatPhone(v.phone) : null, staff: !!v.staff });

function setPortalCookie(reply: FastifyReply, token: string, maxAge: number) {
  reply.setCookie(PORTAL_COOKIE, token, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge });
}

function signIn(app: FastifyInstance, reply: FastifyReply, companyId: string, who: { email: string } | { phone: string }) {
  const claims = "phone" in who ? { sub: who.phone, phone: who.phone } : { sub: who.email };
  const token = app.jwt.sign({ ...claims, companyId, role: "employee", purpose: "portal" }, { expiresIn: `${PORTAL_DAYS}d` });
  setPortalCookie(reply, token, PORTAL_DAYS * 86400);
}

/** Who is looking at the portal (a customer, or staff viewing as one), from the portal cookie. */
async function viewer(app: FastifyInstance, req: FastifyRequest): Promise<Viewer> {
  const raw = req.cookies[PORTAL_COOKIE];
  if (!raw) throw new HttpError(401, "Please sign in");
  let claims: AuthUser;
  try { claims = app.jwt.verify<AuthUser>(raw); } catch { throw new HttpError(401, "Please sign in again"); }
  if (claims.purpose !== "portal" || !claims.companyId) throw new HttpError(401, "Please sign in");
  // A form on another site can't add this header, so changes only come from the portal itself.
  if (!["GET", "HEAD"].includes(req.method) && req.headers[WEB_CLIENT_HEADER] !== "web") throw new HttpError(403, "Request blocked: missing the Crewdesk client header");
  if (claims.staff) {
    const [e] = await db.select().from(employees).where(eq(employees.id, claims.staff));
    if (!e || e.companyId !== claims.companyId || isInactive(e.status)) throw new HttpError(401, "Please open the portal again from Crewdesk");
    const [c] = await db.select({ id: customers.id }).from(customers).where(and(eq(customers.id, claims.cust ?? ""), eq(customers.companyId, claims.companyId)));
    if (!c) throw new HttpError(404, "That customer no longer exists");
    return { companyId: claims.companyId, email: claims.sub, phone: null, customerIds: [c.id], staff: e.id };
  }
  // Signed in with a code by text: the accounts that number is on.
  if (claims.phone) {
    const mine = await customerIdsForPhone(claims.companyId, claims.phone);
    if (!mine.length) throw new HttpError(401, "We can't find an account with this mobile number any more. Please call the office.");
    return { companyId: claims.companyId, email: "", phone: claims.phone, customerIds: mine, staff: null };
  }
  const ids = await customerIdsFor(claims.companyId, claims.sub);
  if (!ids.length) throw new HttpError(401, "We can't find an account with this email any more. Please call the office.");
  return { companyId: claims.companyId, email: claims.sub, phone: null, customerIds: ids, staff: null };
}

/** "Save for next time" on a pay form, with the automatic payments box beside it and the device it was ticked on. */
function saveChoice(req: FastifyRequest, source: "portal" | "pay_link"): SaveChoice {
  const b = (req.body ?? {}) as { save?: unknown; autopay?: unknown; methodId?: unknown };
  // methodId: pay with a saved card or bank account the page offered (nothing new is saved then).
  const methodId = typeof b.methodId === "string" && uuidRe.test(b.methodId) ? b.methodId : undefined;
  return { save: !methodId && !!b.save, autopay: typeof b.autopay === "boolean" ? b.autopay : undefined, by: { source, ...deviceOf(req) }, methodId };
}

/** Changing the email address needs the old one: someone who signed in with a code by text hasn't shown they have it. */
function emailSignIn(v: Viewer) {
  if (v.phone) throw new HttpError(400, "To change your email address, sign in with your email first. Or call us and we'll change it for you.");
}

function noStaff(v: Viewer, what: string) {
  if (v.staff) throw new HttpError(403, `You're viewing as the customer, so you can't ${what} here. The customer can, from their own sign-in.`);
}

/**
 * A resident (a tenant) who pays for nothing is here for services only: no balance, card or payment is shown to
 * them, and none is taken from them.
 */
async function payer(v: Viewer, customerId: string) {
  if ((await servicesOnly(v.companyId, [customerId])).has(customerId)) throw new HttpError(403, "This sign-in shows the services at your address. Billing is handled by whoever pays for the property.");
}

const changeHash = (companyId: string, from: string, to: string, code: string) => sha256(`portal-email-change:${companyId}:${from}:${to}:${code}`);
/** "j•••@example.com": enough to recognise an address without printing it in an email to another one. */
const maskEmail = (e: string) => e.replace(/^(.).*(@.*)$/, "$1•••$2");

/** A prepayment the viewer may see. */
async function viewerPrepayment(v: Viewer, id: string) {
  if (!uuidRe.test(id)) throw new HttpError(404, "Prepayment not found");
  const [p] = await db.select().from(prepayments).where(and(eq(prepayments.id, id), eq(prepayments.companyId, v.companyId), inArray(prepayments.customerId, v.customerIds)));
  if (!p || p.status === "void") throw new HttpError(404, "Prepayment not found");
  return p;
}

/** An invoice the viewer may see (sent, partial, paid or void; never a draft). */
async function viewerInvoice(v: Viewer, id: string) {
  if (!uuidRe.test(id)) throw new HttpError(404, "Invoice not found");
  const [inv] = await db.select().from(invoices)
    .where(and(eq(invoices.id, id), eq(invoices.companyId, v.companyId), inArray(invoices.customerId, v.customerIds), ne(invoices.status, "draft")));
  if (!inv) throw new HttpError(404, "Invoice not found");
  return inv;
}

async function companyInfo(companyId: string) {
  const [c] = await db.select().from(companies).where(eq(companies.id, companyId));
  const stripe = await stripeConfig(companyId);
  return {
    company: { id: c.id, name: c.name, phone: c.phone, email: c.email, website: c.website, hasLogo: !!c.logoKey, isTest: !!c.testOfCompanyId, canText: !!c.texting },
    // autopayWording: the words a customer agrees to for automatic payments, shown wherever they can turn them on.
    // payWord: the pay buttons' word, from the invoice layout ("Pay $120.00").
    payments: stripe ? { enabled: true, publishableKey: stripe.publishableKey, testMode: stripe.mode === "test", autopayWording: autopayWording(c.name), payWord: (await invoiceLayoutFor(companyId)).web.payLabel || "Pay" } : { enabled: false as const },
    // Offers by text: asked in the portal only when texting is connected, the company holds offers to customers who
    // agreed to them, and the office turned the question on. Otherwise offers go to everyone and nothing is asked.
    // A sign-in code by text, beside the one by email, when the office turned that on.
    signIn: { text: textSignIn(c) },
    texts: { askOffers: !!(c.texting && c.textingKey) && textingChoices(c.textingOptions).offersNeedAgreement === true && textingChoices(c.textingOptions).offersInPortal === true, offersWording: textOffersWording(c.name), serviceWording: textServiceWording(c.name) },
  };
}

/** One invoice for the portal or a pay link: lines, payments made, and what's left to pay. */
async function invoiceDetail(companyId: string, inv: typeof invoices.$inferSelect) {
  const [cust] = await db.select().from(customers).where(eq(customers.id, inv.customerId));
  const [prop] = inv.propertyId ? await db.select().from(properties).where(eq(properties.id, inv.propertyId)) : [];
  const lines = await db.select().from(invoiceLines).where(eq(invoiceLines.invoiceId, inv.id)).orderBy(asc(invoiceLines.sortOrder));
  const pays = await db.select().from(invoicePayments).where(and(eq(invoicePayments.invoiceId, inv.id), inArray(invoicePayments.status, ["completed", "pending"])))
    .orderBy(asc(invoicePayments.createdAt));
  const pendingCents = pays.filter((p) => p.status === "pending").reduce((s, p) => s + p.amountCents, 0);
  const credits = await db.select({ id: creditApplications.id, number: customerCredits.number, description: customerCredits.description, amountCents: creditApplications.amountCents })
    .from(creditApplications).innerJoin(customerCredits, eq(customerCredits.id, creditApplications.creditId))
    .where(and(eq(creditApplications.invoiceId, inv.id), isNull(creditApplications.removedAt))).orderBy(asc(creditApplications.createdAt));
  const refunds = await db.select().from(paymentRefunds).where(and(eq(paymentRefunds.invoiceId, inv.id), inArray(paymentRefunds.status, ["pending", "requires_action", "succeeded"]), sql`${paymentRefunds.reason} is distinct from ${REVERSED_REASON}`))
    .orderBy(asc(paymentRefunds.createdAt));
  const today = await companyToday(companyId);
  const layout = await invoiceLayoutFor(companyId);
  return {
    id: inv.id, number: inv.number, status: inv.status, issueDate: inv.issueDate, dueDate: inv.dueDate, poNumber: inv.poNumber, notes: inv.notes,
    subtotalCents: inv.subtotalCents, discountCents: inv.discountCents, taxCents: inv.taxCents, taxName: (await billingSettings(companyId)).taxName,
    totalCents: inv.totalCents, paidCents: inv.paidCents, creditedCents: inv.creditedCents, balanceCents: inv.status === "void" ? 0 : invoiceBalance(inv), pendingCents, overdue: isOverdue(inv, today),
    credits: credits.map((c) => ({ id: c.id, number: c.number, description: c.description, amountCents: c.amountCents })),
    // autopay: whether automatic payments are on for them now (where the pay form's box starts).
    customer: { id: cust.id, number: cust.number, name: customerName(cust), autopay: cust.autopay && isAutopayPreference(cust.preferredPayment) },
    serviceAddress: prop ? formatAddress(prop) : null,
    lines: lines.map((l) => ({ description: l.description, quantity: l.quantity, unitPriceCents: l.unitPriceCents, amountCents: l.amountCents, taxRate: l.taxRate, serviceDate: l.serviceDate })),
    payments: pays.map((p) => ({ id: p.id, amountCents: p.amountCents, refundedCents: p.refundedCents, method: p.method, methodDetail: p.methodDetail, receivedOn: p.receivedOn, status: p.status })),
    refunds: refunds.map((r) => ({ id: r.id, paymentId: r.paymentId, amountCents: r.amountCents, refundedOn: r.refundedOn, status: r.status })),
    // Cards and bank accounts on file they can pay this one with (label only).
    savedMethods: inv.status === "void" || inv.status === "paid" ? [] : (await offeredMethods(companyId, [inv])).map(offeredView),
    // The page's labels, rows and buttons, from the invoice layout (as the PDF has them), and on a phone the ones
    // the layout's Mobile view set (null: a phone shows the same).
    words: invoicePageWords(layout), wordsPhone: invoicePhoneWords(layout),
  };
}

/**
 * For a list of one customer's invoices: the saved cards and bank accounts each can be paid with, and all of
 * them by label (for the box that pays several at once, which offers the ones every ticked invoice shares).
 */
async function offeredFor(companyId: string, invs: (typeof invoices.$inferSelect)[]) {
  const offered = new Map<string, string[]>();
  const saved = new Map<string, ReturnType<typeof offeredView>>();
  // Invoices of one property share an answer.
  const byProp = new Map<string, Awaited<ReturnType<typeof offeredMethods>>>();
  for (const i of invs) {
    if (invoiceBalance(i) <= 0 || i.status === "void") continue;
    const k = `${i.customerId}:${i.propertyId ?? ""}`;
    if (!byProp.has(k)) byProp.set(k, await offeredMethods(companyId, [i]));
    const ms = byProp.get(k)!;
    offered.set(i.id, ms.map((m) => m.id));
    for (const m of ms) saved.set(m.id, offeredView(m));
  }
  return { offered, saved: [...saved.values()] };
}

async function sendCode(company: typeof companies.$inferSelect, email: string) {
  // One code at a time, and no more than one email every 30 seconds.
  const [recent] = await db.select({ createdAt: portalCodes.createdAt }).from(portalCodes)
    .where(and(eq(portalCodes.companyId, company.id), eq(portalCodes.email, email), isNull(portalCodes.changeFrom), gt(portalCodes.createdAt, new Date(Date.now() - 30_000))));
  if (recent) return;
  await db.delete(portalCodes).where(and(eq(portalCodes.companyId, company.id), eq(portalCodes.email, email), isNull(portalCodes.changeFrom)));
  const code = String(randomInt(1_000_000)).padStart(6, "0");
  const link = randomToken(24);
  await db.insert(portalCodes).values({ companyId: company.id, email, codeHash: codeHash(company.id, email, code), linkHash: sha256(link), expiresAt: new Date(Date.now() + CODE_MINUTES * 60_000) });
  const url = `${WEB_URL}/portal/sign-in?link=${encodeURIComponent(link)}`;
  try {
    await sendSystemEmail(
      email,
      `${code} is your ${company.name} sign-in code`,
      `Your code to see your ${company.name} account is ${code}\n\nOr open this link: ${url}\n\nBoth work for ${CODE_MINUTES} minutes. If you didn't ask for this, you can ignore this email.\n`,
      `<p>Your code to see your ${esc(company.name)} account is</p><p style="font-size:28px;font-weight:bold;letter-spacing:6px">${code}</p>`
        + `<p>Or <a href="${esc(url)}">click here to sign in</a>.</p><p style="color:#667085">Both work for ${CODE_MINUTES} minutes. If you didn't ask for this, you can ignore this email.</p>`,
    );
  } catch (e) {
    console.error(`Couldn't email a portal code: ${(e as Error).message}`);
  }
}

/**
 * A sign-in code by text, to a mobile number that's on an account. One at a time, no more than one text every 30
 * seconds and a handful a day to any number, so the sign-in page can't be used to pester someone.
 */
async function sendTextCode(company: typeof companies.$inferSelect, phone: string, customerIds: string[]) {
  const mine = and(eq(portalCodes.companyId, company.id), eq(portalCodes.phone, phone), isNull(portalCodes.changeFrom));
  const [recent] = await db.select({ createdAt: portalCodes.createdAt }).from(portalCodes).where(and(mine, gt(portalCodes.createdAt, new Date(Date.now() - 30_000))));
  if (recent) return;
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(customerTexts)
    .where(and(eq(customerTexts.companyId, company.id), eq(customerTexts.phone, phone), eq(customerTexts.source, "portal"), sql`${customerTexts.createdAt} > now() - interval '1 day'`));
  if (n >= PORTAL_TEXT_CODES_A_DAY) return;
  await db.delete(portalCodes).where(mine);
  const code = String(randomInt(1_000_000)).padStart(6, "0");
  // A texted code has no link (its linkHash is a throwaway nobody is given).
  await db.insert(portalCodes).values({ companyId: company.id, phone, codeHash: codeHash(company.id, phone, code), linkHash: sha256(randomToken(24)), expiresAt: new Date(Date.now() + CODE_MINUTES * 60_000) });
  try {
    const r = await sendSignInCode(company.id, customerIds[0], phone, signInCodeText(company.name, code));
    if (!r.sent) console.error(`A portal code wasn't texted: ${r.skipped}`);
  } catch (e) {
    console.error(`Couldn't text a portal code: ${(e as Error).message}`);
  }
}

const portalRoutes: FastifyPluginAsync = async (app) => {
  /** Public: the company's name (and whether it takes online payments) for the sign-in page. */
  app.get<{ Querystring: { c?: string } }>("/company", async (req) => {
    const c = await portalCompany(req.query.c);
    return companyInfo(c.id);
  });

  /**
   * Emails a 6-digit code and a sign-in link; or, with `phone` and where the office allows it, texts the code to
   * that mobile number. Always says "sent" so it can't be used to test addresses or numbers.
   */
  app.post("/start", limited, async (req) => {
    const body = parse(z.object({ email: emailSchema.optional(), phone: phoneSchema.optional(), companyId: z.string().optional().nullable() }), req.body);
    const company = await portalCompany(body.companyId);
    if (body.phone) {
      if (!textSignIn(company)) throw new HttpError(400, "Signing in by text isn't available. Use your email address instead");
      const ids = await customerIdsForPhone(company.id, body.phone);
      if (ids.length) await sendTextCode(company, body.phone, ids);
      return { ok: true, companyId: company.id };
    }
    if (!body.email) throw new HttpError(400, "Enter the email address we send your invoices to");
    if ((await customerIdsFor(company.id, body.email)).length) await sendCode(company, body.email);
    return { ok: true, companyId: company.id };
  });

  app.post("/verify", limited, async (req, reply) => {
    const body = parse(z.object({ email: emailSchema.optional(), phone: phoneSchema.optional(), code: z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit code we sent you"), companyId: z.string().optional().nullable() }), req.body);
    const company = await portalCompany(body.companyId);
    // The code was sent to one or the other: the address it was emailed to, or the number it was texted to.
    const to = body.phone ?? body.email;
    if (!to) throw new HttpError(400, "Enter the email address or mobile number the code was sent to");
    const byText = !!body.phone;
    const [row] = await db.select().from(portalCodes)
      .where(and(eq(portalCodes.companyId, company.id), byText ? eq(portalCodes.phone, to) : eq(portalCodes.email, to), isNull(portalCodes.changeFrom), isNull(portalCodes.usedAt), gt(portalCodes.expiresAt, new Date())))
      .orderBy(desc(portalCodes.createdAt)).limit(1);
    if (!row) throw new HttpError(400, "That code has expired. Ask for a new one");
    if (row.attempts >= MAX_TRIES) throw new HttpError(400, "Too many tries. Ask for a new code");
    if (row.codeHash !== codeHash(company.id, to, body.code)) {
      await db.update(portalCodes).set({ attempts: row.attempts + 1 }).where(eq(portalCodes.id, row.id));
      throw new HttpError(400, byText ? "That code isn't right. Check the newest text from us" : "That code isn't right. Check the newest email from us");
    }
    const [used] = await db.update(portalCodes).set({ usedAt: new Date() }).where(and(eq(portalCodes.id, row.id), isNull(portalCodes.usedAt))).returning();
    if (!used) throw new HttpError(400, "That code was already used. Ask for a new one");
    signIn(app, reply, company.id, byText ? { phone: to } : { email: to });
    return { ok: true };
  });

  /** The link in the code email. */
  app.post("/link", limited, async (req, reply) => {
    const { link } = parse(z.object({ link: z.string().min(10).max(200) }), req.body);
    const [used] = await db.update(portalCodes).set({ usedAt: new Date() })
      .where(and(eq(portalCodes.linkHash, sha256(link)), isNull(portalCodes.changeFrom), isNull(portalCodes.usedAt), gt(portalCodes.expiresAt, new Date()))).returning();
    if (!used || !used.email) throw new HttpError(400, "That sign-in link has expired or was already used. Ask for a new code");
    signIn(app, reply, used.companyId, { email: used.email });
    return { ok: true };
  });

  app.post("/sign-out", async (_req, reply) => {
    reply.clearCookie(PORTAL_COOKIE, { path: "/" });
    return { ok: true };
  });

  /** Staff: opens the portal as one customer (read-only), for an hour. */
  app.post("/view-as", { preHandler: [authenticate, requireRole("manager", "customers")] }, async (req, reply) => {
    const { customerId } = parse(z.object({ customerId: z.string().guid() }), req.body);
    const [c] = await db.select({ id: customers.id, email: customers.email }).from(customers).where(and(eq(customers.id, customerId), eq(customers.companyId, req.user.companyId)));
    if (!c) throw new HttpError(404, "Customer not found");
    const token = app.jwt.sign({ sub: c.email ?? "", companyId: req.user.companyId, role: "employee", purpose: "portal", staff: req.user.sub, cust: c.id }, { expiresIn: `${STAFF_VIEW_MINUTES}m` });
    setPortalCookie(reply, token, STAFF_VIEW_MINUTES * 60);
    return { ok: true };
  });

  /** Everything on the portal's home page. */
  app.get("/me", async (req) => {
    const v = await viewer(app, req);
    const info = await companyInfo(v.companyId);
    const today = await companyToday(v.companyId);
    const custs = await db.select().from(customers).where(inArray(customers.id, v.customerIds)).orderBy(asc(customers.number));
    // Properties they're currently on (as bill-to or resident), and the card each one they pay for is set to use.
    const places = await portalPlaces(v.companyId, v.customerIds);
    const placeCards = places.length ? await db.select({ id: properties.id, paymentMethodId: properties.paymentMethodId, gateCode: properties.gateCode, pets: properties.pets, accessNotes: properties.accessNotes }).from(properties).where(inArray(properties.id, places.map((p) => p.propertyId))) : [];
    // Tenants: here for services only. Nothing about money is sent to their page.
    const only = await servicesOnly(v.companyId, v.customerIds);
    const services = await portalServices(v.companyId, v.customerIds, today);
    const invs = await db.select().from(invoices)
      .where(and(eq(invoices.companyId, v.companyId), inArray(invoices.customerId, v.customerIds), inArray(invoices.status, ["sent", "partial", "paid"])))
      .orderBy(desc(invoices.issueDate), desc(invoices.number)).limit(200);
    const openCredit = await db.select({ customerId: customerCredits.customerId, amountCents: customerCredits.amountCents, appliedCents: customerCredits.appliedCents }).from(customerCredits)
      .where(and(inArray(customerCredits.customerId, v.customerIds), eq(customerCredits.status, "open"), isNull(customerCredits.prepaymentId)));
    const pps = await db.select().from(prepayments).where(and(inArray(prepayments.customerId, v.customerIds), inArray(prepayments.status, ["requested", "pending", "open", "closed"])))
      .orderBy(desc(prepayments.createdAt)).limit(50);
    const ests = await db.select().from(estimates).where(and(eq(estimates.companyId, v.companyId), inArray(estimates.customerId, v.customerIds), inArray(estimates.status, ["sent", "accepted", "declined", "changes"])))
      .orderBy(desc(estimates.number)).limit(30);
    const savedMethods = await db.select().from(customerPaymentMethods).where(inArray(customerPaymentMethods.customerId, v.customerIds))
      .orderBy(desc(customerPaymentMethods.isDefault), asc(customerPaymentMethods.createdAt));
    const pend = invs.length ? await db.select({ invoiceId: invoicePayments.invoiceId, cents: sql<number>`sum(${invoicePayments.amountCents})::int` }).from(invoicePayments)
      .where(and(inArray(invoicePayments.invoiceId, invs.map((i) => i.id)), eq(invoicePayments.status, "pending"))).groupBy(invoicePayments.invoiceId) : [];
    const pendingBy = new Map(pend.map((p) => [p.invoiceId, Number(p.cents)]));
    const invPropIds = [...new Set(invs.map((i) => i.propertyId).filter((x): x is string => !!x))];
    const invProps = invPropIds.length ? await db.select().from(properties).where(inArray(properties.id, invPropIds)) : [];
    const propAddr = new Map(invProps.map((p) => [p.id, formatAddress(p)]));
    const pays = await db.select({ p: invoicePayments, number: invoices.number }).from(invoicePayments).innerJoin(invoices, eq(invoices.id, invoicePayments.invoiceId))
      .where(and(inArray(invoicePayments.customerId, v.customerIds), inArray(invoicePayments.status, ["completed", "pending"])))
      .orderBy(desc(invoicePayments.receivedOn), desc(invoicePayments.createdAt)).limit(50);
    const offer = info.payments.enabled ? await offeredFor(v.companyId, invs.filter((i) => i.status !== "paid")) : { offered: new Map<string, string[]>(), saved: [] };
    const list = invs.map((i) => ({
      id: i.id, number: i.number, customerId: i.customerId, status: i.status, issueDate: i.issueDate, dueDate: i.dueDate,
      totalCents: i.totalCents, paidCents: i.paidCents, creditedCents: i.creditedCents, balanceCents: invoiceBalance(i), pendingCents: pendingBy.get(i.id) ?? 0,
      overdue: isOverdue(i, today), serviceAddress: i.propertyId ? propAddr.get(i.propertyId) ?? null : null,
      // The saved cards and bank accounts it can be paid with (by id; their labels are under `savedMethods`).
      methodIds: offer.offered.get(i.id) ?? [],
    }));
    return {
      ...info,
      viewer: { ...signedInAs(v), servicesOnly: custs.length > 0 && custs.every((c) => only.has(c.id)) },
      // The next service across their properties, for the top of the page.
      nextService: nextService(services),
      // Offers the office is running for the properties they pay for (a tenant has none). Staff looking isn't counted as a customer seeing one.
      offers: await offersFor(v.companyId, custs.filter((c) => !only.has(c.id)).map((c) => c.id), today, { record: !v.staff }),
      customers: custs.map((c) => {
        const open = list.filter((i) => i.customerId === c.id && i.status !== "paid");
        return {
          id: c.id, number: c.number, name: customerName(c), email: c.email, phone: c.phone, altPhone: c.altPhone,
          servicesOnly: only.has(c.id),
          // How they're told a visit is coming (the office can still choose per visit).
          notifyBefore: c.notifyBefore,
          billing: { street: c.billingStreet, city: c.billingCity, state: c.billingState, zip: c.billingZip },
          balanceCents: open.reduce((s, i) => s + i.balanceCents, 0),
          overdueCents: open.filter((i) => i.overdue).reduce((s, i) => s + i.balanceCents, 0),
          creditCents: openCredit.filter((x) => x.customerId === c.id).reduce((s, x) => s + x.amountCents - x.appliedCents, 0),
          prepaidCents: pps.filter((x) => x.customerId === c.id).reduce((s, x) => s + cashLeft(x), 0),
          properties: places.filter((p) => p.customerId === c.id).map((p) => {
            const row = placeCards.find((x) => x.id === p.propertyId);
            return {
              id: p.propertyId, address: p.address, role: p.role,
              paymentMethodId: p.role === "bill_to" ? row?.paymentMethodId ?? null : null,
              // How the technician gets in, and what's in the yard: theirs to keep right, whether they pay or live there.
              access: { gateCode: row?.gateCode ?? null, pets: row?.pets ?? null, accessNotes: row?.accessNotes ?? null },
            };
          }),
          autopay: c.autopay,
          // Offers by text: whether they agreed, the number texts go to, and whether they replied STOP.
          textOffers: { on: !!c.textOffersAt, number: textNumberFor(c) ? formatPhone(textNumberFor(c)!) : null, stopped: !!c.textOptOutAt },
          paymentMethods: only.has(c.id) ? [] : savedMethods.filter((m) => m.customerId === c.id).map((m) => methodView(m, today)),
        };
      }),
      invoices: list,
      savedMethods: offer.saved,
      estimates: ests.map((e) => ({ id: e.id, number: e.number, title: e.title, status: e.status, issueDate: e.issueDate, totalCents: e.totalCents, customerId: e.customerId, link: e.token ? `/estimate/${e.token}` : null })),
      // Level billing agreements: the plan and what's been done, never the running balance.
      levelBilling: await portalAgreements(v.customerIds),
      prepayments: await Promise.all(pps.filter((x) => x.status !== "requested" || (x.payTokenExpiresAt && x.payTokenExpiresAt > new Date())).map((x) => prepaymentView(x))),
      paymentHistory: pays.map(({ p, number }) => ({ id: p.id, invoiceId: p.invoiceId, invoiceNumber: number, amountCents: p.amountCents, refundedCents: p.refundedCents, method: p.method, methodDetail: p.methodDetail, receivedOn: p.receivedOn, status: p.status })),
    };
  });

  app.get<{ Params: { id: string } }>("/invoices/:id", async (req) => {
    const v = await viewer(app, req);
    const inv = await viewerInvoice(v, req.params.id);
    return { ...(await companyInfo(v.companyId)), viewer: signedInAs(v), invoice: await invoiceDetail(v.companyId, inv) };
  });

  /** The Services page: what's coming, what's been done and the program, at each property they're on. */
  app.get("/services", async (req) => {
    const v = await viewer(app, req);
    const today = await companyToday(v.companyId);
    const only = await servicesOnly(v.companyId, v.customerIds);
    const places = await portalPlaces(v.companyId, v.customerIds);
    const asked = await db.select().from(websiteRequests)
      .where(and(eq(websiteRequests.companyId, v.companyId), eq(websiteRequests.kind, "portal"), inArray(websiteRequests.customerId, v.customerIds))).orderBy(desc(websiteRequests.createdAt)).limit(5);
    // What the office offers here, with its price at each address (shown to the one who pays, when the office shows prices).
    const opts = await requestOptions(v.companyId);
    const offered = await requestableServices(v.companyId);
    const propRows = places.length ? await db.select().from(properties).where(inArray(properties.id, places.map((p) => p.propertyId))) : [];
    const became = asked.some((r) => r.visitId) ? await db.select({ id: visits.id, status: visits.status, date: visits.date, completedAt: visits.completedAt }).from(visits)
      .where(inArray(visits.id, asked.map((r) => r.visitId).filter((x): x is string => !!x))) : [];
    const placeInfo = await Promise.all(places.map(async (p) => {
      const row = propRows.find((x) => x.id === p.propertyId);
      const pays = p.role === "bill_to";
      const prices = opts.showPrices && pays;
      return {
        propertyId: p.propertyId, customerId: p.customerId, address: p.address, pays,
        // Money is only in what's sent when it's shown: nothing about prices reaches a resident, or anyone while prices are off.
        services: offered.map((t) => ({ id: t.id, name: t.name, ...(prices ? { priceCents: priceAt(t, row) } : {}) })),
        ...(prices && offered.length ? { tripCents: await tripChargeCents(v.companyId, row?.mapCode) } : {}),
        // "Something isn't right since my last visit": the last finished service here.
        last: await lastServiceAt(v.companyId, p.propertyId, today, opts.retreatDays),
      };
    }));
    return {
      ...(await companyInfo(v.companyId)),
      viewer: { ...signedInAs(v), servicesOnly: v.customerIds.every((id) => only.has(id)) },
      today, properties: await portalServices(v.companyId, v.customerIds, today),
      // "Request a service": where it can be for, what can be ticked, and what they've asked for lately.
      request: {
        places: placeInfo,
        // Someone with no property on file still asks as themselves.
        customerId: v.customerIds[0],
        // The office's own list when it has ticked services to offer here; else the website form's list, to tick by name.
        services: offered.length ? [] : WEBSITE_SERVICES.map((s) => s.label),
        offered: offered.map((t) => ({ id: t.id, name: t.name })),
        retreatDays: opts.retreatDays, photos: PORTAL_REQUEST_PHOTOS,
        asked: asked.map((r) => {
          const st = requestState(r, became.find((x) => x.id === r.visitId));
          return {
            id: r.id, at: r.createdAt, services: r.services, message: r.message, address: [r.street, r.city].filter(Boolean).join(", ") || null, answered: r.status === "answered",
            retreat: !!r.retreatVisitId, photos: r.photos.length, state: st.state, status: portalRequestStateWords(st.state, st.day),
          };
        }),
      },
    };
  });

  /** One finished service they may see: when, what was done, what was applied, and its photos. No prices. */
  app.get<{ Params: { visitId: string } }>("/services/:visitId", async (req) => {
    const v = await viewer(app, req);
    const visit = await portalVisit(v.companyId, v.customerIds, req.params.visitId);
    const summary = visit ? await visitSummary(v.companyId, visit.id) : null;
    if (!summary) throw new HttpError(404, "We can't find that service on your account");
    const only = await servicesOnly(v.companyId, v.customerIds);
    return { ...(await companyInfo(v.companyId)), viewer: { ...signedInAs(v), servicesOnly: v.customerIds.every((id) => only.has(id)) }, summary };
  });
  app.get<{ Params: { visitId: string; fileId: string } }>("/services/:visitId/photos/:fileId", async (req, reply) => {
    const v = await viewer(app, req);
    const visit = await portalVisit(v.companyId, v.customerIds, req.params.visitId);
    const f = visit ? await summaryPhoto({ companyId: v.companyId, visitId: visit.id }, req.params.fileId) : null;
    if (!f) throw new HttpError(404, "Photo not found");
    return sendStored(reply, f, false);
  });

  /**
   * "Send us a message": what they've written lately with the office's answers, who they can write as, and how
   * they'll be answered (by email at the address they're signed in with or the one on the account; else by phone).
   */
  app.get("/messages", async (req) => {
    const v = await viewer(app, req);
    const custs = await db.select().from(customers).where(inArray(customers.id, v.customerIds)).orderBy(asc(customers.number));
    const only = await servicesOnly(v.companyId, v.customerIds);
    return {
      ...(await companyInfo(v.companyId)),
      viewer: { ...signedInAs(v), servicesOnly: v.customerIds.every((id) => only.has(id)) },
      topics: PORTAL_MESSAGE_TOPICS.map((t) => ({ key: t.key, label: t.label })),
      customers: await Promise.all(custs.map(async (c) => ({
        id: c.id, name: customerName(c), answerTo: v.email || c.email || null, phone: c.phone ?? c.altPhone ? formatPhone((c.phone ?? c.altPhone)!) : null,
        left: Math.max(0, PORTAL_MESSAGES_A_DAY - (await portalMessagesToday(v.companyId, c.id))),
      }))),
      messages: await portalMessages(v.companyId, v.customerIds),
    };
  });
  /** Sends one. It lands in the office's Emails inbox, on the customer's timeline, and the people who answer are told. */
  app.post("/messages", async (req) => {
    const body = parse(portalMessageSchema, req.body);
    const v = await ownCustomer(req, body.customerId, "send a message", { money: false });
    if ((await portalMessagesToday(v.companyId, body.customerId)) >= PORTAL_MESSAGES_A_DAY) throw new HttpError(429, "We have your messages from today. Please call the office if it's urgent.");
    const row = await keepPortalMessage(v.companyId, body.customerId, { fromEmail: v.email || null, subject: portalMessageSubject(body.topic), body: body.body });
    return { id: row.id, at: row.receivedAt };
  });

  /** "Add it" on an offer, for one of the properties they pay for, at the price the page showed. */
  app.post<{ Params: { offerId: string } }>("/offers/:offerId/accept", async (req) => {
    const v = await viewer(app, req);
    noStaff(v, "add an offer");
    if (!uuidRe.test(req.params.offerId)) throw new HttpError(404, "That offer isn't available any more");
    const body = parse(z.object({ propertyId: z.string().guid(), totalCents: z.number().int().min(0).nullable() }), req.body);
    return acceptOffer(v.companyId, v.customerIds, req.params.offerId, body);
  });

  /**
   * How the technician gets onto a property, from the people who live there or pay for it: the gate code, pets, and
   * anything else to know. Kept on the property (where the crew's phone and the route sheet read it), with a note
   * on the customer's timeline saying what changed, and the office is told.
   */
  app.put<{ Params: { propertyId: string } }>("/properties/:propertyId/access", async (req) => {
    const v = await viewer(app, req);
    noStaff(v, "change this");
    const place = uuidRe.test(req.params.propertyId) ? (await portalPlaces(v.companyId, v.customerIds)).find((p) => p.propertyId === req.params.propertyId) : undefined;
    if (!place) throw new HttpError(404, "That address isn't on your account");
    const body = parse(propertyAccessSchema, req.body);
    const [was] = await db.select().from(properties).where(and(eq(properties.id, place.propertyId), eq(properties.companyId, v.companyId)));
    if (!was) throw new HttpError(404, "That address isn't on your account");
    const FIELDS = [["gateCode", "Gate code"], ["pets", "Pets"], ["accessNotes", "Access notes"]] as const;
    const changed = FIELDS.filter(([k]) => (was[k]?.trim() || null) !== body[k]);
    if (changed.length) {
      await db.update(properties).set({ gateCode: body.gateCode, pets: body.pets, accessNotes: body.accessNotes, updatedAt: new Date() }).where(eq(properties.id, was.id));
      const [c] = await db.select().from(customers).where(eq(customers.id, place.customerId));
      const said = (t: string | null | undefined) => (t?.trim() ? `"${t.trim()}"` : "blank");
      await db.insert(customerNotes).values({
        companyId: v.companyId, customerId: place.customerId, kind: "note",
        body: [`Customer portal: updated how we get onto ${place.address}.${place.role === "resident" ? " (They're a resident there, not the one who pays.)" : ""}`,
          ...changed.map(([k, label]) => `${label}: ${said(was[k])} → ${said(body[k])}`)].join("\n"),
      });
      notify(v.companyId, await staffWithRole(v.companyId, "manager", "customers"), {
        kind: "customers.portal_account", title: `${c ? customerName(c) : "A customer"} updated ${changed.map(([, l]) => l.toLowerCase()).join(", ")} in the portal`,
        body: `${place.address}. The crew sees the new details on the stop; what changed is on the customer's timeline.`,
        link: { screen: "customer", id: place.customerId },
      });
    }
    return { ok: true, access: { gateCode: body.gateCode, pets: body.pets, accessNotes: body.accessNotes } };
  });

  /**
   * "Request a service": a customer (or a resident) asks for something from their portal. It goes to the office's
   * requests list beside the website's, with a note on their timeline, and the people who answer requests are told.
   */
  app.post("/requests", async (req) => {
    const body = parse(portalRequestSchema, req.body);
    const v = await ownCustomer(req, body.customerId, "ask for a service", { money: false });
    const places = await portalPlaces(v.companyId, [body.customerId]);
    const place = body.propertyId ? places.find((p) => p.propertyId === body.propertyId) : places.length === 1 ? places[0] : null;
    if (body.propertyId && !place) throw new HttpError(404, "That address isn't on your account");
    if (!place && places.length > 1) throw new HttpError(400, "Pick which address it's for");
    const [today] = await db.select({ n: sql<number>`count(*)::int` }).from(websiteRequests)
      .where(and(eq(websiteRequests.companyId, v.companyId), eq(websiteRequests.kind, "portal"), eq(websiteRequests.customerId, body.customerId), isNull(websiteRequests.offerDiscountCents), sql`${websiteRequests.createdAt} > now() - interval '1 day'`));
    // (An offer they added isn't one of the day's requests: it's told apart by the discount figure it keeps, even once the offer is deleted.)
    if ((today?.n ?? 0) >= PORTAL_REQUESTS_A_DAY) throw new HttpError(429, "We have your requests from today. Please call the office if it's urgent.");
    const [c] = await db.select().from(customers).where(and(eq(customers.id, body.customerId), eq(customers.companyId, v.companyId)));
    const [p] = place ? await db.select().from(properties).where(eq(properties.id, place.propertyId)) : [];
    const name = customerName(c);
    const opts = await requestOptions(v.companyId);
    const today0 = await companyToday(v.companyId);
    if (body.preferredDate && body.preferredDate < today0) throw new HttpError(400, "Pick today or a later day");
    // The services they ticked, of the ones the office offers here.
    const offered = await requestableServices(v.companyId);
    const picked = body.retreat ? [] : body.serviceTypeIds.map((id) => offered.find((t) => t.id === id));
    if (picked.some((t) => !t)) throw new HttpError(400, "One of those services isn't offered here any more. Refresh the page and pick again");
    const types = picked.filter((t): t is NonNullable<typeof t> => !!t);
    // A re-treat is about the last finished service at that address.
    const last = body.retreat && p ? await lastServiceAt(v.companyId, p.id, today0, opts.retreatDays) : null;
    if (body.retreat && !last) throw new HttpError(400, "We don't have a finished service at this address yet. Send it as a request and tell us what you're seeing");
    const pays = place?.role === "bill_to";
    const prices = opts.showPrices && pays && types.length ? types.map((t) => priceAt(t, p)) : [];
    const shown = prices.length && prices.every((x) => x != null) ? prices.reduce<number>((n, x) => n + (x ?? 0), 0) + (await tripChargeCents(v.companyId, p?.mapCode)) : null;
    const services = body.retreat ? [] : [...types.map((t) => t.name), ...body.services];
    const nice = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
    const lines = [
      body.retreat ? "Customer portal: says something isn't right since their last service." : websiteKindWords("portal").note,
      last ? `About: ${last.what}, done ${nice(last.doneOn)} (${last.daysAgo === 0 ? "today" : `${last.daysAgo} day${last.daysAgo === 1 ? "" : "s"} ago`}${opts.retreatDays > 0 ? `, ${last.guaranteed ? "inside" : "outside"} the ${opts.retreatDays}-day guarantee` : ""}).` : null,
      services.length ? `Asked about: ${services.join(", ")}.` : null,
      body.message ? `"${body.message}"` : null,
      body.retreat ? null : body.preferredDate ? `When: on or after ${nice(body.preferredDate)}.` : "When: as soon as possible.",
      p ? `Address: ${formatAddress(p)}.${place!.role === "resident" ? " (They're a resident there, not the one who pays.)" : ""}` : null,
    ].filter(Boolean).join("\n");
    const made = await db.transaction(async (tx) => {
      const [note] = await tx.insert(customerNotes).values({ companyId: v.companyId, customerId: c.id, kind: "note", body: lines }).returning();
      const [r] = await tx.insert(websiteRequests).values({
        companyId: v.companyId, kind: "portal", name, phone: c.phone ?? c.altPhone ?? "", email: c.email, street: p?.street ?? "", city: p?.city ?? null, zip: p?.zip ?? null,
        services, message: body.message || null, status: "new", customerId: c.id, propertyId: p?.id ?? null, matchedExisting: true, noteId: note.id,
        tokenHash: sha256(`portal-request:${note.id}`),
        serviceTypeIds: types.map((t) => t.id), preferredDate: body.retreat ? null : body.preferredDate ?? null, retreatVisitId: last?.visitId ?? null, priceCents: shown,
      }).returning();
      return r;
    });
    // The office's choice: a request it would only have to copy onto the waiting list goes there at once.
    let listed = false;
    if (opts.straightToWaitlist && (await straightToWaitlist(v.companyId, made, { pays: !!pays, customerStatus: c.status, guaranteed: !!last?.guaranteed }))) {
      try { await workOrderFromRequest(v.companyId, made.id, null); listed = true; } catch { /* it stays on the office's list to do by hand */ }
    }
    notify(v.companyId, await staffWithRole(v.companyId, "manager", "customers"), {
      kind: "customers.portal_request", title: body.retreat ? "Portal: a customer says something isn't right" : websiteKindWords("portal").notice,
      body: `${[name, p ? formatAddress(p) : null].filter(Boolean).join(", ")}. ${[services.join(", "), body.message].filter(Boolean).join(": ").slice(0, 200)}${listed ? " It's on the waiting list." : ""}`,
      link: { screen: "website-requests" },
    });
    return { id: made.id, at: made.createdAt, listed, photos: PORTAL_REQUEST_PHOTOS };
  });

  /** A photo for a request they just sent (a weed, an ant trail): up to four, within the hour. */
  app.post<{ Params: { id: string } }>("/requests/:id/photos", async (req) => {
    const v = await viewer(app, req);
    noStaff(v, "add a photo");
    const [r] = /^[0-9a-f-]{36}$/i.test(req.params.id) ? await db.select().from(websiteRequests)
      .where(and(eq(websiteRequests.id, req.params.id), eq(websiteRequests.companyId, v.companyId), eq(websiteRequests.kind, "portal"))) : [];
    if (!r || !r.customerId || !v.customerIds.includes(r.customerId)) throw new HttpError(404, "Not found");
    if (Date.now() - r.createdAt.getTime() > 3_600_000) throw new HttpError(400, "It's too late to add photos to this request. Send a new one, or text them to us");
    return addRequestPhoto(req, r);
  });

  /** A receipt for one of their payments (with the others made in the same charge), to keep. */
  app.get<{ Params: { id: string } }>("/payments/:id/receipt/pdf", async (req, reply) => {
    const v = await viewer(app, req);
    if (!uuidRe.test(req.params.id)) throw new HttpError(404, "Receipt not found");
    const f = await receiptFile(v.companyId, req.params.id, v.customerIds);
    return sendPdf(reply, f.bytes, f.filename);
  });

  /** Their statement: every invoice that's still unpaid, on one page. */
  app.get<{ Querystring: { customerId?: string } }>("/statement/pdf", async (req, reply) => {
    const v = await viewer(app, req);
    const id = req.query.customerId ?? v.customerIds[0];
    if (!id || !v.customerIds.includes(id)) throw new HttpError(404, "Statement not found");
    await payer(v, id);
    const f = await statementFile(v.companyId, id);
    return sendPdf(reply, f.bytes, f.filename);
  });

  app.get<{ Params: { id: string } }>("/invoices/:id/pdf", async (req, reply) => {
    const v = await viewer(app, req);
    const inv = await viewerInvoice(v, req.params.id);
    const data = await pdfInvoice(v.companyId, inv.id);
    return sendPdf(reply, await invoicePdf(await companyForPdf(v.companyId), data), `Invoice-${data.number}.pdf`);
  });

  /** Starts paying the invoice's balance; the browser then shows Stripe's card / bank form. */
  app.post<{ Params: { id: string } }>("/invoices/:id/pay", async (req) => {
    const v = await viewer(app, req);
    noStaff(v, "pay");
    const inv = await viewerInvoice(v, req.params.id);
    return startInvoicePayment(v.companyId, inv.id, saveChoice(req, "portal"));
  });

  /** After Stripe's form: record what happened (the webhook does this too). */
  app.post<{ Params: { id: string } }>("/invoices/:id/pay/confirm", async (req) => {
    const v = await viewer(app, req);
    const inv = await viewerInvoice(v, req.params.id);
    const { paymentIntentId } = parse(z.object({ paymentIntentId: z.string().regex(/^pi_[A-Za-z0-9]+$/) }), req.body);
    const result = await recordPaymentIntent(v.companyId, paymentIntentId);
    return { ...result, invoice: await invoiceDetail(v.companyId, (await viewerInvoice(v, inv.id))) };
  });

  /** One payment for the invoices the customer ticked: theirs, all on one account, each with a balance. */
  app.post("/pay", async (req) => {
    const v = await viewer(app, req);
    noStaff(v, "pay");
    const { invoiceIds } = parse(z.object({ invoiceIds: z.array(z.string().guid()).min(1, "Pick at least one invoice to pay").max(MAX_INVOICES_PER_PAYMENT, `Up to ${MAX_INVOICES_PER_PAYMENT} invoices can be paid at once`), save: z.boolean().optional(), autopay: z.boolean().optional(), methodId: z.string().guid().optional() }), req.body);
    for (const id of invoiceIds) await viewerInvoice(v, id);
    return startAccountPayment(v.companyId, invoiceIds, saveChoice(req, "portal"));
  });
  app.post("/pay/confirm", async (req) => {
    const v = await viewer(app, req);
    const { paymentIntentId } = parse(z.object({ paymentIntentId: z.string().regex(/^pi_[A-Za-z0-9]+$/) }), req.body);
    return recordPaymentIntent(v.companyId, paymentIntentId);
  });

  /** Pays a prepayment the office asked for (a prepay offer). */
  app.post<{ Params: { id: string } }>("/prepayments/:id/pay", async (req) => {
    const v = await viewer(app, req);
    noStaff(v, "pay");
    const p = await viewerPrepayment(v, req.params.id);
    return startPrepaymentPayment(v.companyId, p.id);
  });

  app.post<{ Params: { id: string } }>("/prepayments/:id/pay/confirm", async (req) => {
    const v = await viewer(app, req);
    const p = await viewerPrepayment(v, req.params.id);
    const { paymentIntentId } = parse(z.object({ paymentIntentId: z.string().regex(/^pi_[A-Za-z0-9]+$/) }), req.body);
    const result = await recordPaymentIntent(v.companyId, paymentIntentId);
    const [fresh] = await db.select().from(prepayments).where(eq(prepayments.id, p.id));
    return { ...result, prepayment: await prepaymentView(fresh) };
  });

  /** A prepayment of any amount, from the customer (it pays their next invoices). */
  app.post("/prepay", async (req) => {
    const v = await viewer(app, req);
    noStaff(v, "pay");
    const body = parse(z.object({ customerId: z.string().guid(), amountCents: z.number().int().min(500, "The smallest prepayment is $5.00").max(5_000_000) }), req.body);
    if (!v.customerIds.includes(body.customerId)) throw new HttpError(404, "Not found");
    await payer(v, body.customerId);
    if (!(await stripeConfig(v.companyId))) throw new HttpError(400, "Online payments aren't set up yet. Please call the office");
    const p = await db.transaction(async (tx) => {
      const [row] = await tx.insert(prepayments).values({
        companyId: v.companyId, number: await nextPrepaymentNumber(tx, v.companyId), customerId: body.customerId, description: "Prepayment toward future services",
        coversCents: body.amountCents, amountCents: body.amountCents, income: [{ code: "4000", cents: body.amountCents }], status: "requested", note: "Made in the customer portal",
      }).returning();
      return row;
    });
    return { prepaymentId: p.id, ...(await startPrepaymentPayment(v.companyId, p.id)) };
  });

  /** Customers can fix their phone numbers (their cell phone, and another one) and billing address. */
  app.put<{ Params: { customerId: string } }>("/customers/:customerId", async (req, reply) => {
    const v = await viewer(app, req);
    noStaff(v, "change the customer's details");
    if (!v.customerIds.includes(req.params.customerId)) throw new HttpError(404, "Not found");
    const opt = (max: number) => z.string().trim().max(max).optional().nullable().transform((s) => s || null);
    // Numbers are saved the way the office saves them: (405) 555-0123.
    const number = z.string().trim().max(40).optional().nullable().transform((s) => (s ? normalizePhone(s) : null));
    const body = parse(z.object({ phone: number, altPhone: number, billingStreet: opt(200), billingCity: opt(100), billingState: z.string().trim().regex(/^([A-Za-z]{2})?$/, "State is 2 letters").optional().nullable(), billingZip: z.string().trim().regex(/^(\d{5}(-\d{4})?)?$/, "ZIP is 5 digits").optional().nullable().transform((s) => s || null) }), req.body);
    const [was] = await db.select().from(customers).where(and(eq(customers.id, req.params.customerId), eq(customers.companyId, v.companyId)));
    // Signed in with a code by text, and changing that number: the new one has to be a mobile number, since it's what signs them in from here on.
    // The other phone changes only when the page sent one (an older page, still open, sends the cell phone alone).
    const sentOther = typeof req.body === "object" && req.body !== null && "altPhone" in req.body;
    const { altPhone: other, ...rest } = body;
    const otherAfter = sentOther ? other : was?.altPhone ?? null;
    const moved = !!v.phone && toE164(body.phone) !== v.phone && toE164(otherAfter) !== v.phone;
    const next = toE164(body.phone) ?? toE164(otherAfter);
    if (moved && !next) throw new HttpError(400, "You're signed in with this mobile number, so enter another 10-digit mobile number to replace it. To remove it, sign in with your email first.");
    const [u] = await db.update(customers).set({ ...rest, ...(sentOther ? { altPhone: other } : {}), billingState: body.billingState ? body.billingState.toUpperCase() : undefined, updatedAt: new Date() })
      .where(and(eq(customers.id, req.params.customerId), eq(customers.companyId, v.companyId))).returning();
    if (moved) signIn(app, reply, v.companyId, { phone: next! });
    // A new mobile number: the agreement to offers by text was for the old one.
    if (was) await offersFollowNumber(v.companyId, was, u, { source: "portal", ...deviceOf(req) });
    if (u.bigcapitalCustomerId) queueBillingSync(() => syncCustomer(v.companyId, u.id));
    return { ok: true };
  });

  /* Cards and bank accounts on file, and autopay (for each customer account the person can see). */
  const ownCustomer = async (req: FastifyRequest, customerId: string, what?: string, o: { money?: boolean } = { money: true }) => {
    const v = await viewer(app, req);
    if (what) noStaff(v, what);
    if (!v.customerIds.includes(customerId)) throw new HttpError(404, "Not found");
    // Cards, bank accounts and autopay are the payer's: never a tenant's.
    if (o.money) await payer(v, customerId);
    return v;
  };
  app.post<{ Params: { customerId: string } }>("/customers/:customerId/payment-methods/setup", async (req) => {
    const v = await ownCustomer(req, req.params.customerId, "save a card or bank account");
    return startSetup(v.companyId, req.params.customerId, "customer", { crewdeskVia: "portal" });
  });
  app.post<{ Params: { customerId: string } }>("/customers/:customerId/payment-methods/finish", async (req) => {
    const v = await ownCustomer(req, req.params.customerId);
    const { setupIntentId, autopay } = parse(z.object({ setupIntentId: z.string().regex(/^seti_[A-Za-z0-9]+$/), autopay: z.boolean().optional() }), req.body);
    const done = await finishSetup(v.companyId, setupIntentId, req.params.customerId);
    // The box beside Save: automatic payments on or off, as they left it, with their device on record.
    if (done.method && typeof autopay === "boolean" && !v.staff) await setAutopay(v.companyId, req.params.customerId, autopay, { source: "portal", ...deviceOf(req) });
    return done;
  });
  app.post<{ Params: { customerId: string; pm: string } }>("/customers/:customerId/payment-methods/:pm/default", async (req) => {
    const v = await ownCustomer(req, req.params.customerId, "change payment methods");
    return makeDefault(v.companyId, req.params.customerId, req.params.pm);
  });
  app.delete<{ Params: { customerId: string; pm: string } }>("/customers/:customerId/payment-methods/:pm", async (req) => {
    const v = await ownCustomer(req, req.params.customerId, "remove a payment method");
    return removeMethod(v.companyId, req.params.customerId, req.params.pm);
  });
  app.put<{ Params: { customerId: string } }>("/customers/:customerId/autopay", async (req) => {
    const v = await ownCustomer(req, req.params.customerId, "change autopay");
    return setAutopay(v.companyId, req.params.customerId, parse(z.object({ on: z.boolean() }), req.body).on, { source: "portal", ...deviceOf(req) });
  });
  /** The customer agrees to offers and news by text, or takes that back. Their device and the wording are kept. */
  app.put<{ Params: { customerId: string } }>("/customers/:customerId/text-offers", async (req) => {
    const v = await ownCustomer(req, req.params.customerId, "change this", { money: false });
    const { on } = parse(z.object({ on: z.boolean() }), req.body);
    if (on && !(await companyInfo(v.companyId)).texts.askOffers) throw new HttpError(400, "Please call the office to sign up for offers by text");
    const r = await setTextOffers(v.companyId, req.params.customerId, on, { source: "portal", ...deviceOf(req) });
    return { on: !!r.textOffersAt };
  });

  /**
   * How they're told a visit is coming: a text, an email, a phone call, or not at all. The portal's own pages don't
   * offer this choice any more (the office sets it on the customer); the route stays for a page that does.
   */
  app.put<{ Params: { customerId: string } }>("/customers/:customerId/reminders", async (req) => {
    const v = await ownCustomer(req, req.params.customerId, "change this", { money: false });
    const { notifyBefore } = parse(z.object({ notifyBefore: z.enum(NOTIFY_BEFORE) }), req.body);
    const [c] = await db.select().from(customers).where(and(eq(customers.id, req.params.customerId), eq(customers.companyId, v.companyId)));
    if (notifyBefore === "text" && !textNumberFor(c)) throw new HttpError(400, "Add a mobile number under Your details first, so there's a number to text");
    if (notifyBefore === "call" && !c.phone && !c.altPhone) throw new HttpError(400, "Add a phone number under Your details first, so there's a number to call");
    if (notifyBefore === "email" && !c.email) throw new HttpError(400, "There's no email address on this account. Please call the office");
    await db.update(customers).set({ notifyBefore, updatedAt: new Date() }).where(eq(customers.id, c.id));
    // Asking for a text before a visit is agreeing to texts about their service: kept on their record, with the words beside the choice.
    if (notifyBefore === "text" && !c.textServiceAt && !c.textOptOutAt) {
      await setTextService(v.companyId, c.id, true, { source: "portal", ...deviceOf(req) }, { wording: await textServiceWordingFor(v.companyId), method: "Chose a text before each visit" }).catch(() => {});
    }
    return { notifyBefore };
  });

  /** Which saved card or bank account pays for one of the properties they pay for (null: their default one). */
  app.put<{ Params: { customerId: string; propertyId: string } }>("/customers/:customerId/properties/:propertyId/payment-method", async (req) => {
    const v = await ownCustomer(req, req.params.customerId, "change which card pays for a property");
    const { methodId } = parse(z.object({ methodId: z.string().guid().nullable() }), req.body);
    if (!uuidRe.test(req.params.propertyId) || (await billToOf(v.companyId, req.params.propertyId)) !== req.params.customerId) throw new HttpError(404, "Property not found");
    if (methodId) {
      const [m] = await db.select({ id: customerPaymentMethods.id }).from(customerPaymentMethods)
        .where(and(eq(customerPaymentMethods.id, methodId), eq(customerPaymentMethods.companyId, v.companyId), eq(customerPaymentMethods.customerId, req.params.customerId)));
      if (!m) throw new HttpError(400, "That card or bank account isn't on this account");
    }
    await setPropertyPayment(v.companyId, req.params.propertyId, { paymentMethodId: methodId }, { source: "portal", ...deviceOf(req) });
    return { ok: true, methodId };
  });

  /**
   * A new email address, in two steps: a code goes to the new address, and entering it proves it's theirs. Then
   * every account (and contact) of theirs that used the old address uses the new one, they stay signed in under it,
   * the old address gets a note saying it was changed, and the office is told.
   */
  app.post("/email/start", limited, async (req) => {
    const v = await viewer(app, req);
    noStaff(v, "change the customer's email");
    emailSignIn(v);
    const { email } = parse(z.object({ email: emailSchema }), req.body);
    if (email === v.email) throw new HttpError(400, "That's the address you're signed in with already");
    const [company] = await db.select().from(companies).where(eq(companies.id, v.companyId));
    const mine = and(eq(portalCodes.companyId, v.companyId), eq(portalCodes.email, email), eq(portalCodes.changeFrom, v.email));
    const [recent] = await db.select({ id: portalCodes.id }).from(portalCodes).where(and(mine, gt(portalCodes.createdAt, new Date(Date.now() - 30_000))));
    if (recent) return { ok: true };
    await db.delete(portalCodes).where(mine);
    const code = String(randomInt(1_000_000)).padStart(6, "0");
    await db.insert(portalCodes).values({ companyId: v.companyId, email, changeFrom: v.email, codeHash: changeHash(v.companyId, v.email, email, code), linkHash: sha256(randomToken(24)), expiresAt: new Date(Date.now() + CODE_MINUTES * 60_000) });
    try {
      await sendSystemEmail(
        email,
        `${code} confirms your new email address for ${company.name}`,
        `Someone signed in to their ${company.name} account (${maskEmail(v.email)}) asked to use this email address instead.\n\nTo confirm, enter this code on the page you asked from: ${code}\n\nIt works for ${CODE_MINUTES} minutes. If this wasn't you, ignore this email and nothing changes.\n`,
        `<p>Someone signed in to their ${esc(company.name)} account (${esc(maskEmail(v.email))}) asked to use this email address instead.</p><p>To confirm, enter this code on the page you asked from:</p>`
          + `<p style="font-size:28px;font-weight:bold;letter-spacing:6px">${code}</p><p style="color:#667085">It works for ${CODE_MINUTES} minutes. If this wasn't you, ignore this email and nothing changes.</p>`,
      );
    } catch (e) {
      console.error(`Couldn't email an email-change code: ${(e as Error).message}`);
      throw new HttpError(400, "We couldn't send an email to that address. Check it and try again");
    }
    return { ok: true };
  });

  app.post("/email/confirm", limited, async (req, reply) => {
    const v = await viewer(app, req);
    noStaff(v, "change the customer's email");
    emailSignIn(v);
    const body = parse(z.object({ email: emailSchema, code: z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit code from the email") }), req.body);
    const [row] = await db.select().from(portalCodes)
      .where(and(eq(portalCodes.companyId, v.companyId), eq(portalCodes.email, body.email), eq(portalCodes.changeFrom, v.email), isNull(portalCodes.usedAt), gt(portalCodes.expiresAt, new Date())))
      .orderBy(desc(portalCodes.createdAt)).limit(1);
    if (!row) throw new HttpError(400, "That code has expired. Ask for a new one");
    if (row.attempts >= MAX_TRIES) throw new HttpError(400, "Too many tries. Ask for a new code");
    if (row.codeHash !== changeHash(v.companyId, v.email, body.email, body.code)) {
      await db.update(portalCodes).set({ attempts: row.attempts + 1 }).where(eq(portalCodes.id, row.id));
      throw new HttpError(400, "That code isn't right. Check the newest email we sent to the new address");
    }
    const changed = await db.transaction(async (tx) => {
      const [used] = await tx.update(portalCodes).set({ usedAt: new Date() }).where(and(eq(portalCodes.id, row.id), isNull(portalCodes.usedAt))).returning();
      if (!used) throw new HttpError(400, "That code was already used. Ask for a new one");
      const own = await tx.update(customers).set({ email: body.email, updatedAt: new Date() })
        .where(and(eq(customers.companyId, v.companyId), inArray(customers.id, v.customerIds), sql`lower(${customers.email}) = ${v.email}`)).returning();
      const contacts = await tx.update(customerContacts).set({ email: body.email })
        .where(and(eq(customerContacts.companyId, v.companyId), inArray(customerContacts.customerId, v.customerIds), sql`lower(${customerContacts.email}) = ${v.email}`)).returning({ customerId: customerContacts.customerId });
      return { own, contacts };
    });
    for (const c of changed.own) if (c.bigcapitalCustomerId) queueBillingSync(() => syncCustomer(v.companyId, c.id));
    signIn(app, reply, v.companyId, { email: body.email });
    const [company] = await db.select().from(companies).where(eq(companies.id, v.companyId));
    // The old address hears about it, in case it wasn't them.
    sendSystemEmail(
      v.email,
      `Your email address for ${company.name} was changed`,
      `The email address on your ${company.name} account was changed to ${maskEmail(body.email)}. Sign-in codes and our emails go there from now on.\n\nIf you didn't do this, call us${company.phone ? ` at ${company.phone}` : ""} straight away.\n`,
      `<p>The email address on your ${esc(company.name)} account was changed to ${esc(maskEmail(body.email))}. Sign-in codes and our emails go there from now on.</p><p>If you didn't do this, call us${company.phone ? ` at ${esc(company.phone)}` : ""} straight away.</p>`,
    ).catch((e) => console.error(`Couldn't tell the old address about an email change: ${(e as Error).message}`));
    const ids = [...new Set([...changed.own.map((c) => c.id), ...changed.contacts.map((c) => c.customerId)])];
    // Their own account first, then any they're a contact on.
    const found = await db.select().from(customers).where(inArray(customers.id, ids.length ? ids : v.customerIds));
    const names = (ids.length ? ids : v.customerIds).map((id) => found.find((c) => c.id === id)).filter((c) => !!c).map((c) => customerName(c));
    notify(v.companyId, await staffWithRole(v.companyId, "manager", "customers"), {
      kind: "customers.portal_account", title: `${names[0] ?? "A customer"} changed their email address in the portal`,
      body: `From ${v.email} to ${body.email}${names.length > 1 ? ` (on ${names.length} accounts)` : ""}. They confirmed it with a code sent to the new address.`,
      link: ids[0] ? { screen: "customer", id: ids[0] } : undefined,
    });
    return { ok: true, email: body.email };
  });
};

/**
 * The pay link from an invoice email: /pay/<token>. Works for 30 days after the invoice was last
 * sent. It opens that invoice, shows everything the customer still owes, and lets each of their
 * other unpaid invoices be seen and paid from the same link.
 */
const payLinkRoutes: FastifyPluginAsync = async (app) => {
  async function byToken(token: string) {
    if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) throw new HttpError(404, "This link isn't right. Check the link in your email");
    const [inv] = await db.select().from(invoices).where(eq(invoices.payToken, token));
    if (!inv || inv.status === "draft") throw new HttpError(404, "This link isn't right. Check the link in your email");
    if (inv.status === "void") throw new HttpError(410, "This invoice was cancelled. Please call the office with any questions");
    if (!inv.payTokenExpiresAt || inv.payTokenExpiresAt < new Date()) throw new HttpError(410, "This pay link has expired. Sign in to see and pay your invoices");
    return inv;
  }

  /**
   * The customer's account, as far as the link shows it: their sent invoices that still have a
   * balance (oldest first, with the link's own invoice whatever its balance) and the total due.
   */
  async function accountOf(inv: typeof invoices.$inferSelect) {
    const rows = await db.select().from(invoices)
      .where(and(eq(invoices.companyId, inv.companyId), eq(invoices.customerId, inv.customerId), inArray(invoices.status, ["sent", "partial", "paid"])))
      .orderBy(asc(invoices.issueDate), asc(invoices.number));
    const today = await companyToday(inv.companyId);
    const open = rows.filter((i) => i.id === inv.id || (i.status !== "paid" && invoiceBalance(i) > 0));
    // A bank payment still clearing has that much of an invoice spoken for.
    const pending = open.length ? await db.select({ invoiceId: invoicePayments.invoiceId, cents: invoicePayments.amountCents }).from(invoicePayments)
      .where(and(inArray(invoicePayments.invoiceId, open.map((i) => i.id)), eq(invoicePayments.status, "pending"))) : [];
    const onItsWay = (id: string) => pending.filter((p) => p.invoiceId === id).reduce((s, p) => s + p.cents, 0);
    const { offered, saved } = await offeredFor(inv.companyId, open);
    return {
      totalDueCents: open.reduce((s, i) => s + Math.max(0, invoiceBalance(i)), 0),
      invoices: open.map((i) => ({
        id: i.id, number: i.number, issueDate: i.issueDate, dueDate: i.dueDate, balanceCents: Math.max(0, invoiceBalance(i)),
        /** What can be paid now: the balance, less any bank payment on its way. */
        payableCents: Math.max(0, invoiceBalance(i) - onItsWay(i.id)), overdue: isOverdue(i, today), linked: i.id === inv.id,
        /** The saved cards and bank accounts this one can be paid with. */
        methodIds: offered.get(i.id) ?? [],
      })),
      savedMethods: saved,
    };
  }
  /** The link's own invoice, or another sent invoice of the same customer opened from it. */
  async function ofLink(token: string, id: string) {
    const inv = await byToken(token);
    if (id === inv.id) return { inv, linked: inv };
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new HttpError(404, "That invoice wasn't found");
    const [other] = await db.select().from(invoices).where(and(eq(invoices.id, id), eq(invoices.companyId, inv.companyId), eq(invoices.customerId, inv.customerId)));
    if (!other || other.status === "draft" || other.status === "void") throw new HttpError(404, "That invoice wasn't found");
    return { inv: other, linked: inv };
  }

  app.get<{ Params: { token: string } }>("/:token", limited, async (req) => {
    const inv = await byToken(req.params.token);
    return { ...(await companyInfo(inv.companyId)), invoice: await invoiceDetail(inv.companyId, inv), account: await accountOf(inv) };
  });

  /** One payment for the invoices the customer ticked (any of theirs with a balance). */
  app.post<{ Params: { token: string } }>("/:token/account/pay", limited, async (req) => {
    const linked = await byToken(req.params.token);
    const { invoiceIds } = parse(z.object({ invoiceIds: z.array(z.string().guid()).min(1, "Pick at least one invoice to pay").max(MAX_INVOICES_PER_PAYMENT, `Up to ${MAX_INVOICES_PER_PAYMENT} invoices can be paid at once`), save: z.boolean().optional(), autopay: z.boolean().optional(), methodId: z.string().guid().optional() }), req.body);
    const open = new Set((await accountOf(linked)).invoices.filter((i) => i.payableCents > 0).map((i) => i.id));
    if (invoiceIds.some((id) => !open.has(id))) throw new HttpError(400, "One of those invoices can't be paid from this link any more. Reload the page and try again");
    return startAccountPayment(linked.companyId, invoiceIds, saveChoice(req, "pay_link"));
  });
  app.post<{ Params: { token: string } }>("/:token/account/confirm", limited, async (req) => {
    const linked = await byToken(req.params.token);
    const { paymentIntentId } = parse(z.object({ paymentIntentId: z.string().regex(/^pi_[A-Za-z0-9]+$/) }), req.body);
    const result = await recordPaymentIntent(linked.companyId, paymentIntentId);
    const [fresh] = await db.select().from(invoices).where(eq(invoices.id, linked.id));
    return { ...result, invoice: await invoiceDetail(linked.companyId, fresh), account: await accountOf(linked) };
  });

  // Another of the customer's invoices, opened from the link.
  app.get<{ Params: { token: string; id: string } }>("/:token/invoices/:id", limited, async (req) => {
    const { inv, linked } = await ofLink(req.params.token, req.params.id);
    return { invoice: await invoiceDetail(inv.companyId, inv), account: await accountOf(linked) };
  });
  app.get<{ Params: { token: string; id: string } }>("/:token/invoices/:id/pdf", limited, async (req, reply) => {
    const { inv } = await ofLink(req.params.token, req.params.id);
    const data = await pdfInvoice(inv.companyId, inv.id);
    return sendPdf(reply, await invoicePdf(await companyForPdf(inv.companyId), data), `Invoice-${data.number}.pdf`);
  });
  app.post<{ Params: { token: string; id: string } }>("/:token/invoices/:id/pay", limited, async (req) => {
    const { inv } = await ofLink(req.params.token, req.params.id);
    return startInvoicePayment(inv.companyId, inv.id, saveChoice(req, "pay_link"));
  });
  app.post<{ Params: { token: string; id: string } }>("/:token/invoices/:id/confirm", limited, async (req) => {
    const { inv, linked } = await ofLink(req.params.token, req.params.id);
    const { paymentIntentId } = parse(z.object({ paymentIntentId: z.string().regex(/^pi_[A-Za-z0-9]+$/) }), req.body);
    const result = await recordPaymentIntent(inv.companyId, paymentIntentId);
    const [fresh] = await db.select().from(invoices).where(eq(invoices.id, inv.id));
    return { ...result, invoice: await invoiceDetail(inv.companyId, fresh), account: await accountOf(linked) };
  });

  app.get<{ Params: { token: string } }>("/:token/pdf", limited, async (req, reply) => {
    const inv = await byToken(req.params.token);
    const data = await pdfInvoice(inv.companyId, inv.id);
    return sendPdf(reply, await invoicePdf(await companyForPdf(inv.companyId), data), `Invoice-${data.number}.pdf`);
  });

  app.post<{ Params: { token: string } }>("/:token/pay", limited, async (req) => {
    const inv = await byToken(req.params.token);
    return startInvoicePayment(inv.companyId, inv.id, saveChoice(req, "pay_link"));
  });

  app.post<{ Params: { token: string } }>("/:token/confirm", limited, async (req) => {
    const inv = await byToken(req.params.token);
    const { paymentIntentId } = parse(z.object({ paymentIntentId: z.string().regex(/^pi_[A-Za-z0-9]+$/) }), req.body);
    const result = await recordPaymentIntent(inv.companyId, paymentIntentId);
    const [fresh] = await db.select().from(invoices).where(eq(invoices.id, inv.id));
    return { ...result, invoice: await invoiceDetail(inv.companyId, fresh), account: await accountOf(inv) };
  });
};

export { portalRoutes, payLinkRoutes };
