/**
 * Service Autopilot → Crewdesk import.
 *
 *   pnpm --filter @crewdesk/api import:sa -- --company <id|name> --dir <folder of CSVs> [--dry-run] [--only customers,packages,ledger,history]
 *                                           [--decisions review_decisions.csv] [--since 2020-01-01]
 *
 * `history` (not in the default set; run after the ledger) makes a completed work order from every service line on
 * every imported invoice, so each property's History, "Last serviced", the minimum-days rules and this season's
 * package rounds ("done", not "missed") are as they were in Service Autopilot.
 *
 * The folder holds the CSVs the migration workbooks were built from: customers.csv, properties.csv,
 * package_catalogue.csv, packages.csv, package_rounds.csv, invoice_details.csv, invoice_lines.csv, payments.csv,
 * payment_allocations.csv, transactions.csv (credit memos) and client_notes.csv.
 *
 * Idempotent: every Service Autopilot id that becomes a Crewdesk row is remembered in import_links, so running
 * the import again (after fixing the Review sheet, say) updates what exists and adds what's new.
 *
 * Optional review decisions (CSV with columns action,a,b):
 *   merge,SA-0538,SA-0540          customer b's properties join customer a; b is not created
 *   split,SA-0586,<SA ClientID>    that SA record becomes a customer of its own
 */
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import { PROPERTY_BUILTIN_FIELDS, resolveLawnArea } from "@crewdesk/shared";
import { db, pool } from "./db";
import {
  companies, crews, customerContacts, customFields, customerCredits, customers, importLinks, invoiceLines, invoicePayments, invoices,
  packageLines, packages, properties, propertyPackageRounds, propertyPackages, serviceTypes, techNotes, visitLines, visits,
} from "./db/schema";
import { applyCredit, nextCreditNumber } from "./lib/credits";
import { assignCustomer, nextCustomerNumber, type Tx } from "./lib/crm";
import { refreshInvoice } from "./lib/invoices";
import { companyToday } from "./lib/payRates";

const SOURCE = "service_autopilot";

// ---------- arguments ----------
const argv = process.argv.slice(2);
const arg = (name: string) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : undefined; };
const flag = (name: string) => argv.includes(`--${name}`);
const DIR = arg("dir") ?? ".";
const DRY = flag("dry-run");
const ONLY = new Set((arg("only") ?? "customers,packages,ledger").split(",").map((s) => s.trim()));
const SINCE = arg("since") ?? "";
const companyArg = arg("company");
if (!companyArg) { console.error("Give --company <id or name>"); process.exit(1); }

// ---------- CSV ----------
/** RFC 4180 parser working by slices (char-by-char concatenation costs ~4× the memory on these 20 MB files).
 *  `keep` names the columns worth holding on to; the rest are dropped as rows are built. */
function parseCsv(text: string, keep?: readonly string[]): Record<string, string>[] {
  const rows: string[][] = []; let row: string[] = []; let i = 0; const n = text.length;
  while (i < n) {
    let cell: string;
    if (text[i] === '"') {
      let j = i + 1; let s = "";
      for (;;) { const k = text.indexOf('"', j); if (k < 0) { s += text.slice(j); j = n; break; } s += text.slice(j, k); if (text[k + 1] === '"') { s += '"'; j = k + 2; } else { j = k + 1; break; } }
      cell = s; i = j;
    } else {
      let j = i; while (j < n && text[j] !== "," && text[j] !== "\n" && text[j] !== "\r") j++;
      cell = text.slice(i, j); i = j;
    }
    row.push(cell);
    if (i >= n) { rows.push(row); break; }
    const c = text[i];
    if (c === ",") { i++; if (i >= n) { row.push(""); rows.push(row); } continue; }
    if (c === "\r") i++;
    if (text[i] === "\n") i++;
    rows.push(row); row = [];
  }
  const [head, ...body] = rows.filter((r) => r.length > 1 || (r.length === 1 && r[0] !== ""));
  const idx = head.map((h, k) => [h, k] as const).filter(([h]) => !keep || keep.includes(h));
  return body.map((r) => { const o: Record<string, string> = {}; for (const [h, k] of idx) o[h] = r[k] ?? ""; return o; });
}
const load = (name: string, required = true, keep?: readonly string[]) => {
  const p = resolve(DIR, name);
  if (!existsSync(p)) { if (required) throw new Error(`Missing ${p}`); return [] as Record<string, string>[]; }
  return parseCsv(readFileSync(p, "utf8"), keep);
};
const num = (s: string | undefined) => { const n = Number(String(s ?? "").replace(/[$,]/g, "")); return s === "" || s == null || Number.isNaN(n) ? null : n; };
const cents = (s: string | number | null | undefined) => { const n = typeof s === "number" ? s : num(s as string); return n == null ? 0 : Math.round(n * 100); };
const bool = (s: string | undefined) => /^(true|yes|1)$/i.test(s ?? "");
const blank = (s: string | undefined) => (s && s.trim() ? s.trim() : null);
let today = new Date().toISOString().slice(0, 10); // replaced by the company's own date once it is known
const noon = (d: string) => new Date(`${d}T18:00:00Z`); // midday in Oklahoma, so the date reads the same there

// ---------- company ----------
const [company] = /^[0-9a-f-]{36}$/i.test(companyArg) ? await db.select().from(companies).where(eq(companies.id, companyArg))
  : await db.select().from(companies).where(sql`lower(${companies.name}) = ${companyArg.toLowerCase()}`);
if (!company) { console.error(`No company "${companyArg}"`); process.exit(1); }
const companyId = company.id;
today = await companyToday(companyId);

// ---------- links ----------
const links = new Map<string, string>(); // `${kind}:${externalId}` -> localId
for (const l of await db.select().from(importLinks).where(and(eq(importLinks.companyId, companyId), eq(importLinks.source, SOURCE)))) links.set(`${l.kind}:${l.externalId}`, l.localId);
// Customers deleted in Crewdesk since they were imported (an admin removing a stale lead, say) stay deleted: their link
// is kept as a marker and the SA record, with its properties, packages and ledger, is skipped on every later run.
const goneCustomers = new Set<string>(); // SA customer keys
{
  const live = new Set((await db.select({ id: customers.id }).from(customers).where(eq(customers.companyId, companyId))).map((r) => r.id));
  for (const [k, v] of links) if (k.startsWith("customer:") && !live.has(v)) { goneCustomers.add(k.slice("customer:".length)); links.delete(k); }
}
const linked = (kind: string, ext: string) => links.get(`${kind}:${ext}`);
async function link(tx: Tx, kind: string, ext: string, localId: string) {
  links.set(`${kind}:${ext}`, localId);
  if (!DRY) await tx.insert(importLinks).values({ companyId, source: SOURCE, kind, externalId: ext, localId }).onConflictDoNothing();
}

const report: Record<string, number> = {};
const bump = (k: string, n = 1) => { report[k] = (report[k] ?? 0) + n; };
const warnings: string[] = [];
const warn = (s: string) => { if (warnings.length < 500) warnings.push(s); bump("warnings"); };

// ---------- review decisions ----------
const mergeInto = new Map<string, string>(); // customer key -> surviving key
const splitOut = new Map<string, string>();  // SA ClientID -> new customer key
if (arg("decisions") && !existsSync(resolve(DIR, arg("decisions")!))) { console.error(`Decisions file not found: ${resolve(DIR, arg("decisions")!)}`); process.exit(1); }
const decisionRows = load(arg("decisions") ?? "review_decisions.csv", false);
for (const d of decisionRows) {
  const action = (d.action ?? "").trim().toLowerCase();
  if (action === "merge" && d.a && d.b) mergeInto.set(d.b.trim(), d.a.trim());
  else if (action === "split" && d.a && d.b) splitOut.set(d.b.trim(), `${d.a.trim()}:${d.b.trim().slice(0, 8)}`);
}
// Decisions that already shaped this company (every split-off customer exists, no merged-away key has a customer of its
// own) are fine to keep passing on later runs; new or changed ones after the ledger is in would strand its invoices.
const decisionsApplied = [...splitOut.values()].every((k) => links.has(`customer:${k}`)) && [...mergeInto.keys()].every((k) => !links.has(`customer:${k}`));
if ((mergeInto.size || splitOut.size) && !decisionsApplied && [...links.keys()].some((k) => k.startsWith("invoice:"))) {
  console.error("Review decisions (merge/split) can only be applied before the ledger is imported: the invoices, payments and credits already in Crewdesk would not follow the customers. Start from a clean company, or drop the decisions file.");
  process.exit(1);
}
const resolveKey = (key: string, clientId: string) => { if (splitOut.has(clientId)) return splitOut.get(clientId)!; let k = key; for (let i = 0; i < 10 && mergeInto.has(k); i++) k = mergeInto.get(k)!; return k; };

