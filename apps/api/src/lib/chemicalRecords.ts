import { and, asc, desc, eq, inArray, isNull, lte } from "drizzle-orm";
import {
  TREATED_AREA_LABELS, asTreatedArea, customerName, dilutionPerGal, formatAddress, isTreatedArea, lineSqFt, recordIssues, tankMixGallons, targetsText,
  type ChemicalCompletion, type TreatedArea,
} from "@crewdesk/shared";
import { localParts } from "./tz";
import { db } from "../db";
import {
  applicationRecordProducts, applicationRecords, applicatorCerts, companies, customers, employees, productLabels, products,
  properties, serviceTypes, visitLines, visitProducts, visits,
} from "../db/schema";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** The label in force on a day: the newest uploaded by the end of that day. */
async function labelOn(tx: Tx, productId: string, day: string) {
  const [l] = await tx.select({ id: productLabels.id }).from(productLabels)
    .where(and(eq(productLabels.productId, productId), lte(productLabels.createdAt, new Date(`${day}T23:59:59.999Z`))))
    .orderBy(desc(productLabels.createdAt)).limit(1);
  if (l) return l.id;
  // A label added later still documents the product; the newest one is better than none.
  const [any] = await tx.select({ id: productLabels.id }).from(productLabels).where(eq(productLabels.productId, productId)).orderBy(desc(productLabels.createdAt)).limit(1);
  return any?.id ?? null;
}

/**
 * Makes the chemical application records for a completed work order, from what it applied (its saved
 * products) and who, where, when: OAC 35:30-17-21(a). One record per treated area (Lawn, Trees &
 * Shrubs, Bare Ground), each with its own site, area, tank mix and products. Only work orders that
 * applied a product kept in records, or have a chemical service, get any. Called in the completion's
 * transaction, after the products are saved. Returns the records' ids (none when none was needed).
 */
