/**
 * Offers on the customer portal's Home: a service put in front of the customers who don't have it yet, for a few
 * weeks, at the price for their own lawn. "Add it" makes a request like any other from the portal; the offer says
 * whether that goes straight onto the waiting list or waits for the office's approval, and whether it carries a
 * discount. An offer is off until it's switched on. Nothing is emailed or texted to a customer by one.
 */
import { and, asc, eq, gte, inArray, isNotNull, isNull, lte, ne, or, sql } from "drizzle-orm";
import { customerName, describePricing, offerDiscountCents, offerDiscountWords, offerRunning, type OfferMode, type PortalOfferCard, type PortalOfferInput, type PricedService } from "@crewdesk/shared";
import { db } from "../db";
import { crmTags, customerNotes, customers, mapCodes, packages, portalOfferViews, portalOffers, properties, propertyAssignments, propertyPackages, serviceTypes, visitLines, visits, websiteRequests } from "../db/schema";
import { sha256 } from "./crypto";
import { HttpError } from "./errors";
import { billingSettings } from "./invoices";
import { tripChargeCents } from "./mapCodes";
import { notify, staffWithRole } from "./notify";
import { companyToday } from "./payRates";
import { priceAt, requestState, workOrderFromRequest } from "./portalRequests";
import { portalPlaces } from "./portalServices";

export type Offer = typeof portalOffers.$inferSelect;
type Narrowing = Pick<Offer, "tagIds" | "mapCodes" | "packageIds">;
/** How many cards one sign-in is shown. */
const CARDS_MAX = 12;
const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;

/** Whether a property is one an offer is meant for: its tags, its Map Code and its packages, where the offer narrows by them. */
const meantFor = (o: Narrowing, p: { tagIds: string[]; mapCode: string | null }, onPackages: string[]) =>
  (!o.tagIds.length || o.tagIds.some((t) => p.tagIds.includes(t)))
  && (!o.mapCodes.length || (!!p.mapCode && o.mapCodes.some((m) => m.toUpperCase() === p.mapCode!.trim().toUpperCase())))
  && (!o.packageIds.length || o.packageIds.some((k) => onPackages.includes(k)));

/**
 * The properties that already have a service on the books this year, as "property:service": a work order for it
 * that's waiting, scheduled or on hold, or one finished since January. Nobody is offered what they already have.
 */
async function haveService(companyId: string, serviceTypeIds: string[], today: string, propertyIds?: string[]): Promise<Set<string>> {
  if (!serviceTypeIds.length || (propertyIds && !propertyIds.length)) return new Set();
  const rows = await db.selectDistinct({ propertyId: visits.propertyId, serviceTypeId: visitLines.serviceTypeId }).from(visitLines)
    .innerJoin(visits, eq(visits.id, visitLines.visitId))
    .where(and(
      eq(visits.companyId, companyId), inArray(visitLines.serviceTypeId, serviceTypeIds), isNotNull(visits.propertyId),
      propertyIds ? inArray(visits.propertyId, propertyIds) : undefined,
      or(inArray(visits.status, ["open", "on_site", "held"]), and(eq(visits.status, "completed"), gte(visits.date, `${today.slice(0, 4)}-01-01`))),
    ));
  return new Set(rows.map((r) => `${r.propertyId}:${r.serviceTypeId}`));
}

/** The active packages each of these properties is on. */
async function packagesOn(propertyIds: string[]): Promise<Map<string, string[]>> {
  const rows = propertyIds.length ? await db.select({ propertyId: propertyPackages.propertyId, packageId: propertyPackages.packageId }).from(propertyPackages)
    .where(and(inArray(propertyPackages.propertyId, propertyIds), eq(propertyPackages.status, "active"))) : [];
  const by = new Map<string, string[]>();
  for (const r of rows) if (r.packageId) by.set(r.propertyId, [...(by.get(r.propertyId) ?? []), r.packageId]);
  return by;
}