// ---------- data ----------
const custRows = load("customers.csv");
const propRows = load("properties.csv");
const catalogue = ONLY.has("packages") ? load("package_catalogue.csv") : [];
const pkgRows = ONLY.has("packages") ? load("packages.csv") : [];
const roundRows = ONLY.has("packages") ? load("package_rounds.csv") : [];
const pkgNoteRows = ONLY.has("packages") ? load("package_notes.csv", false) : [];
const invRows = ONLY.has("ledger") || ONLY.has("history") ? load("invoice_details.csv", true, ["Invoice #", "Invoice Date", "Due Date", "Sales Tax", "Total", "PO Number", "Memo", "SA Invoice ID", "SA ClientID"]) : [];
const lineRows = ONLY.has("ledger") || ONLY.has("history") ? load("invoice_lines.csv", true, ["Item", "Item Type", "Rate", "Rate Type", "Qty", "Line Total", "Line Date", "Hours", "Crew", "SA Invoice ID"]) : [];
const payRows = ONLY.has("ledger") ? load("payments.csv", true, ["Date", "Amount", "Method", "Detail", "Reference #", "Memo", "Applied", "Unapplied", "Voided", "Refunded", "Refund Amount", "SA Payment ID", "SA ClientID"]) : [];
const allocRows = ONLY.has("ledger") ? load("payment_allocations.csv", true, ["Amount Applied", "SA Payment ID", "SA Invoice ID"]) : [];
const txRows = ONLY.has("ledger") ? load("transactions.csv", true, ["Date", "Type", "Number / Ref", "Amount", "Invoice Balance", "Credit Applied", "SA Transaction ID", "SA ClientID"]) : [];
const noteRows = load("client_notes.csv", false);
const aliasRows = load("aliases.csv", false);
const keptFor = new Map(aliasRows.filter((a) => a["Kept SA ClientID"]).map((a) => [a["SA ClientID"], a["Kept SA ClientID"]]));

// Which SA ClientIDs belong to which customer key, after review decisions.
const keyOfClient = new Map<string, string>();
for (const c of custRows) for (const cid of c["SA ClientIDs"].split(",").map((s) => s.trim()).filter(Boolean)) keyOfClient.set(cid, resolveKey(c["Customer Key"], cid));
const custByKey = new Map(custRows.map((c) => [c["Customer Key"], c]));
const clientsOfKey = new Map<string, string[]>();
for (const [cid, k] of keyOfClient) clientsOfKey.set(k, [...(clientsOfKey.get(k) ?? []), cid]);
const notesByClient = new Map(noteRows.map((n) => [n["SA ClientID"], n]));

/** The Crewdesk property for an SA record: its own, the kept twin's for a duplicate-address record, or (for a record
 *  with no service address, like a master account) the customer's property when there is exactly one. */
function propertyFor(clientId: string): string | null {
  const own = linked("property", clientId) ?? (keptFor.has(clientId) ? linked("property", keptFor.get(clientId)!) : undefined);
  if (own) return own;
  const key = keyOfClient.get(clientId);
  const siblings = key ? (clientsOfKey.get(key) ?? []).map((c) => linked("property", c)).filter((x): x is string => !!x) : [];
  return new Set(siblings).size === 1 ? siblings[0] : null;
}

/** "a@x.com, b@y.com" / "jane@@outlook.com" → clean list of addresses. */
const emails = (v: string | undefined) => (v ?? "").split(/[,;\s]+/).map((e) => e.trim().replace(/@@+/g, "@").toLowerCase()).filter((e) => /^[^@]+@[^@]+\.[^@]+$/.test(e));

// Card tokens can't leave Service Autopilot, so nobody arrives with a card on file: SA's autopay customers come in as
// card payers with autopay OFF (their SA bill type "AUTOPAY" stays in the custom field for re-enrolling them once they
// add a card in Crewdesk). Turning autopay on for a customer with no card would only start failed-payment handling.
const CARD_EXEMPT = "Imported from Service Autopilot: no card on file yet";
/** SA's "Notify Customer Before Service" (TEXT AHEAD / CALL AHEAD / EMAIL AHEAD / N/A) as Crewdesk's pre-visit notification. */
const notifyBeforeOf = (v: string | undefined): "text" | "call" | "email" | null =>
  /text/i.test(v ?? "") ? "text" : /call/i.test(v ?? "") ? "call" : /e-?mail/i.test(v ?? "") ? "email" : null;
const PAYMENT_PREF: Record<string, string> = { autopay: "card", "card on file": "card", check: "check", cash: "cash", other: "other" };
/** Crewdesk's customer kind is who the customer is: a person, a business (named by its company), or an HOA. Whether the
 *  grounds are residential or commercial is the property's own type, set below from SA's account type per record. */
const kindOf = (companyName: string) => (/\bHOA\b|\bPOA\b|homeowner|association/i.test(companyName) ? "hoa" : companyName.trim() ? "commercial" : "residential");
const propertyTypeOf = (saAccountType: string, customerKind: string) => (customerKind === "hoa" ? "HOA" : /commercial/i.test(saAccountType) ? "Commercial" : "Residential");

console.log(`${DRY ? "[dry run] " : ""}Importing into ${company.name} from ${DIR}${decisionRows.length ? ` with ${mergeInto.size} merge and ${splitOut.size} split decisions` : ""}`);