export async function createApplicationRecord(tx: Tx, visitId: string, companyId: string, said?: ChemicalCompletion | null) {
  const [v] = await tx.select().from(visits).where(eq(visits.id, visitId));
  if (!v) return [];
  const lines = await tx.select({ chemical: serviceTypes.chemical, site: serviceTypes.applicationSite, serviceArea: serviceTypes.treatedArea, treatedArea: visitLines.treatedArea, lawnArea: visitLines.lawnArea, lawnAreaSqFt: visitLines.lawnAreaSqFt })
    .from(visitLines).innerJoin(serviceTypes, eq(serviceTypes.id, visitLines.serviceTypeId))
    .where(eq(visitLines.visitId, visitId)).orderBy(asc(visitLines.sortOrder));
  const used = await tx.select({ vp: visitProducts, p: products })
    .from(visitProducts)
    .innerJoin(products, eq(products.id, visitProducts.productId))
    .where(eq(visitProducts.visitId, visitId)).orderBy(asc(visitProducts.sortOrder));
  const kept = used.filter((u) => u.p.trackRecords || u.p.productType === "adjuvant");
  if (!kept.length && !lines.some((l) => l.chemical)) return [];

  const [co] = await tx.select().from(companies).where(eq(companies.id, companyId));
  const tz = co?.timezone ?? "America/Chicago";
  const [cust] = await tx.select().from(customers).where(eq(customers.id, v.customerId));
  const [prop] = v.propertyId ? await tx.select().from(properties).where(eq(properties.id, v.propertyId)) : [];
  const applicatorId = v.finishedById;
  const [emp] = applicatorId ? await tx.select({ first: employees.firstName, last: employees.lastName }).from(employees).where(eq(employees.id, applicatorId)) : [];
  const [cert] = applicatorId ? await tx.select().from(applicatorCerts).where(eq(applicatorCerts.employeeId, applicatorId)) : [];

  const appliedOn = v.date ?? localParts(v.completedAt ?? new Date(), tz).date;
  const custAddress = cust?.billingStreet ? formatAddress({ street: cust.billingStreet, city: cust.billingCity, state: cust.billingState, zip: cust.billingZip }) : prop ? formatAddress(prop) : null;
  const header = {
    companyId, visitId, visitNumber: v.number,
    companyName: co?.name ?? "", companyAddress: co?.addressLine1 ? formatAddress({ street: co.addressLine1, city: co.city, state: co.state, zip: co.zip }) : null,
    companyLicenseNo: co?.pesticideLicenseNo ?? null,
    applicatorId, applicatorName: emp ? `${emp.first} ${emp.last}`.trim() : "Unknown",
    applicatorCertNo: cert?.certNo ?? null, applicatorCertExpires: cert?.expiresOn ?? null,
    customerId: v.customerId, customerName: cust ? customerName(cust) : "Unknown", customerAddress: custAddress,
    propertyId: v.propertyId, siteAddress: prop ? formatAddress(prop) : null,
    appliedOn, startedAt: v.startedAt, stoppedAt: v.completedAt, lat: v.completedLat, lng: v.completedLng,
  };

  // The treated areas, in the order the work order lists them: its chemical lines', then any a product went on.
  // A product saved before treated areas goes on the first.
  const chem = lines.filter((l) => l.chemical);
  const first = asTreatedArea((chem[0] ?? lines[0])?.treatedArea);
  const areaOf = (u: (typeof kept)[number]) => (isTreatedArea(u.vp.treatedArea) ? u.vp.treatedArea : first);
  const keys = [...new Set<TreatedArea>([...chem.map((l) => asTreatedArea(l.treatedArea)), ...kept.map(areaOf)])];
  if (!keys.length) keys.push(first);
  const ids: string[] = [];
  for (const k of keys) {
    const mine = kept.filter((u) => areaOf(u) === k);
    const lineHere = lines.filter((l) => asTreatedArea(l.treatedArea) === k);
    if (!mine.length && !lineHere.some((l) => l.chemical)) continue;
    const productRows = [];
    for (const [i, u] of mine.entries()) {
      productRows.push({
        productId: u.p.id, tradeName: u.vp.productName, epaRegNo: u.vp.epaRegNo, productType: u.p.productType, restrictedUse: u.p.restrictedUse,
        rateName: u.vp.rateName, ratePer1000: u.vp.amountPer1000, unit: u.vp.unit,
        dilutionPerGal: dilutionPerGal(u.vp.amountPer1000, u.vp.carrierGalPer1000), carrierGalPer1000: u.vp.carrierGalPer1000 ?? null, methodName: u.vp.methodName, mixName: u.vp.mixName,
        amount: u.vp.amount, targets: targetsText(u.p.targets), reiHours: u.p.reiHours, labelId: await labelOn(tx, u.p.id, appliedOn), sortOrder: i,
        requiredAdjuvant: u.p.requiredAdjuvant, requiredDriftAgent: u.p.requiredDriftAgent,
      });
    }
    // 17: what its products were applied over, else what its lines cover (the lawn's size for the lawn).
    const lineSize = lineHere.map((l) => lineSqFt(l, prop)).filter((x): x is number => x != null && x > 0);
    const area = mine[0]?.vp.areaSqFt || (lineSize.length ? Math.max(...lineSize) : null) || (k === "lawn" ? prop?.lawnSqFt ?? null : null);
    // 16: what the tech typed for this area; else the service's site wording (on a line treating what the service usually does); else the area's name.
    const typed = said?.areas?.find((a) => a.treatedArea === k)?.site ?? (keys.length === 1 && !said?.areas?.length ? said?.site : null);
    const site = typed || lineHere.find((l) => l.site && asTreatedArea(l.serviceArea) === k)?.site || TREATED_AREA_LABELS[k];
    const rec = { ...header, treatedArea: k, site, areaSqFt: area, tankMixGal: tankMixGallons(productRows, area) };
    const issues = recordIssues({ ...rec, products: productRows });
    const [row] = await tx.insert(applicationRecords).values({ ...rec, issues }).returning({ id: applicationRecords.id });
    if (productRows.length) {
      await tx.insert(applicationRecordProducts).values(productRows.map(({ requiredAdjuvant: _a, requiredDriftAgent: _d, ...p }) => ({ ...p, recordId: row.id })));
    }
    ids.push(row.id);
  }
  return ids;
}

/** A reopened work order: its record is voided (kept, never deleted); completing it again makes a new one. */
export async function voidApplicationRecords(tx: Tx, visitId: string, reason: string) {
  await tx.update(applicationRecords).set({ voidedAt: new Date(), voidReason: reason, updatedAt: new Date() })
    .where(and(eq(applicationRecords.visitId, visitId), isNull(applicationRecords.voidedAt)));
}

/** Re-checks a record after a correction (with the label requirements of its products as they are now). */
export async function refreshIssues(tx: Tx, recordId: string) {
  const [r] = await tx.select().from(applicationRecords).where(eq(applicationRecords.id, recordId));
  const ps = await tx.select().from(applicationRecordProducts).where(eq(applicationRecordProducts.recordId, recordId));
  const ids = ps.map((p) => p.productId).filter((x): x is string => !!x);
  const req = new Map((ids.length ? await tx.select({ id: products.id, a: products.requiredAdjuvant, d: products.requiredDriftAgent }).from(products).where(inArray(products.id, ids)) : []).map((p) => [p.id, p]));
  const issues = recordIssues({ ...r, products: ps.map((p) => ({ ...p, requiredAdjuvant: p.productId ? req.get(p.productId)?.a : null, requiredDriftAgent: p.productId ? req.get(p.productId)?.d : null })) });
  await tx.update(applicationRecords).set({ issues, updatedAt: new Date() }).where(eq(applicationRecords.id, recordId));
  return issues;
}