/**
 * The offers these customers see today: one card for each running offer at each property they pay for (never a
 * tenant, a lead or a cancelled customer), where the property doesn't have the service already. One they've added
 * stays, saying where it stands, until it's done. With `record`, each card shown is counted as seen (once).
 */
export async function offersFor(companyId: string, customerIds: string[], today: string, o: { record?: boolean } = {}): Promise<PortalOfferCard[]> {
  if (!customerIds.length) return [];
  const running = await db.select().from(portalOffers)
    .where(and(eq(portalOffers.companyId, companyId), eq(portalOffers.enabled, true), lte(portalOffers.startsOn, today), gte(portalOffers.endsOn, today)))
    .orderBy(asc(portalOffers.endsOn), asc(portalOffers.createdAt));
  if (!running.length) return [];
  const payers = await db.select({ id: customers.id }).from(customers).where(and(eq(customers.companyId, companyId), inArray(customers.id, customerIds), eq(customers.status, "active")));
  const places = (await portalPlaces(companyId, payers.map((c) => c.id))).filter((p) => p.role === "bill_to");
  if (!places.length) return [];
  const propertyIds = places.map((p) => p.propertyId);
  const props = await db.select().from(properties).where(inArray(properties.id, propertyIds));
  const types = await db.select().from(serviceTypes).where(and(eq(serviceTypes.companyId, companyId), inArray(serviceTypes.id, running.map((r) => r.serviceTypeId))));
  const onPackages = await packagesOn(propertyIds);
  const has = await haveService(companyId, types.map((t) => t.id), today, propertyIds);
  const asked = await db.select().from(websiteRequests)
    .where(and(eq(websiteRequests.companyId, companyId), inArray(websiteRequests.offerId, running.map((r) => r.id)), inArray(websiteRequests.propertyId, propertyIds), ne(websiteRequests.status, "spam")));
  const visitIds = asked.map((r) => r.visitId).filter((x): x is string => !!x);
  const became = visitIds.length ? await db.select({ id: visits.id, status: visits.status, date: visits.date, completedAt: visits.completedAt }).from(visits).where(inArray(visits.id, visitIds)) : [];
  const taxOn = !!(await billingSettings(companyId)).taxEnabled;
  const trips = new Map<string, number>();
  const cards: PortalOfferCard[] = [];
  for (const offer of running) {
    const t = types.find((x) => x.id === offer.serviceTypeId);
    if (!t || !t.active) continue;
    for (const place of places) {
      const p = props.find((x) => x.id === place.propertyId);
      if (!p) continue;
      const req = asked.find((r) => r.offerId === offer.id && r.propertyId === p.id);
      const st = req ? requestState(req, became.find((x) => x.id === req.visitId)) : null;
      // Added and done: nothing more to say. Not added: only where it's meant for, and where they don't have it already.
      if (st?.state === "done") continue;
      if (!req && (!meantFor(offer, p, onPackages.get(p.id) ?? []) || has.has(`${p.id}:${t.id}`))) continue;
      if (!trips.has(p.id)) trips.set(p.id, await tripChargeCents(companyId, p.mapCode));
      const trip = trips.get(p.id)!;
      // Once added, the price is the one they were shown then.
      const regular = req ? (req.offerPriceCents == null ? null : req.offerPriceCents + (req.offerDiscountCents ?? 0)) : priceAt(t, p);
      const discount = req ? req.offerDiscountCents ?? 0 : offerDiscountCents(offer, regular, today);
      cards.push({
        id: offer.id, title: offer.title, blurb: offer.blurb, service: t.name, propertyId: p.id, address: place.address,
        regularCents: regular, discountCents: discount, discountUntil: discount > 0 ? offer.discountUntil : null, discountWords: discount > 0 ? offerDiscountWords(offer) : null,
        tripCents: regular == null ? 0 : trip, totalCents: req ? req.priceCents : regular == null ? null : regular - discount + trip, taxed: t.taxable && taxOn,
        mode: offer.mode as OfferMode, endsOn: offer.endsOn, state: st?.state ?? "open", day: st?.day ?? null,
      });
    }
  }
  const shown = cards.slice(0, CARDS_MAX);
  if (o.record) {
    const fresh = shown.filter((c) => c.state === "open").map((c) => ({ companyId, offerId: c.id, propertyId: c.propertyId, customerId: places.find((p) => p.propertyId === c.propertyId)!.customerId }));
    if (fresh.length) await db.insert(portalOfferViews).values(fresh).onConflictDoNothing();
  }
  return shown;
}