// ============ customers & properties ============
let customFieldIds: Record<string, string> = {};
if (ONLY.has("customers")) {
  await db.transaction(async (tx) => {
    // Custom fields: Turf Type (dropdown), Irrigation, Bareground Areas on properties; SA Bill Type on customers.
    const turfTypes = [...new Set(propRows.map((p) => p["Turf Type"]).filter(Boolean))].sort();
    const wanted: { appliesTo: string; name: string; type: string; options: string[] }[] = [
      { appliesTo: "property", name: "Turf Type", type: "select", options: turfTypes },
      { appliesTo: "property", name: "Irrigation", type: "text", options: [] },
      { appliesTo: "property", name: "Bareground Areas", type: "text", options: [] },
      { appliesTo: "customer", name: "SA Bill Type", type: "text", options: [] },
    ];
    const existing = await tx.select().from(customFields).where(eq(customFields.companyId, companyId));
    for (const w of wanted) {
      let f = existing.find((e) => e.appliesTo === w.appliesTo && e.name.toLowerCase() === w.name.toLowerCase());
      if (!f) {
        if (DRY) { customFieldIds[`${w.appliesTo}:${w.name}`] = randomUUID(); continue; }
        [f] = await tx.insert(customFields).values({ companyId, appliesTo: w.appliesTo, name: w.name, type: w.type, options: w.options, sortOrder: 100 + existing.length }).returning();
        bump("custom fields made");
      } else if (w.type === "select" && !DRY) {
        const opts = [...new Set([...f.options, ...w.options])];
        if (opts.length !== f.options.length) await tx.update(customFields).set({ options: opts }).where(eq(customFields.id, f.id));
      }
      customFieldIds[`${w.appliesTo}:${w.name}`] = f.id;
    }
    // Built-in property fields exist so the sizes and map code show on the property page.
    for (const b of PROPERTY_BUILTIN_FIELDS) {
      if (!existing.some((e) => e.appliesTo === "property" && e.builtin === b.key) && !DRY)
        await tx.insert(customFields).values({ companyId, appliesTo: "property", name: b.name, type: b.type, builtin: b.key, sortOrder: PROPERTY_BUILTIN_FIELDS.indexOf(b) }).onConflictDoNothing();
    }

    // Customers
    const keys = [...new Set([...keyOfClient.values()])];
    for (const key of keys) {
      const srcKey = key.includes(":") ? key.split(":")[0] : key;
      const c0 = custByKey.get(srcKey);
      if (!c0) { warn(`No customer row for ${key}`); continue; }
      const cids = clientsOfKey.get(key) ?? [];
      let c = c0;
      if (key.includes(":")) {
        // A split-off record: its own name comes from the property row ("Last, First (address)"), contact details from the row it was merged with.
        const pr = propRows.find((p) => p["SA ClientID"] === cids[0]); const saName = (pr?.["SA ClientName"] ?? "").replace(/\s*\(.*?\)\s*$/, "").trim();
        const m = /^([^,]+),\s*(.+)$/.exec(saName);
        const saStatus = ({ Client: "active", FormerClient: "cancelled", Lead: "lead", ClosedLead: "cancelled" } as Record<string, string>)[pr?.["SA Type"] ?? ""] ?? c0.Status;
        c = { ...c0, "First Name": m ? m[2].trim() : "", "Last Name": m ? m[1].trim() : "", "Company Name": m ? "" : saName, Status: saStatus, "Office Notes": `Split from ${srcKey} on import` };
      }
      // Crewdesk's `phone` is the cell (texts go there), `altPhone` the other number: SA's cell stays the cell, the first of
      // home/work/other becomes Other Phone, and any beyond that go in the notes rather than onto the wrong line.
      const cell = blank(c["Cell Phone"]);
      const others = [["Home", c["Home Phone"]], ["Work", c["Work Phone"]], ["Other", c["Other Phone"]]].filter(([, v]) => v);
      const extraPhones = others.length > 1 ? `Other numbers: ${others.slice(1).map(([l, v]) => `${l} ${v}`).join(", ")}` : "";
      const notes = [c["Office Notes"], extraPhones, ...cids.map((id) => notesByClient.get(id)?.["Billing Notes"]).filter(Boolean).map((n) => `Billing: ${n}`)].filter(Boolean).join("\n");
      const values = {
        companyId, kind: kindOf(c["Company Name"] ?? ""), firstName: blank(c["First Name"]), lastName: blank(c["Last Name"]), companyName: blank(c["Company Name"]),
        email: emails(c.Email)[0] ?? null, billingEmail: emails(c["Billing Email"])[0] ?? null, phone: cell, altPhone: others[0]?.[1] ?? null,
        billingStreet: blank(c["Billing Street"]), billingCity: blank(c["Billing City"]), billingState: blank(c["Billing State"]) ?? "OK", billingZip: blank(c["Billing Zip"]),
        delivery: c["Invoice Delivery (SA)"]?.toLowerCase().includes("email") && c["Invoice Delivery (SA)"]?.toLowerCase().includes("print") ? ["email", "paper"] : c["Invoice Delivery (SA)"]?.toLowerCase().includes("email") ? ["email"] : ["paper"],
        source: blank(c.Source), notes: blank(notes), status: c.Status, autopay: false,
        // No card could come over from SA, so "card on file required" would block every imported property's work until one
        // is added. Imported customers (and, below, their properties) are exempt; the office lifts the exemption as cards arrive.
        cardExemptReason: CARD_EXEMPT, cardExemptAt: new Date(),
        notifyBefore: notifyBeforeOf(c["Notify Before Service"]) ?? "none",
        preferredPayment: PAYMENT_PREF[c["Preferred Payment (Crewdesk)"]] ?? "other",
        termsDays: /net\s*(\d+)/i.test(c["Billing Terms (SA)"] ?? "") ? Number(/net\s*(\d+)/i.exec(c["Billing Terms (SA)"])![1]) : null,
        custom: { ...(c["Bill Type (SA)"] ? { [customFieldIds["customer:SA Bill Type"]]: c["Bill Type (SA)"] } : {}) } as Record<string, string>,
        updatedAt: new Date(),
        // "Customer since" on their page is the record's creation date: SA's Client Since (a lead's Lead Since) when known.
        ...(blank(c["Client Since"]) || blank(c["Lead Since"]) ? { createdAt: new Date(`${blank(c["Client Since"]) ?? blank(c["Lead Since"])}T12:00:00Z`) } : {}),
      };
      const had = linked("customer", key);
      if (goneCustomers.has(key)) { bump("customers deleted in Crewdesk since import (left deleted)"); continue; }
      if (had) { if (!DRY) await tx.update(customers).set(values).where(eq(customers.id, had)); bump("customers updated"); }
      else {
        const number = DRY ? 0 : await nextCustomerNumber(tx, companyId);
        const id = DRY ? randomUUID() : (await tx.insert(customers).values({ ...values, number }).returning({ id: customers.id }))[0].id;
        await link(tx, "customer", key, id); bump("customers made");
      }
      for (const cid of cids) await link(tx, "client", cid, linked("customer", key)!);
      const extraEmails = [...new Set([...emails(c.Email).slice(1), ...emails(c["Billing Email"]).slice(1)])].filter((e) => e !== (emails(c.Email)[0] ?? ""));
      if (extraEmails.length && !DRY) {
        const customerId = linked("customer", key)!;
        const have = new Set((await tx.select({ email: customerContacts.email }).from(customerContacts).where(eq(customerContacts.customerId, customerId))).map((x) => (x.email ?? "").toLowerCase()));
        for (const e of extraEmails) if (!have.has(e.toLowerCase())) { await tx.insert(customerContacts).values({ companyId, customerId, name: (c["Company Name"] || `${c["First Name"]} ${c["Last Name"]}`).trim() || e, email: e, getsInvoices: true }); bump("extra email addresses made contacts"); }
      }
    }

    // Properties: one per SA record with a service address.
    const addrKey = (street: string | null | undefined, zip: string | null | undefined) => `${(street ?? "").toLowerCase().replace(/\b(drive|dr)\b/g, "dr").replace(/\b(street|st)\b/g, "st").replace(/\b(avenue|ave)\b/g, "ave").replace(/\b(court|ct)\b/g, "ct").replace(/\b(lane|ln)\b/g, "ln").replace(/\b(road|rd)\b/g, "rd").replace(/\b(circle|cir)\b/g, "cir").replace(/\b(place|pl)\b/g, "pl").replace(/[^a-z0-9]/g, "")}|${(zip ?? "").slice(0, 5)}`;
    const importedIds = new Set([...links.entries()].filter(([k]) => k.startsWith("property:")).map(([, v]) => v));
    const existingProps = (await tx.select({ id: properties.id, street: properties.street, zip: properties.zip }).from(properties).where(eq(properties.companyId, companyId))).filter((e) => !importedIds.has(e.id));
    for (const p of propRows) {
      const cid = p["SA ClientID"]; const key = keyOfClient.get(cid);
      if (key && goneCustomers.has(key)) { bump("properties of customers deleted in Crewdesk (skipped)"); continue; }
      const customerId = key && linked("customer", key);
      if (!customerId) { warn(`Property ${p.Street} (${cid}) has no customer`); continue; }
      const custom: Record<string, string> = {};
      if (p["Turf Type"]) custom[customFieldIds["property:Turf Type"]] = p["Turf Type"];
      if (p.Irrigation) custom[customFieldIds["property:Irrigation"]] = p.Irrigation;
      if (p["Bareground Areas"]) custom[customFieldIds["property:Bareground Areas"]] = p["Bareground Areas"];
      const acct = notesByClient.get(cid)?.["Account Notes"];
      const [owner] = DRY ? [] : await tx.select({ kind: customers.kind }).from(customers).where(eq(customers.id, customerId));
      const values = {
        companyId, propertyType: propertyTypeOf(p["SA Account Type"] ?? "", owner?.kind ?? "residential"), street: p.Street, city: blank(p.City), state: blank(p.State) ?? "OK", zip: blank(p.Zip), lat: num(p.Latitude), lng: num(p.Longitude),
        mapCode: blank(p["Map Code"]), mapCodeManual: !!blank(p["Map Code"]),
        frontSqFt: num(p["Front Sq Ft"]), backSqFt: num(p["Back Sq Ft"]), otherSqFt: num(p["Other Sq Ft"]), lawnSqFt: num(p["Total Sq Ft (SA)"]) ?? num(p["Front+Back+Other"]),
        pets: blank(p.Pets), billingEmail: emails(p["Property Billing Email"])[0] ?? null, notes: blank(acct), status: p["Property Status"] === "cancelled" ? "cancelled" : "active",
        notifyBefore: notifyBeforeOf(p["Notify Before Service"]),
        // SA's Service Area → Where to treat, the property's master: FRONT ONLY → the front yard; OTHER → part of
        // the lawn (SA used it for "not the whole yard", the route sheet notes say where); ENTIRE/blank → entire lawn.
        lawnArea: /front/i.test(p["Service Area (SA)"] ?? "") ? "front" : /back/i.test(p["Service Area (SA)"] ?? "") ? "back" : /other/i.test(p["Service Area (SA)"] ?? "") ? "partial" : null,
        cardExemptReason: CARD_EXEMPT, cardExemptAt: new Date(),
        custom, updatedAt: new Date(),
      };
      const had = linked("property", cid);
      let propertyId = had;
      if (!had) {
        const clash = existingProps.find((e) => addrKey(e.street, e.zip) === addrKey(p.Street, p.Zip));
        if (clash) { warn(`Property ${p.Street}, ${p.Zip} (${p.Customer}) already exists in Crewdesk as #${clash.id.slice(0, 8)} with another customer; not imported. Decide: delete the Crewdesk one and re-run, or link them.`); bump("properties skipped (address already in Crewdesk)"); continue; }
      }
      if (had) { if (!DRY) await tx.update(properties).set(values).where(eq(properties.id, had)); bump("properties updated"); }
      else {
        propertyId = DRY ? randomUUID() : (await tx.insert(properties).values(values).returning({ id: properties.id }))[0].id;
        await link(tx, "property", cid, propertyId); bump("properties made");
      }
      // The customer is billed for the property (and lives there, unless it's a business or a landlord's rental).
      if (!DRY) await assignCustomer(tx, { companyId, propertyId: propertyId!, customerId, role: "bill_to", startDate: blank(p["Client Since"]) ?? today });
    }
  });
  console.log("customers/properties:", JSON.stringify(report));
}

