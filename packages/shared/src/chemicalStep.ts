import { round3 } from "./rateEntry";

/**
 * The tech's chemicals step (phone app and website): the rate per 1,000 sq ft, the amount used on the area treated,
 * the spray that carried it, and the label maximum. Rates are product per 1,000 sq ft in the product's unit; the
 * method only sets the water (gallons of spray per 1,000 sq ft), so the mix strength is rate ÷ gallons per 1,000.
 */

const finite = (n: number | null | undefined): n is number => n != null && Number.isFinite(n);
/** A rate as the step shows it: to 3 decimals (0.735). */
export const fmtStepRate = (n: number | null | undefined) => (finite(n) ? String(round3(n)) : "");
/** An amount used: 2 decimals (27.11), 3 under 1 so small amounts keep their size (0.054). */
export const fmtStepAmount = (n: number | null | undefined) => (!finite(n) ? "" : String(Math.abs(n) < 1 ? round3(n) : Math.round(n * 100) / 100));
/** Gallons of spray: 2 decimals. */
export const fmtGallons = (n: number | null | undefined) => (finite(n) ? String(Math.round(n * 100) / 100) : "");

/** Product used on an area at a rate per 1,000 sq ft. */
export const amountOn = (ratePer1000: number, areaSqFt: number) => (ratePer1000 * areaSqFt) / 1000;
/** Gallons of spray that carried an amount, at the rate the tank was mixed for and the method's gallons per 1,000. */
export const sprayFor = (amount: number, ratePer1000: number, galPer1000: number | null | undefined) =>
  galPer1000 && ratePer1000 > 0 ? (amount * galPer1000) / ratePer1000 : null;
/** Product in so many gallons of spray, mixed for that rate and method. */
export const amountInSpray = (gallons: number, ratePer1000: number, galPer1000: number | null | undefined) =>
  galPer1000 ? (gallons * ratePer1000) / galPer1000 : null;
/** How much product goes in each gallon of water for a rate at a method's spray volume (a 1 gal backpack: the rate itself). */
export const perGallonOf = (ratePer1000: number, galPer1000: number | null | undefined) => (galPer1000 ? ratePer1000 / galPer1000 : null);

/**
 * What an amount works out to per 1,000 sq ft on the area treated, whether it's noticeably different from the rate
 * (more than 1%: a tech who typed the amount or the gallons), and whether the rate or what it works out to is over
 * the label maximum.
 */
export function checkApplied(o: { ratePer1000: number; amount: number; areaSqFt: number | null; labelMaxPer1000?: number | null }) {
  const actual = o.areaSqFt && o.areaSqFt > 0 && finite(o.amount) ? (o.amount * 1000) / o.areaSqFt : null;
  const differs = actual != null && o.ratePer1000 > 0 && Math.abs(actual - o.ratePer1000) / o.ratePer1000 > 0.01;
  const highest = Math.max(finite(o.ratePer1000) ? o.ratePer1000 : 0, actual ?? 0);
  const over = o.labelMaxPer1000 != null && round3(highest) > round3(o.labelMaxPer1000);
  return { actual, differs, over, highest };
}

/**
 * The methods to show first for a product: the spray methods for one that's sprayed (every spray volume the company
 * uses), the dry ones for one that's spread. The rest wait under Other. With no kind (an older server) all show.
 */
export function methodsFor<M extends { id: string; galPer1000: number | null }>(methods: M[], applied: "spray" | "dry" | null | undefined) {
  if (!applied) return { main: methods, other: [] as M[] };
  const wet = applied === "spray";
  const main = methods.filter((m) => (m.galPer1000 != null) === wet);
  return main.length ? { main, other: methods.filter((m) => !main.includes(m)) } : { main: methods, other: [] as M[] };
}

/**
 * The Spray Mix Calculator: how much ground a tank covers at a spray method's gallons per 1,000 sq ft, and the
 * product each needs for it at its rate per 1,000 sq ft (the same rate techs record with). A 100 gal tank at
 * 2 gal per 1,000 covers 50,000 sq ft; at 0.735 oz per 1,000 that's 36.75 oz.
 */
export const tankCoversSqFt = (tankGallons: number, galPer1000: number | null | undefined) =>
  galPer1000 && galPer1000 > 0 && Number.isFinite(tankGallons) && tankGallons > 0 ? (tankGallons / galPer1000) * 1000 : null;
export const productForTank = (ratePer1000: number, coveredSqFt: number) => (ratePer1000 * coveredSqFt) / 1000;