/**
 * A customer adds an offer for one of their properties. It's filed as a request from the portal (a note on their
 * timeline, a line on the office's list) at the price they were shown. An offer set to go straight on becomes a work
 * order on the waiting list at once; one set for approval, or one with no price to show, waits for the office.
 */
export async function acceptOffer(companyId: string, customerIds: string[], offerId: string, body: { propertyId: string; totalCents: number | null }): Promise<{ state: PortalOfferCard["state"]; listed: boolean }> {
  const today = await companyToday(companyId);
  const card = (await offersFor(companyId, customerIds, today)).find((c) => c.id === offerId && c.propertyId === body.propertyId);
  if (!card) throw new HttpError(404, "That offer isn't available any more");
  if (card.state !== "open") throw new HttpError(409, "You've already added this one");
  if ((card.totalCents ?? null) !== (body.totalCents ?? null)) throw new HttpError(409, "The price has changed since this page was opened. Refresh the page and take another look");
  const [offer] = await db.select().from(portalOffers).where(and(eq(portalOffers.id, offerId), eq(portalOffers.companyId, companyId)));
  const place = (await portalPlaces(companyId, customerIds)).find((p) => p.propertyId === card.propertyId && p.role === "bill_to");
  if (!offer || !place) throw new HttpError(404, "That offer isn't available any more");
  const [c] = await db.select().from(customers).where(eq(customers.id, place.customerId));
  const [p] = await db.select().from(properties).where(eq(properties.id, place.propertyId));
  const priced = card.regularCents != null;
  const straight = offer.mode === "waitlist" && priced;
  const parts = [card.discountCents ? `${money(card.regularCents!)} less ${money(card.discountCents)} off` : null, card.tripCents ? `${card.discountCents ? "plus" : "with"} a ${money(card.tripCents)} trip charge` : null].filter(Boolean).join(", ");
  const note = [
    `Customer portal: added the offer "${offer.title}".`,
    `${card.service} at ${card.address}.`,
    priced ? `Price shown: ${money(card.totalCents!)}${parts ? ` (${parts})` : ""}${card.taxed ? ", before sales tax" : ""}.` : "No price was shown (the lawn isn't measured), so they asked for one.",
    straight ? null : priced ? "It waits for the office's approval." : null,
  ].filter(Boolean).join("\n");
  let made: typeof websiteRequests.$inferSelect;
  try {
    made = await db.transaction(async (tx) => {
      const [n] = await tx.insert(customerNotes).values({ companyId, customerId: c.id, kind: "note", body: note }).returning();
      const [r] = await tx.insert(websiteRequests).values({
        companyId, kind: "portal", name: customerName(c), phone: c.phone ?? c.altPhone ?? "", email: c.email, street: p.street ?? "", city: p.city ?? null, zip: p.zip ?? null,
        services: [card.service], message: null, status: "new", customerId: c.id, propertyId: p.id, matchedExisting: true, noteId: n.id, tokenHash: sha256(`portal-offer:${n.id}`),
        serviceTypeIds: [offer.serviceTypeId], priceCents: card.totalCents,
        offerId: offer.id, offerPriceCents: priced ? card.regularCents! - card.discountCents : null, offerDiscountCents: card.discountCents,
      }).returning();
      return r;
    });
  } catch (e) {
    // Two taps at once: the first one stands.
    if ((e as { code?: string }).code === "23505" || /website_requests_offer_idx/.test(String((e as Error).message))) throw new HttpError(409, "You've already added this one");
    throw e;
  }
  let listed = false;
  if (straight) {
    try { await workOrderFromRequest(companyId, made.id, null); listed = true; } catch { /* it stays on the office's list to do by hand */ }
  }
  notify(companyId, await staffWithRole(companyId, "manager", "customers"), {
    kind: "customers.portal_offer", title: `Portal: a customer added the offer "${offer.title}"`,
    body: `${customerName(c)}, ${card.address}. ${listed ? "It's on the waiting list." : priced ? "It's waiting for your approval under Marketing → Website." : "They asked for a price: it's under Marketing → Website."}`,
    link: { screen: "website-requests" },
  });
  return { state: listed ? "listed" : "received", listed };
}