// ============ packages ============
if (ONLY.has("packages")) {
  await db.transaction(async (tx) => {
    // Service types by round / line-item name.
    // SA's own spellings, made consistent ("Spring Weedcontrol" and "Spring Weed Control" are one service).
    const tidy = (n: string) => n.replace(/\s+/g, " ").trim().replace(/\bweedcontrol\b/i, "Weed Control").replace(/\bgound\b/i, "Ground");
    const svcNames = new Set<string>([...catalogue.map((c) => c.Round), ...roundRows.map((r) => r.Round), ...lineRows.filter((l) => l["Item Type"] === "service").map((l) => l.Item)].map(tidy).filter(Boolean));
    const existingSvc = await tx.select().from(serviceTypes).where(eq(serviceTypes.companyId, companyId));
    const svcId = new Map(existingSvc.map((s) => [tidy(s.name).toLowerCase(), s.id]));
    let order = existingSvc.length;
    // Lawn and pest applications are chemical (they go on the application record); aeration, seeding, sod and odd jobs are not.
    const chemical = (n: string) => !/aerat|seed|sod|mow|clean|haul|misc|cng|follow|labor|trip|consult|estimate|measure/i.test(n);
    for (const n of [...svcNames].sort()) {
      if (svcId.has(n.toLowerCase())) continue;
      const id = DRY ? randomUUID() : (await tx.insert(serviceTypes).values({ companyId, name: n, kind: "service", pricing: "flat", chemical: chemical(n), sortOrder: order++ }).returning({ id: serviceTypes.id }))[0].id;
      svcId.set(n.toLowerCase(), id); bump("service types made");
    }
    (globalThis as { __svcId?: Map<string, string> }).__svcId = svcId;

    // Crews from assigned trucks.
    const truckNames = [...new Set(pkgRows.map((p) => p["Assigned Truck"]).filter(Boolean))];
    const existingCrews = await tx.select().from(crews).where(eq(crews.companyId, companyId));
    const crewId = new Map(existingCrews.map((c) => [c.name.toLowerCase(), c.id]));
    for (const n of truckNames) {
      if (crewId.has(n.toLowerCase())) continue;
      const id = DRY ? randomUUID() : (await tx.insert(crews).values({ companyId, name: n }).returning({ id: crews.id }))[0].id;
      crewId.set(n.toLowerCase(), id); bump("crews made");
    }

    // Package catalogue → packages + package_lines (rounds).
    const season = new Date().getFullYear();
    const byPkg = new Map<string, Record<string, string>[]>();
    for (const c of catalogue) byPkg.set(c.Package, [...(byPkg.get(c.Package) ?? []), c]);
    const lineIdByPkgRound = new Map<string, string>(); // `${pkg}|${round#}|${round}` -> package_line id
    const existingPkgs = await tx.select().from(packages).where(eq(packages.companyId, companyId));
    const existingLines = existingPkgs.length ? await tx.select().from(packageLines).where(inArray(packageLines.packageId, existingPkgs.map((p) => p.id))) : [];
    for (const [name, rounds] of byPkg) {
      let pkgId = linked("package", name);
      if (!pkgId) {
        const same = existingPkgs.find((p) => tidy(p.name).toLowerCase() === tidy(name).toLowerCase());
        if (same) { pkgId = same.id; await link(tx, "package", name, pkgId); bump("packages matched to existing by name"); }
      }
      const ends = rounds.map((r) => r["Window end (MM-DD)"]).filter(Boolean).sort();
      const renewalDate = ends.length ? `${season}-${ends[ends.length - 1]}` : null;
      if (!pkgId) {
        pkgId = DRY ? randomUUID() : (await tx.insert(packages).values({ companyId, name, description: `Imported from Service Autopilot (${rounds[0]["Properties (active)"]} active properties)`, renewalDate }).returning({ id: packages.id }))[0].id;
        await link(tx, "package", name, pkgId); bump("packages made");
      } else if (!DRY) await tx.update(packages).set({ renewalDate }).where(eq(packages.id, pkgId));
      for (const r of rounds) {
        const ext = `${name}|${r["Round #"]}|${r.Round}`;
        let lid = linked("package_line", ext);
        if (!lid) {
          const sameLine = existingLines.find((l) => l.packageId === pkgId && tidy(l.description ?? "").toLowerCase() === tidy(r.Round).toLowerCase());
          if (sameLine) { lid = sameLine.id; await link(tx, "package_line", ext, lid); bump("package rounds matched to existing"); }
        }
        const start = r["Window start (MM-DD)"] ? `${season}-${r["Window start (MM-DD)"]}` : null;
        const end = r["Window end (MM-DD)"] ? `${season}-${r["Window end (MM-DD)"]}` : null;
        const vals = { packageId: pkgId, serviceTypeId: svcId.get(tidy(r.Round).toLowerCase()) ?? null, description: tidy(r.Round), quantity: 1, startDate: start, endDate: end && start && end < start ? `${season + 1}-${r["Window end (MM-DD)"]}` : end, notes: blank(r["Round description"]), sortOrder: Number(r["Round #"]) };
        if (lid) { if (!DRY) await tx.update(packageLines).set(vals).where(eq(packageLines.id, lid)); }
        else { lid = DRY ? randomUUID() : (await tx.insert(packageLines).values(vals).returning({ id: packageLines.id }))[0].id; await link(tx, "package_line", ext, lid); bump("package rounds made"); }
        lineIdByPkgRound.set(ext, lid);
      }
    }

    // Property packages + per-round pricing.
    const notesByJob = new Map<string, Record<string, string>[]>();
    for (const n of pkgNoteRows) notesByJob.set(n["SA Job ID"], [...(notesByJob.get(n["SA Job ID"]) ?? []), n]);
    const roundsByJob = new Map<string, Record<string, string>[]>();
    for (const r of roundRows) roundsByJob.set(r["SA Job ID"], [...(roundsByJob.get(r["SA Job ID"]) ?? []), r]);
    const STATUS: Record<string, string> = { active: "active", cancelled: "cancelled", expired: "ended", "call to renew": "active", completed: "ended" };
    const callAheadProps = new Set<string>();
    for (const p of pkgRows) {
      if (/^bad package$/i.test(p.Package.trim())) { bump("packages skipped (SA placeholder 'Bad Package')"); continue; }
      if (SINCE && p.Started && p.Started < SINCE && p["Status (Crewdesk)"] !== "active") { bump("packages skipped (before --since)"); continue; }
      const propertyId = propertyFor(p["SA ClientID"]); const key = keyOfClient.get(p["SA ClientID"]); const customerId = key && linked("customer", key);
      if (!propertyId || !customerId) { if (customerId) warn(`Package ${p.Package} for ${p.Customer} (${p.Property}) has no property to go on`); bump(customerId ? "packages skipped (customer has several properties, record has no address)" : "packages skipped (no customer)"); continue; }
      const pkgId = linked("package", p.Package) ?? null;
      const notes = [p["Route Sheet Notes"], p["Internal Note"] ? `Internal: ${p["Internal Note"]}` : "", p["PO Number"] ? `PO ${p["PO Number"]}` : "", p["Work Order #"] ? `SA work order #${p["Work Order #"]}` : ""].filter(Boolean).join("\n");
      const status = STATUS[p["Status (Crewdesk)"]] ?? "ended";
      const vals = {
        companyId, propertyId, customerId, packageId: pkgId, packageName: p.Package, renewal: p["Do Not Auto Renew"] === "True" ? "none" : /call/i.test(p.Renewal) ? "call" : /auto/i.test(p.Renewal) ? "auto" : "none",
        crewId: crewId.get((p["Assigned Truck"] ?? "").toLowerCase()) ?? null, status, callToRenew: p["Status (SA)"] === "Call to Renew", notes: blank(notes),
        startedOn: p.Started || today, pausedAt: p.Paused === "True" ? new Date() : null,
        cancelledAt: status === "cancelled" ? noon(p.Ended || p.Started || today) : null, endedAt: status === "ended" ? noon(p.Ended || today) : null, updatedAt: new Date(),
      };
      if (p["Call Ahead"] === "True" && status === "active") callAheadProps.add(propertyId);
      let ppId = linked("property_package", p["SA Job ID"]);
      if (ppId) { if (!DRY) await tx.update(propertyPackages).set(vals).where(eq(propertyPackages.id, ppId)); bump("property packages updated"); }
      else { ppId = DRY ? randomUUID() : (await tx.insert(propertyPackages).values(vals).returning({ id: propertyPackages.id }))[0].id; await link(tx, "property_package", p["SA Job ID"], ppId); bump("property packages made"); }
      if (!DRY) await tx.delete(propertyPackageRounds).where(eq(propertyPackageRounds.propertyPackageId, ppId));
      const rounds = roundsByJob.get(p["SA Job ID"]) ?? [];
      const roundVals = rounds.map((r) => {
        const lid = lineIdByPkgRound.get(`${p.Package}|${r["Round #"]}|${r.Round}`) ?? [...lineIdByPkgRound.entries()].find(([k]) => k.startsWith(`${p.Package}|`) && k.endsWith(`|${r.Round}`))?.[1];
        if (!lid) { warn(`No catalogue round for ${p.Package} / ${r.Round}`); return null; }
        return { propertyPackageId: ppId!, roundId: lid, included: bool(r.Included), quantity: num(r.Qty) || 1, unitPriceCents: cents(r.Rate), seasonPriceCents: null, budgetedHours: num(r["Budgeted Hours"]) || null, startDate: blank(r.Start), endDate: blank(r.End) };
      }).filter((x): x is NonNullable<typeof x> => !!x);
      const seen = new Set<string>(); const unique = roundVals.filter((v) => (seen.has(v.roundId) ? false : (seen.add(v.roundId), true)));
      if (unique.length && !DRY) await tx.insert(propertyPackageRounds).values(unique);
      bump("property package rounds", unique.length);
      // SA route sheet notes → notes for the tech on this package: the master note for every round, a round's note for that round only.
      for (const nrow of notesByJob.get(p["SA Job ID"]) ?? []) {
        const body = (nrow.Note ?? "").replace(/\r\n?/g, "\n").trim();
        if (!body) continue;
        const roundName = nrow.Round, wantsRound = nrow.Scope === "round";
        const lid = wantsRound && roundName ? [...lineIdByPkgRound.entries()].find(([k]) => k.startsWith(`${p.Package}|`) && k.endsWith(`|${roundName}`))?.[1] : undefined;
        if (wantsRound && !lid) { bump(roundName ? "tech notes for a round not in the package (made package-wide)" : "tech notes for an unnamed round (made package-wide)"); }
        const vals = { companyId, propertyId, propertyPackageId: ppId, scope: lid ? "round" : "package", packageRoundIds: lid ? [lid] : [], body: !lid && wantsRound && roundName ? `${roundName}: ${body}` : body, startDate: blank(nrow.Start), endDate: blank(nrow.End), updatedAt: new Date() };
        const ext = `${p["SA Job ID"]}:${nrow["SA Note ID"]}`;
        const noteId = linked("tech_note", ext);
        if (noteId) { if (!DRY) await tx.update(techNotes).set(vals).where(eq(techNotes.id, noteId)); bump("tech notes updated"); }
        else {
          const id = DRY ? randomUUID() : (await tx.insert(techNotes).values(vals).returning({ id: techNotes.id }))[0].id;
          await link(tx, "tech_note", ext, id); bump(lid ? "tech notes made (for one round)" : "tech notes made (whole package)");
        }
      }
    }
    // SA's "call ahead" on a running package → the property's own call-before-service setting.
    if (callAheadProps.size && !DRY) await tx.update(properties).set({ notifyBefore: "call" }).where(and(inArray(properties.id, [...callAheadProps]), sql`${properties.notifyBefore} is null`));
    bump("properties set to call ahead", callAheadProps.size);
  });
  console.log("packages:", JSON.stringify(report));
}

// ============ ledger ============
if (ONLY.has("ledger")) {
  const svcId: Map<string, string> = (globalThis as { __svcId?: Map<string, string> }).__svcId ?? new Map((await db.select().from(serviceTypes).where(eq(serviceTypes.companyId, companyId))).map((s) => [s.name.toLowerCase(), s.id]));
  const linesByInv = new Map<string, Record<string, string>[]>();
  for (const l of lineRows) linesByInv.set(l["SA Invoice ID"], [...(linesByInv.get(l["SA Invoice ID"]) ?? []), l]);
  const METHOD: Record<string, string> = { card: "card", check: "check", cash: "cash", notset: "other" };
  const touched = new Set<string>();

  // Invoices in batches, each its own transaction so a re-run can pick up where it stopped.
  const invBatch = invRows.filter((i) => !SINCE || i["Invoice Date"] >= SINCE);
  bump("invoices skipped (before --since)", invRows.length - invBatch.length);
  for (let i = 0; i < invBatch.length; i += 500) {
    await db.transaction(async (tx) => {
      for (const inv of invBatch.slice(i, i + 500)) {
        const key = keyOfClient.get(inv["SA ClientID"]); const customerId = key && linked("customer", key); const propertyId = propertyFor(inv["SA ClientID"]);
        if (!customerId) { bump("invoices skipped (no customer)"); continue; }
        const lines = (linesByInv.get(inv["SA Invoice ID"]) ?? []).map((l, n) => {
          const amount = cents(l["Line Total"]); const qty = num(l.Qty) || 1; const rate = cents(l.Rate);
          const percent = /percent/i.test(l["Rate Type"] ?? "");
          // Crewdesk keeps amount = quantity × unit price. A percent line (5% prepay discount, 1.5% finance charge) or any
          // line whose rate × qty isn't its total is stored as one unit at its total, with the percent in the description.
          const simple = !percent && Math.abs(rate * qty - amount) <= 1;
          return {
            serviceTypeId: l["Item Type"] === "service" ? svcId.get(l.Item.replace(/\s+/g, " ").trim().replace(/\bweedcontrol\b/i, "Weed Control").replace(/\bgound\b/i, "Ground").toLowerCase()) ?? null : null,
            description: percent ? `${l.Item} (${num(l.Rate)}%)` : l.Item, quantity: simple ? qty : 1, unitPriceCents: simple ? rate : amount, amountCents: amount,
            serviceDate: blank(l["Line Date"]), sortOrder: n, isLateFee: /fin(ance)? ch(ar)?g|late fee/i.test(l.Item),
          };
        });
        const subtotal = lines.reduce((s, l) => s + l.amountCents, 0);
        const total = cents(inv.Total);
        if (lines.length && Math.abs(subtotal - (total - cents(inv["Sales Tax"]))) > 1) warn(`Invoice ${inv["Invoice #"]}: lines ${subtotal} ≠ total ${total} − tax ${cents(inv["Sales Tax"])}`);
        const number = Number(inv["Invoice #"]) || null;
        const vals = { companyId, number, customerId, propertyId, status: "sent", issueDate: inv["Invoice Date"], dueDate: inv["Due Date"] || inv["Invoice Date"], poNumber: blank(inv["PO Number"]), notes: blank(inv.Memo),
          subtotalCents: total - cents(inv["Sales Tax"]), discountCents: 0, taxCents: cents(inv["Sales Tax"]), totalCents: total, updatedAt: new Date() };
        let invId = linked("invoice", inv["SA Invoice ID"]);
        if (invId) { if (!DRY) { const { number: _n, status: _s, ...rest } = vals; await tx.update(invoices).set(rest).where(eq(invoices.id, invId)); await tx.delete(invoiceLines).where(eq(invoiceLines.invoiceId, invId)); } bump("invoices updated"); }
        else {
          if (!DRY) {
            const clash = number ? await tx.select({ id: invoices.id }).from(invoices).where(and(eq(invoices.companyId, companyId), eq(invoices.number, number))) : [];
            if (clash.length) { warn(`Invoice number ${number} already exists in Crewdesk; imported without a number`); vals.number = null; }
          }
          invId = DRY ? randomUUID() : (await tx.insert(invoices).values(vals).returning({ id: invoices.id }))[0].id; await link(tx, "invoice", inv["SA Invoice ID"], invId); bump("invoices made");
        }
        if (lines.length && !DRY) await tx.insert(invoiceLines).values(lines.map((l) => ({ ...l, invoiceId: invId! })));
        else if (!lines.length && !DRY) await tx.insert(invoiceLines).values({ invoiceId: invId, description: "Service (Service Autopilot invoice)", quantity: 1, unitPriceCents: total, amountCents: total, serviceDate: inv["Invoice Date"] });
        bump("invoice lines", Math.max(1, lines.length)); touched.add(invId);
      }
    });
    console.log(`invoices ${Math.min(i + 500, invBatch.length)}/${invBatch.length}`);
  }

  // Payments: one invoice_payments row per allocation, sharing a batch id per SA payment.
  const allocByPay = new Map<string, Record<string, string>[]>();
  for (const a of allocRows) allocByPay.set(a["SA Payment ID"], [...(allocByPay.get(a["SA Payment ID"]) ?? []), a]);
  const payBatch = payRows.filter((p) => !SINCE || p.Date >= SINCE).sort((a, b) => a.Date.localeCompare(b.Date));
  const shortfalls: { invId: string; customerId: string; left: number }[] = []; // over-applications to pay from the customer's unapplied credit once every payment is in
  /** Open "unapplied payment" credits of a customer, oldest first: what SA drew on when a later payment was applied beyond its own amount. */
  const openUnapplied = async (tx: Tx, customerId: string) => (await tx.select().from(customerCredits).where(and(eq(customerCredits.customerId, customerId), eq(customerCredits.status, "open"), eq(customerCredits.reason, "other"), sql`${customerCredits.description} like 'Unapplied payment%'`)).orderBy(customerCredits.issuedOn)).filter((c) => c.amountCents - c.appliedCents > 0);
  for (let i = 0; i < payBatch.length; i += 500) {
    await db.transaction(async (tx) => {
      for (const p of payBatch.slice(i, i + 500)) {
        const key = keyOfClient.get(p["SA ClientID"]); const customerId = key && linked("customer", key);
        if (!customerId) { bump("payments skipped (no customer)"); continue; }
        if (linked("payment", p["SA Payment ID"])) { bump("payments already imported"); continue; }
        const allocs = allocByPay.get(p["SA Payment ID"]) ?? [];
        const batchId = randomUUID();
        const method = METHOD[(p.Method ?? "").toLowerCase()] ?? "other";
        const voided = p.Voided === "True";
        const paid = cents(p.Amount), applied = cents(p.Applied), unappliedNet = Math.max(0, cents(p.Unapplied));
        // A refund comes out of the unapplied part first; only the rest reverses money that was on invoices.
        const refund = p.Refunded === "True" ? cents(p["Refund Amount"]) : 0;
        let refundLeft = Math.max(0, refund - Math.max(0, paid - applied));
        let payLeft = paid; // SA can apply more than was paid (drawing on earlier unapplied money); Crewdesk pays that part from those credits
        let excess = 0, n = 0;
        for (const a of allocs) {
          const invId = linked("invoice", a["SA Invoice ID"]);
          if (!invId) { bump("allocations skipped (invoice not imported)"); continue; }
          let amount = cents(a["Amount Applied"]);
          if (amount <= 0) continue;
          if (!voided) {
            // SA lets a payment over-apply an invoice by a little; Crewdesk doesn't, so the extra stays on the account as credit.
            const [inv] = await tx.select({ total: invoices.totalCents }).from(invoices).where(eq(invoices.id, invId));
            const [{ already }] = await tx.select({ already: sql<number>`coalesce(sum(${invoicePayments.amountCents}), 0)::int` }).from(invoicePayments).where(and(eq(invoicePayments.invoiceId, invId), eq(invoicePayments.status, "completed")));
            const room = Math.max(0, (inv?.total ?? 0) - already);
            if (amount > room) { excess += amount - room; amount = room; bump("allocations capped at invoice total"); if (amount === 0) continue; }
          }
          const fromPayment = voided ? amount : Math.min(amount, payLeft); payLeft -= fromPayment;
          const short = amount - fromPayment;
          if (fromPayment > 0) {
            const refunded = Math.min(fromPayment, refundLeft); refundLeft -= refunded;
            if (!DRY) await tx.insert(invoicePayments).values({ companyId, invoiceId: invId, customerId, amountCents: fromPayment, method, receivedOn: p.Date, reference: blank(p["Reference #"]), note: blank(p.Memo),
              methodDetail: blank(p.Detail), status: voided ? "void" : "completed", voidedAt: voided ? noon(p.Date) : null, refundedCents: refunded, batchId });
            n++;
          }
          if (short > 0 && !voided) shortfalls.push({ invId, customerId, left: short });
          touched.add(invId);
        }
        if (excess > 0) bump("over-applied cents moved to credit", excess);
        // Money paid but never applied to an invoice stays on the customer's account in SA; here it becomes an open
        // credit, so their balance and the office's choices (apply, refund, write off) are the same as before.
        const unappliedTotal = (voided ? 0 : unappliedNet) + excess;
        if (unappliedTotal > 0) {
          const unapplied = unappliedTotal;
          if (!DRY) { const [cr] = await tx.insert(customerCredits).values({ companyId, number: await nextCreditNumber(tx, companyId), customerId, amountCents: unapplied, reason: "other",
            description: `Unapplied payment${blank(p.Detail) ? ` (${p.Detail})` : ""} of ${p.Date}`, note: `Service Autopilot: ${(paid / 100).toFixed(2)} received ${p.Date}, ${(applied / 100).toFixed(2)} applied to invoices${refund ? `, ${(refund / 100).toFixed(2)} refunded` : ""}${blank(p.Memo) ? `. ${p.Memo}` : ""}`,
            issuedOn: p.Date, status: "open" }).returning({ id: customerCredits.id }); await link(tx, "unapplied", p["SA Payment ID"], cr.id); }
          bump("unapplied payments made credits"); bump("unapplied payment cents", unapplied);
        }
        await link(tx, "payment", p["SA Payment ID"], batchId); bump("payments made"); bump("payment allocations", n);
      }
    });
    console.log(`payments ${Math.min(i + 500, payBatch.length)}/${payBatch.length}`);
  }

  // Where SA applied more than a payment's own amount, it drew on money the customer had left unapplied (sometimes from
  // a payment dated later). Pay those invoices from the customer's unapplied-payment credits now that all of them exist.
  if (!DRY && shortfalls.length) {
    let paid = 0, unmet = 0;
    const byCust = new Map<string, typeof shortfalls>();
    for (const x of shortfalls) byCust.set(x.customerId, [...(byCust.get(x.customerId) ?? []), x]);
    for (const [customerId, list] of byCust) await db.transaction(async (tx) => {
      for (const x of list) {
        let left = x.left;
        for (const cr of await openUnapplied(tx, customerId)) { if (left <= 0) break; const use = Math.min(cr.amountCents - cr.appliedCents, left); await applyCredit(tx, companyId, cr.id, x.invId, use, null); left -= use; paid += use; }
        unmet += left;
      }
    });
    report["over-applications paid from unapplied credit ($)"] = paid / 100; if (unmet) report["over-applications with no credit to draw on ($, settled below)"] = unmet / 100;
  }

  // Credit memos (from the ledger list; SA has no detail call for them).
  const creditRows = txRows.filter((t) => t.Type === "Credit Memo" && (!SINCE || t.Date >= SINCE));
  const creditCustomers = new Set<string>();
  await db.transaction(async (tx) => {
    for (const c of creditRows) {
      const key = keyOfClient.get(c["SA ClientID"]); const customerId = key && linked("customer", key);
      if (!customerId) { bump("credits skipped (no customer)"); continue; }
      if (linked("credit", c["SA Transaction ID"])) { bump("credits already imported"); creditCustomers.add(customerId); continue; }
      const amount = Math.abs(cents(c.Amount));
      const ref = c["Number / Ref"] || "";
      const id = DRY ? randomUUID() : (await tx.insert(customerCredits).values({ companyId, number: await nextCreditNumber(tx, companyId), customerId, propertyId: null, amountCents: amount, reason: /bad debt|write/i.test(ref) ? "refund_writeoff" : "other", description: "Account credit", note: `Service Autopilot credit memo${ref ? ` ${ref}` : ""} of ${c.Date}`, issuedOn: c.Date, status: "open" }).returning({ id: customerCredits.id }))[0].id;
      await link(tx, "credit", c["SA Transaction ID"], id); bump("credits made"); creditCustomers.add(customerId);
    }
  });

  // Recompute every touched invoice, then settle each one the way Service Autopilot did: where SA shows a smaller
  // balance than payments alone explain, the difference was a credit memo or leftover prepayment applied there.
  // Imported credit memos are applied first (same customer, oldest first); whatever is still unexplained becomes a
  // "balance adjustment" credit on that invoice, so the two ledgers end on the same balances.
  if (!DRY) {
    let n = 0;
    for (const invId of touched) { await db.transaction(async (tx) => { await refreshInvoice(tx, invId); }); if (++n % 5000 === 0) console.log(`refreshed ${n}/${touched.size}`); }
    const saBalance = new Map<string, number>();
    for (const t of txRows) if (t.Type === "Invoice") { const id = linked("invoice", t["SA Transaction ID"]); if (id) saBalance.set(id, Math.max(0, cents(t["Invoice Balance"]))); }
    const ids = [...touched];
    const toSettle: { id: string; customerId: string; number: number | null; diff: number }[] = [];
    let open = 0, saOpen = 0, under = 0;
    for (let i = 0; i < ids.length; i += 1000) {
      const rows = await db.select({ id: invoices.id, customerId: invoices.customerId, total: invoices.totalCents, paid: invoices.paidCents, credited: invoices.creditedCents, number: invoices.number }).from(invoices).where(inArray(invoices.id, ids.slice(i, i + 1000)));
      for (const r of rows) {
        const bal = Math.max(0, r.total - r.paid - r.credited); const sa = saBalance.get(r.id);
        if (sa == null) { open += bal; continue; }
        saOpen += sa;
        if (bal - sa > 1) toSettle.push({ id: r.id, customerId: r.customerId, number: r.number, diff: bal - sa });
        else if (sa - bal > 1) { under++; open += bal; if (under <= 30) warn(`Invoice ${r.number}: Crewdesk balance ${(bal / 100).toFixed(2)} is below SA's ${(sa / 100).toFixed(2)} (a payment SA later moved or refunded); left as is`); }
        else open += bal;
      }
    }
    toSettle.sort((a, b) => (a.number ?? 0) - (b.number ?? 0));
    for (const t of toSettle) { const sa = saBalance.get(t.id) ?? 0; open += sa; } // what SA still shows open on them
    // SA's own figure for credit memos applied to each invoice, and its card-refund write-offs, by Crewdesk customer.
    const saCreditApplied = new Map<string, number>();
    const refundOffsets = new Map<string, { amount: number; date: string }[]>();
    for (const t of txRows) {
      if (t.Type === "Invoice") { const id = linked("invoice", t["SA Transaction ID"]); if (id) saCreditApplied.set(id, cents(t["Credit Applied"])); }
      if (t.Type === "Refund (offset)") { const key = keyOfClient.get(t["SA ClientID"]); const cid = key && linked("customer", key); if (cid) refundOffsets.set(cid, [...(refundOffsets.get(cid) ?? []), { amount: Math.abs(cents(t.Amount)), date: t.Date }]); }
    }
    const memoIds = new Set([...links.entries()].filter(([k]) => k.startsWith("credit:")).map(([, v]) => v));
    const byCustomer = new Map<string, typeof toSettle>();
    for (const s of toSettle) byCustomer.set(s.customerId, [...(byCustomer.get(s.customerId) ?? []), s]);
    let adjustmentCents = 0, fromMemos = 0, refundCents = 0;
    for (const [customerId, list] of byCustomer) {
      await db.transaction(async (tx) => {
        const memos = (await tx.select().from(customerCredits).where(and(eq(customerCredits.customerId, customerId), eq(customerCredits.status, "open"))).orderBy(customerCredits.issuedOn)).filter((m) => memoIds.has(m.id));
        for (const s of list) {
          let left = s.diff;
          let memoRoom = Math.min(left, saCreditApplied.get(s.id) ?? 0);
          for (const m of memos) {
            const room = m.amountCents - m.appliedCents; if (room <= 0 || memoRoom <= 0) continue;
            const use = Math.min(room, memoRoom);
            await applyCredit(tx, companyId, m.id, s.id, use, null); m.appliedCents += use; left -= use; memoRoom -= use; fromMemos += use;
          }
          if (left > 0) {
            // A card refund SA booked against this invoice? Its "Refund (offset)" row is the write-off.
            const offs = refundOffsets.get(customerId) ?? []; const hit = offs.findIndex((o) => Math.abs(o.amount - left) <= 1);
            const isRefund = hit >= 0; if (isRefund) offs.splice(hit, 1);
            const [adj] = await tx.insert(customerCredits).values({ companyId, number: await nextCreditNumber(tx, companyId), customerId, amountCents: left,
              reason: isRefund ? "refund_writeoff" : "billing_correction", description: isRefund ? "Card refund" : "Balance adjustment",
              note: isRefund ? `Refunded to the card in Service Autopilot; this closes invoice ${s.number ?? ""}`.trim() : `Service Autopilot showed invoice ${s.number ?? ""} settled by a credit or prepayment its export does not itemise`.trim(), issuedOn: today, status: "open" }).returning();
            await applyCredit(tx, companyId, adj.id, s.id, left, null);
            if (isRefund) { refundCents += left; bump("card refund write-offs made"); } else { adjustmentCents += left; bump("balance adjustment credits made"); }
          }
        }
      });
    }
    report["open balance after import ($)"] = Math.round(open) / 100; report["open balance in SA ($)"] = saOpen / 100; report["settled by imported credit memos ($)"] = fromMemos / 100;
    report["settled by balance adjustments ($)"] = adjustmentCents / 100; report["settled as card refunds ($)"] = refundCents / 100; report["invoices below SA balance"] = under;
    const [{ openCredit }] = await db.select({ openCredit: sql<number>`coalesce(sum(${customerCredits.amountCents} - ${customerCredits.appliedCents}), 0)::int` }).from(customerCredits).where(and(eq(customerCredits.companyId, companyId), eq(customerCredits.status, "open")));
    report["open customer credit after import ($)"] = openCredit / 100;
  }
  console.log("ledger:", JSON.stringify(report));
}