/** How many properties an offer would show at today, were it switched on: paid for by a customer, meant for, and without the service already. */
export async function offerAudience(companyId: string, offer: Narrowing & { serviceTypeId: string }, today: string): Promise<number> {
  const rows = await db.selectDistinct({ id: properties.id, tagIds: properties.tagIds, mapCode: properties.mapCode }).from(properties)
    .innerJoin(propertyAssignments, and(eq(propertyAssignments.propertyId, properties.id), eq(propertyAssignments.role, "bill_to"), isNull(propertyAssignments.endDate)))
    .innerJoin(customers, and(eq(customers.id, propertyAssignments.customerId), eq(customers.status, "active")))
    .where(and(eq(properties.companyId, companyId), ne(properties.status, "cancelled")));
  if (!rows.length) return 0;
  let onPackage: Set<string> | null = null;
  if (offer.packageIds.length) {
    const on = await db.select({ propertyId: propertyPackages.propertyId }).from(propertyPackages)
      .where(and(eq(propertyPackages.companyId, companyId), eq(propertyPackages.status, "active"), inArray(propertyPackages.packageId, offer.packageIds)));
    onPackage = new Set(on.map((r) => r.propertyId));
  }
  const has = await haveService(companyId, [offer.serviceTypeId], today);
  return rows.filter((p) => meantFor({ ...offer, packageIds: [] }, p, []) && (!onPackage || onPackage.has(p.id)) && !has.has(`${p.id}:${offer.serviceTypeId}`)).length;
}

/** What an offer may name: a service the company does, and its own tags, Map Codes and packages (anything else is dropped). */
async function checked(companyId: string, body: PortalOfferInput) {
  const [t] = await db.select({ id: serviceTypes.id }).from(serviceTypes).where(and(eq(serviceTypes.id, body.serviceTypeId), eq(serviceTypes.companyId, companyId), eq(serviceTypes.kind, "service"), eq(serviceTypes.active, true)));
  if (!t) throw new HttpError(400, "Pick a service you offer");
  const tags = body.tagIds.length ? await db.select({ id: crmTags.id }).from(crmTags).where(and(eq(crmTags.companyId, companyId), inArray(crmTags.id, body.tagIds))) : [];
  const packs = body.packageIds.length ? await db.select({ id: packages.id }).from(packages).where(and(eq(packages.companyId, companyId), inArray(packages.id, body.packageIds))) : [];
  const codes = body.mapCodes.length ? await db.select({ code: mapCodes.code }).from(mapCodes).where(eq(mapCodes.companyId, companyId)) : [];
  const known = new Map(codes.map((c) => [c.code.toUpperCase(), c.code]));
  const noDiscount = body.discountKind === "none";
  return {
    title: body.title, blurb: body.blurb, serviceTypeId: body.serviceTypeId, startsOn: body.startsOn, endsOn: body.endsOn, mode: body.mode,
    discountKind: body.discountKind, discountValue: noDiscount ? 0 : body.discountValue, discountUntil: noDiscount ? null : body.discountUntil,
    tagIds: tags.map((x) => x.id), packageIds: packs.map((x) => x.id), mapCodes: [...new Set(body.mapCodes.map((m) => known.get(m.toUpperCase())).filter((x): x is string => !!x))],
  };
}