// ============ work-order history (from the invoices) ============
// SA invoiced each visit as it was done: one invoice per stop, its service line named for the round ("Early Spring",
// "Flea & Tick") and dated the day of service, with the tech's hours and truck. Each service line becomes a completed
// work order on that day, tied to its invoice (so nothing shows as "not invoiced"), and, when it falls in a season a
// package at the property covers, to that package's round, so the round reads "done" rather than "missed".
if (ONLY.has("history")) {
  const tidy = (n: string) => n.replace(/\s+/g, " ").trim().replace(/\bweedcontrol\b/i, "Weed Control").replace(/\bgound\b/i, "Ground");
  const plain = (n: string) => tidy(n).toLowerCase().replace(/[^a-z0-9]/g, "");
  const services = await db.select({ id: serviceTypes.id, name: serviceTypes.name, defaultLawnArea: serviceTypes.defaultLawnArea }).from(serviceTypes).where(eq(serviceTypes.companyId, companyId));
  const svcByName = new Map(services.map((x) => [plain(x.name), x]));
  const crewRows = await db.select({ id: crews.id, name: crews.name }).from(crews).where(eq(crews.companyId, companyId));
  const sameName = (a: string, b: string) => plain(a) === plain(b);
  /** SA's truck number on the line ("1") → the truck named like it ("Truck 1"). */
  const crewOf = (n: string | undefined) => (n && n.trim() ? crewRows.find((c) => sameName(c.name, `Truck ${n.trim()}`) || sameName(c.name, n.trim()))?.id ?? null : null);
  const propRows = await db.select({ id: properties.id, lawnArea: properties.lawnArea }).from(properties).where(eq(properties.companyId, companyId));
  const propArea = new Map(propRows.map((x) => [x.id, x.lawnArea]));
  // Every package at every property, with its rounds and their windows: what a dated service line can be a round of.
  type RoundRef = { enrollmentId: string; packageId: string | null; roundId: string; name: string; start: string | null; end: string | null; lawnArea: string | null; serviceTypeId: string | null; seasonStart: string; seasonEnd: string };
  const enrollments = await db.select({ e: propertyPackages, pkgArea: packages.lawnArea }).from(propertyPackages).leftJoin(packages, eq(packages.id, propertyPackages.packageId))
    .where(and(eq(propertyPackages.companyId, companyId), inArray(propertyPackages.status, ["active", "paused", "pending", "ended"])));
  const roundRefs = enrollments.length ? await db.select({ r: propertyPackageRounds, l: packageLines }).from(propertyPackageRounds).innerJoin(packageLines, eq(packageLines.id, propertyPackageRounds.roundId))
    .where(inArray(propertyPackageRounds.propertyPackageId, enrollments.map((x) => x.e.id))) : [];
  const roundsByProperty = new Map<string, RoundRef[]>();
  const pkgAreaOf = new Map(enrollments.map((x) => [x.e.id, x.pkgArea]));
  for (const { e } of enrollments) {
    const mine = roundRefs.filter((x) => x.r.propertyPackageId === e.id).map(({ r, l }) => ({ enrollmentId: e.id, packageId: e.packageId, roundId: l.id, name: l.description, start: r.startDate ?? l.startDate, end: r.endDate ?? l.endDate, lawnArea: r.lawnArea, serviceTypeId: l.serviceTypeId }));
    const dated = mine.filter((x) => x.start && x.end);
    if (!dated.length) continue;
    // The season it covers: from its first round's window to its last's. A visit outside that is history, not one of its rounds.
    const seasonStart = dated.map((x) => x.start!).sort()[0], seasonEnd = dated.map((x) => x.end!).sort().at(-1)!;
    roundsByProperty.set(e.propertyId, [...(roundsByProperty.get(e.propertyId) ?? []), ...mine.map((x) => ({ ...x, seasonStart, seasonEnd }))]);
  }
  /** The round a service line is: same name (or the line's name ends the round's: "Flea & Tick" → "Spring Flea & Tick"), in its season; the one whose window holds the day, else the nearest. */
  const roundFor = (propertyId: string | null, item: string, day: string): RoundRef | null => {
    if (!propertyId) return null;
    const want = plain(item);
    const fit = (roundsByProperty.get(propertyId) ?? []).filter((r) => day >= r.seasonStart && day <= r.seasonEnd && (plain(r.name) === want || plain(r.name).endsWith(want)));
    if (!fit.length) return null;
    const exact = fit.filter((r) => plain(r.name) === want);
    const pool = exact.length ? exact : fit;
    const inWindow = pool.find((r) => r.start && r.end && day >= r.start && day <= r.end);
    if (inWindow) return inWindow;
    const mid = (r: RoundRef) => r.start && r.end ? (Date.parse(r.start) + Date.parse(r.end)) / 2 : Number.NaN;
    return [...pool].sort((a, b) => Math.abs(mid(a) - Date.parse(day)) - Math.abs(mid(b) - Date.parse(day)))[0];
  };
  // The company's clock: a day's visit is put at noon there.
  const [co] = await db.select({ tz: companies.timezone }).from(companies).where(eq(companies.id, companyId));
  const noonOf = (day: string) => {
    const guess = new Date(`${day}T12:00:00Z`);
    const local = new Date(guess.toLocaleString("en-US", { timeZone: co?.tz ?? "America/Chicago" }));
    return new Date(guess.getTime() + (guess.getTime() - local.getTime()));
  };
  const linesByInv = new Map<string, Record<string, string>[]>();
  for (const l of lineRows) linesByInv.set(l["SA Invoice ID"], [...(linesByInv.get(l["SA Invoice ID"]) ?? []), l]);
  const replaced = new Set<string>(); // (enrollment:round) pairs whose waiting work order a done one replaces
  const invBatch = invRows.filter((i) => !SINCE || i["Invoice Date"] >= SINCE).sort((a, b) => a["Invoice Date"].localeCompare(b["Invoice Date"]) || (Number(a["Invoice #"]) || 0) - (Number(b["Invoice #"]) || 0));
  for (let i = 0; i < invBatch.length; i += 500) {
    await db.transaction(async (tx) => {
      // Numbered after whatever the office made meanwhile.
      const [{ n }] = await tx.select({ n: sql<number | null>`max(${visits.number})` }).from(visits).where(eq(visits.companyId, companyId));
      let number = (n ?? 1000) + 1;
      for (const inv of invBatch.slice(i, i + 500)) {
        const invoiceId = linked("invoice", inv["SA Invoice ID"]);
        if (!invoiceId) { bump("history skipped (invoice not imported)"); continue; }
        const key = keyOfClient.get(inv["SA ClientID"]); const customerId = key && linked("customer", key); const propertyId = propertyFor(inv["SA ClientID"]);
        if (!customerId) { bump("history skipped (no customer)"); continue; }
        const serviceLines = (linesByInv.get(inv["SA Invoice ID"]) ?? []).filter((l) => l["Item Type"] === "service" && tidy(l.Item));
        if (!serviceLines.length) { bump("invoices with no service line"); continue; }
        for (const [k, l] of serviceLines.entries()) {
          const ext = `${inv["SA Invoice ID"]}:${k}`;
          if (linked("visit", ext)) { bump("work orders already made"); continue; }
          const day = /^\d{4}-\d{2}-\d{2}$/.test(l["Line Date"] ?? "") ? l["Line Date"] : inv["Invoice Date"];
          const title = tidy(l.Item);
          const svc = svcByName.get(plain(title)) ?? null;
          const round = roundFor(propertyId, title, day);
          const amount = cents(l["Line Total"]);
          const hours = num(l.Hours);
          const minutes = hours && hours > 0 && hours <= 8 ? Math.round(hours * 60) : null;
          const completedAt = noonOf(day);
          const startedAt = minutes ? new Date(completedAt.getTime() - minutes * 60_000) : null;
          const area = resolveLawnArea({ propertyPackage: round?.lawnArea, package: round ? pkgAreaOf.get(round.enrollmentId) : null, service: svc?.defaultLawnArea, property: propertyId ? propArea.get(propertyId) : null });
          if (!DRY) {
            const [v] = await tx.insert(visits).values({
              companyId, number: number++, title, customerId, propertyId, billing: "invoice", kind: "service", date: day, status: "completed",
              startedAt, completedAt, timedMinutes: minutes, totalCents: amount, invoiceId, crewId: crewOf(l.Crew),
              propertyPackageId: round?.enrollmentId ?? null, packageRoundId: round?.roundId ?? null,
              notes: null, updatedAt: completedAt,
            }).returning({ id: visits.id });
            await tx.insert(visitLines).values({ visitId: v.id, serviceTypeId: svc?.id ?? null, description: svc?.name ?? title, quantity: 1, unitPriceCents: amount, amountCents: amount, taxRate: 0, lawnArea: area.lawnArea as "whole", lawnAreaSource: area.source, sortOrder: 0 });
            await link(tx, "visit", ext, v.id);
          } else await link(tx, "visit", ext, randomUUID());
          bump("work orders made"); if (round) { bump("tied to a package round"); replaced.add(`${round.enrollmentId}:${round.roundId}`); } if (minutes) bump("with the tech's time");
        }
      }
    });
    console.log(`history ${Math.min(i + 500, invBatch.length)}/${invBatch.length}`);
  }
  // A round done this season had a work order waiting (or coming up) for it: the done one takes its place.
  if (replaced.size) {
    const pairs = [...replaced].map((p) => p.split(":") as [string, string]);
    const enrollmentIds = [...new Set(pairs.map((p) => p[0]))];
    const waiting = await db.select({ id: visits.id, propertyPackageId: visits.propertyPackageId, packageRoundId: visits.packageRoundId }).from(visits)
      .where(and(eq(visits.companyId, companyId), inArray(visits.propertyPackageId, enrollmentIds), eq(visits.status, "open"), sql`${visits.date} is null`, sql`${visits.invoiceId} is null`, sql`${visits.startedAt} is null`));
    const drop = waiting.filter((w) => replaced.has(`${w.propertyPackageId}:${w.packageRoundId}`)).map((w) => w.id);
    if (drop.length && !DRY) for (let i = 0; i < drop.length; i += 500) await db.delete(visits).where(inArray(visits.id, drop.slice(i, i + 500)));
    bump("waiting work orders replaced by done ones", drop.length);
  }
  console.log("history:", JSON.stringify(report));
}

console.log("\nDone.", DRY ? "(dry run: nothing written)" : "");
console.log(JSON.stringify(report, null, 1));
if (warnings.length) { console.log(`\n${report.warnings} warnings (first ${warnings.length}):`); for (const w of warnings.slice(0, 50)) console.log(" -", w); }
await pool.end();