export async function createOffer(companyId: string, body: PortalOfferInput, by: string) {
  const [row] = await db.insert(portalOffers).values({ companyId, ...(await checked(companyId, body)), enabled: false, createdById: by }).returning();
  return row;
}
export async function updateOffer(companyId: string, id: string, body: PortalOfferInput) {
  const [row] = await db.update(portalOffers).set({ ...(await checked(companyId, body)), updatedAt: new Date() }).where(and(eq(portalOffers.id, id), eq(portalOffers.companyId, companyId))).returning();
  if (!row) throw new HttpError(404, "Offer not found");
  return row;
}

/** The office's page: every offer with how it's doing, and what an offer can be made from. */
export async function offersPage(companyId: string) {
  const today = await companyToday(companyId);
  const offers = await db.select().from(portalOffers).where(eq(portalOffers.companyId, companyId)).orderBy(sql`${portalOffers.endsOn} desc`, sql`${portalOffers.createdAt} desc`);
  const types = await db.select().from(serviceTypes).where(and(eq(serviceTypes.companyId, companyId), eq(serviceTypes.kind, "service"))).orderBy(asc(serviceTypes.sortOrder), asc(serviceTypes.name));
  const seen = offers.length ? await db.select({ offerId: portalOfferViews.offerId, n: sql<number>`count(*)::int` }).from(portalOfferViews).where(inArray(portalOfferViews.offerId, offers.map((x) => x.id))).groupBy(portalOfferViews.offerId) : [];
  const added = offers.length ? await db.select({
    offerId: websiteRequests.offerId, n: sql<number>`count(*)::int`, listed: sql<number>`count(${websiteRequests.visitId})::int`,
    waiting: sql<number>`count(*) filter (where ${websiteRequests.visitId} is null and ${websiteRequests.status} = 'new')::int`, cents: sql<number>`coalesce(sum(${websiteRequests.priceCents}), 0)::int`,
  }).from(websiteRequests).where(and(eq(websiteRequests.companyId, companyId), inArray(websiteRequests.offerId, offers.map((x) => x.id)), ne(websiteRequests.status, "spam"))).groupBy(websiteRequests.offerId) : [];
  const tags = await db.select({ id: crmTags.id, name: crmTags.name }).from(crmTags).where(and(eq(crmTags.companyId, companyId), eq(crmTags.archived, false))).orderBy(asc(crmTags.name));
  const codes = await db.select({ code: mapCodes.code, name: mapCodes.name }).from(mapCodes).where(eq(mapCodes.companyId, companyId)).orderBy(asc(mapCodes.code));
  const packs = await db.select({ id: packages.id, name: packages.name }).from(packages).where(and(eq(packages.companyId, companyId), eq(packages.active, true))).orderBy(asc(packages.sortOrder), asc(packages.name));
  return {
    today,
    offers: await Promise.all(offers.map(async (x) => {
      const a = added.find((r) => r.offerId === x.id);
      const ended = today > x.endsOn;
      return {
        ...x, service: types.find((t) => t.id === x.serviceTypeId)?.name ?? "A service that's since been removed",
        running: offerRunning(x, today), ended, starts: today < x.startsOn,
        // Who would see it today (not worked out once its days are over).
        wouldSee: ended ? null : await offerAudience(companyId, x, today),
        seen: seen.find((r) => r.offerId === x.id)?.n ?? 0, added: a?.n ?? 0, listed: a?.listed ?? 0, waiting: a?.waiting ?? 0, addedCents: a?.cents ?? 0,
      };
    })),
    services: types.filter((t) => t.active).map((t) => ({ id: t.id, name: t.name, price: describePricing(t as unknown as PricedService), bySize: t.pricing !== "flat" })),
    tags, mapCodes: codes, packages: packs,
  };
}
