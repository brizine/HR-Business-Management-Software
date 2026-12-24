import { randomUUID } from "node:crypto";
import type { FastifyPluginAsync, FastifyRequest } from "fastify";
import bcrypt from "bcryptjs";
import { and, asc, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { EMPLOYEE_PRIVATE_CONTACT_FIELDS, employeeNoteSchema, payRateSchema, rateOn, employeeContactSchema, employeeMenusSchema, employeeSchema, hasRole, isInactive, menuRenameSchema, pageLayoutsUpdateSchema, MENU_LISTS, STORED_LISTS, defaultLabel, defaultList, menuLabelsSchema, menuListRenameSchema, menuListSchema, type Role, type StoredList, formatMoney, partialOf } from "@crewdesk/shared";
import { z } from "zod";
import { db, type DB } from "../db";
import { assets, companies, customers, documents, employeeNotes, employees, jobs, mixProducts, mixSheets, payPeriods, payRates, properties, propertyContacts, recoveryCodes } from "../db/schema";
import { companyToday, setRate, syncCurrentPay } from "../lib/payRates";
import { authenticate, canManageAccount, requireRole, signOutEverywhere, roleIn } from "../lib/auth";
import { binEmployeeNote } from "../lib/binMessages";
import { sendInvite } from "../lib/invites";
import { storage } from "../lib/storage";
import { MAX_IMAGE_BYTES as MAX_PHOTO_BYTES, imageType } from "../lib/images";

async function actorName(id: string) {
  const [e] = await db.select({ f: employees.firstName, l: employees.lastName }).from(employees).where(eq(employees.id, id));
  return e ? `${e.f} ${e.l}` : undefined;
}
import { HttpError, notFound, parse } from "../lib/errors";
import { binBy, binWith } from "../lib/binItems";
import { binDay } from "../lib/recycleBin";

/** Which area of the Permissions page controls access here. */
const AREA = "people" as const;

type EmployeeRow = typeof employees.$inferSelect;


/** Never sends password or PIN hashes, two-factor secrets or lockout counters to clients. */
export function publicEmployee(e: EmployeeRow) {
  const { passwordHash, totpSecret, totpPendingSecret, totpLastStep, tokenVersion, failedLoginCount, lockedUntil, photoKey, pinHash, pinFailures, pinLockedUntil, ...rest } = e;
  return {
    ...rest,
    hasLogin: !!passwordHash,
    hasPin: !!pinHash,
    twoFactorEnabled: !!totpSecret,
    hasPhoto: !!photoKey,
    locked: !!lockedUntil && lockedUntil > new Date(),
  };
}

/** Strips pay, home address, emergency contact and the reason someone left for viewers who are not managers. */
function directoryView(e: EmployeeRow) {
  const { payRateCents, payType, payrollProviderEmployeeId, statusReason, statusChangedById, ...rest } = publicEmployee(e);
  for (const f of EMPLOYEE_PRIVATE_CONTACT_FIELDS) delete (rest as Partial<EmployeeRow>)[f];
  return rest;
}

/** Someone looking at their own record: everything except the notes managers keep about them leaving. */
function ownView(e: EmployeeRow) {
  const { statusReason, statusChangedById, ...rest } = publicEmployee(e);
  return rest;
}

/** Fills in the reason and who/when for a status change; the reason only applies to inactive and terminated. */
function statusFields(body: { status?: string; statusReason?: string | null }, before: EmployeeRow | null, actorId: string) {
  const status = body.status ?? before?.status ?? "active";
  const changed = status !== (before?.status ?? "active");
  const out: Partial<EmployeeRow> = {};
  if (!isInactive(status)) out.statusReason = null;
  else if (body.statusReason !== undefined) out.statusReason = body.statusReason || null;
  if (changed || (out.statusReason !== undefined && out.statusReason !== (before?.statusReason ?? null))) {
    out.statusChangedAt = new Date();
    out.statusChangedById = actorId;
  }
  return out;
}

function storedListKey(key: string): StoredList {
  if (!(STORED_LISTS as readonly string[]).includes(key)) throw new HttpError(404, "Menu not found");
  return key as StoredList;
}

const routes: FastifyPluginAsync = async (app) => {
  app.addHook("preHandler", authenticate);

  app.get("/", async (req) => {
    const rows = await db
      .select()
      .from(employees)
      .where(eq(employees.companyId, req.user.companyId))
      .orderBy(asc(employees.lastName), asc(employees.firstName));
    return hasRole(roleIn(req, AREA), "manager") ? rows.map(publicEmployee) : rows.map(directoryView);
  });

  // ---- Job title and Department menus (owner edits; everyone can read) ----

  async function menus(companyId: string) {
    const [c] = await db.select({ jobTitles: companies.jobTitles, departments: companies.departments, menuLists: companies.menuLists, menuLabels: companies.menuLabels }).from(companies).where(eq(companies.id, companyId));
    const used = await db.select({ title: employees.title, department: employees.department }).from(employees).where(eq(employees.companyId, companyId));
    const docs = await db.select({ v: documents.category }).from(documents).where(eq(documents.companyId, companyId));
    const units = await db.select({ v: mixProducts.unit }).from(mixProducts).innerJoin(mixSheets, eq(mixSheets.id, mixProducts.sheetId)).where(eq(mixSheets.companyId, companyId));
    const types = await db.select({ v: assets.type }).from(assets).where(eq(assets.companyId, companyId));
    const contactTypes = await db.select({ v: propertyContacts.relation }).from(propertyContacts).where(eq(propertyContacts.companyId, companyId));
    const propTypes = await db.select({ v: properties.propertyType }).from(properties).where(eq(properties.companyId, companyId));
    const sources = await db.select({ v: customers.source, n: sql<number>`count(*)::int` }).from(customers).where(eq(customers.companyId, companyId)).groupBy(customers.source);
    const count = (vals: (string | null)[]) => vals.reduce<Record<string, number>>((n, v) => (v ? { ...n, [v]: (n[v] ?? 0) + 1 } : n), {});
    const lists = Object.fromEntries(STORED_LISTS.map((k) => [k, c.menuLists[k] ?? defaultList(k)])) as Record<StoredList, string[]>;
    return {
      jobTitles: c.jobTitles,
      departments: c.departments,
      ...lists,
      labels: c.menuLabels,
      usage: {
        jobTitles: count(used.map((u) => u.title)),
        departments: count(used.map((u) => u.department)),
        documentCategories: count(docs.map((d) => d.v)),
        mixUnits: count(units.map((d) => d.v)),
        assetTypes: count(types.map((d) => d.v)),
        contactTypes: count(contactTypes.map((d) => d.v)),
        propertyTypes: count(propTypes.map((d) => d.v)),
        leadSources: Object.fromEntries(sources.filter((r) => r.v).map((r) => [r.v!, r.n])),
      },
    };
  }

  app.get("/menus", async (req) => menus(req.user.companyId));

  /** Replaces the lists (adding, removing, reordering). Removing an entry leaves people who have it as they are. */
  app.put("/menus", { preHandler: requireRole("owner", "company") }, async (req) => {
    const body = parse(employeeMenusSchema, req.body);
    await db.update(companies).set(body).where(eq(companies.id, req.user.companyId));
    return menus(req.user.companyId);
  });

  /** Renames an entry everywhere: the list, everyone who has it, and (for departments) job postings. */
  app.post("/menus/rename", { preHandler: requireRole("owner", "company") }, async (req) => {
    const { kind, from, to } = parse(menuRenameSchema, req.body);
    const current = await menus(req.user.companyId);
    const list = current[kind];
    if (!list.includes(from)) notFound("Menu entry");
    if (from !== to && list.includes(to)) throw new HttpError(409, `"${to}" is already on the list`);
    await db.transaction(async (tx) => {
      await tx.update(companies).set({ [kind]: list.map((v) => (v === from ? to : v)) }).where(eq(companies.id, req.user.companyId));
      const col = kind === "jobTitles" ? employees.title : employees.department;
      await tx.update(employees).set(kind === "jobTitles" ? { title: to } : { department: to }).where(and(eq(employees.companyId, req.user.companyId), eq(col, from)));
      if (kind === "departments") await tx.update(jobs).set({ department: to }).where(and(eq(jobs.companyId, req.user.companyId), eq(jobs.department, from)));
    });
    return menus(req.user.companyId);
  });

  /** Replaces one of the other editable lists (document categories, Spray Mix measurements, asset types, contact types, how they heard about us). */
  app.put<{ Params: { key: string } }>("/menus/lists/:key", { preHandler: requireRole("owner", "company") }, async (req) => {
    const key = storedListKey(req.params.key);
    const { values } = parse(menuListSchema, req.body);
    const [c] = await db.select({ menuLists: companies.menuLists }).from(companies).where(eq(companies.id, req.user.companyId));
    await db.update(companies).set({ menuLists: { ...c.menuLists, [key]: values } }).where(eq(companies.id, req.user.companyId));
    return menus(req.user.companyId);
  });

  /** Renames an entry in one of those lists, and everything that uses it. */
  app.post<{ Params: { key: string } }>("/menus/lists/:key/rename", { preHandler: requireRole("owner", "company") }, async (req) => {
    const key = storedListKey(req.params.key);
    const { from, to } = parse(menuListRenameSchema, req.body);
    const current = await menus(req.user.companyId);
    const list = current[key];
    if (!list.includes(from)) notFound("Menu entry");
    if (from !== to && list.includes(to)) throw new HttpError(409, `"${to}" is already on the list`);
    const [c] = await db.select({ menuLists: companies.menuLists }).from(companies).where(eq(companies.id, req.user.companyId));
    const companyId = req.user.companyId;
    await db.transaction(async (tx) => {
      await tx.update(companies).set({ menuLists: { ...c.menuLists, [key]: list.map((v) => (v === from ? to : v)) } }).where(eq(companies.id, companyId));
      if (key === "documentCategories") await tx.update(documents).set({ category: to }).where(and(eq(documents.companyId, companyId), eq(documents.category, from)));
      if (key === "assetTypes") await tx.update(assets).set({ type: to }).where(and(eq(assets.companyId, companyId), eq(assets.type, from)));
      if (key === "contactTypes") await tx.update(propertyContacts).set({ relation: to }).where(and(eq(propertyContacts.companyId, companyId), eq(propertyContacts.relation, from)));
      if (key === "propertyTypes") await tx.update(properties).set({ propertyType: to }).where(and(eq(properties.companyId, companyId), eq(properties.propertyType, from)));
      if (key === "leadSources") await tx.update(customers).set({ source: to }).where(and(eq(customers.companyId, companyId), eq(customers.source, from)));
      if (key === "mixUnits") {
        const sheetIds = (await tx.select({ id: mixSheets.id }).from(mixSheets).where(eq(mixSheets.companyId, companyId))).map((r) => r.id);
        if (sheetIds.length) await tx.update(mixProducts).set({ unit: to }).where(and(inArray(mixProducts.sheetId, sheetIds), eq(mixProducts.unit, from)));
      }
    });
    return menus(req.user.companyId);
  });

  /** New wording for fixed choices (e.g. "terminated" → "Separated"); blank puts back the default. */
  app.put<{ Params: { key: string } }>("/menus/labels/:key", { preHandler: requireRole("owner", "company") }, async (req) => {
    const menu = MENU_LISTS.find((m) => m.key === req.params.key && m.kind === "labels");
    if (!menu || !("values" in menu)) notFound("Menu");
    const { labels } = parse(menuLabelsSchema, req.body);
    const values = menu.values as readonly string[];
    const clean = Object.fromEntries(Object.entries(labels).filter(([v, l]) => values.includes(v) && l && l.trim() && l.trim() !== defaultLabel(v)).map(([v, l]) => [v, l!.trim()]));
    const [c] = await db.select({ menuLabels: companies.menuLabels }).from(companies).where(eq(companies.id, req.user.companyId));
    await db.update(companies).set({ menuLabels: { ...c.menuLabels, [menu.key]: clean } }).where(eq(companies.id, req.user.companyId));
    return menus(req.user.companyId);
  });

  /**
   * The company whose page layouts this person's pages follow. The test company has none of its own: it is the
   * same Crewdesk with sample customers, so its pages are arranged as the real company's are, and a layout the
   * owner saves while in the test company is the real company's too. (Kept apart, a layout saved in one was
   * never seen by the people signed in to the other.)
   */
  async function layoutsOf(companyId: string) {
    const [c] = await db.select({ id: companies.id, pages: companies.pageLayouts, testOf: companies.testOfCompanyId }).from(companies).where(eq(companies.id, companyId));
    if (!c?.testOf) return c;
    const [real] = await db.select({ id: companies.id, pages: companies.pageLayouts, testOf: companies.testOfCompanyId }).from(companies).where(eq(companies.id, c.testOf));
    return real ?? c;
  }

  /** Page layouts from the owner's layout editor; every page reads them. */
  app.get("/layouts", async (req) => {
    const c = await layoutsOf(req.user.companyId);
    return { pages: c?.pages ?? {} };
  });

  /** Saves the pages sent (an empty or null page goes back to its default layout); other pages are kept. */
  app.put("/layouts", { preHandler: requireRole("owner", "company") }, async (req) => {
    const { pages } = parse(pageLayoutsUpdateSchema, req.body);
    const c = await layoutsOf(req.user.companyId);
    if (!c) throw new HttpError(404, "Company not found");
    const next = { ...(c.pages ?? {}) };
    for (const [page, layout] of Object.entries(pages)) {
      if (!layout || !Object.keys(layout).length) delete next[page];
      else next[page] = layout;
    }
    if (Object.keys(next).length > 200) throw new HttpError(400, "Too many page layouts");
    await db.update(companies).set({ pageLayouts: next }).where(eq(companies.id, c.id));
    return { pages: next };
  });

  app.get<{ Params: { id: string } }>("/:id", async (req) => {
    const [row] = await db
      .select()
      .from(employees)
      .where(and(eq(employees.id, req.params.id), eq(employees.companyId, req.user.companyId)));
    if (!row) notFound("Employee");
    if (hasRole(roleIn(req, AREA), "manager")) return publicEmployee(row);
    return row.id === req.user.sub ? ownView(row) : directoryView(row);
  });

  app.post("/", { preHandler: requireRole("admin", AREA) }, async (req) => {
    const body = parse(employeeSchema, req.body);
    if (!canManageAccount(roleIn(req, "people"), body.role)) throw new HttpError(403, "Only the owner can add admins and owners");
    const { password, sendInvite: wantsInvite, statusReason, ...rest } = body;
    const [row] = await db
      .insert(employees)
      .values({
        ...rest,
        ...(isInactive(rest.status) ? statusFields(body, null, req.user.sub) : {}),
        email: rest.email.toLowerCase(),
        companyId: req.user.companyId,
        passwordHash: password ? await bcrypt.hash(password, 10) : null,
      })
      .returning();
    // No password given: by default, email them a link to choose one.
    const invite = !password && (wantsInvite ?? true) ? await sendInvite(row, await actorName(req.user.sub)) : null;
    return { ...publicEmployee(invite ? { ...row, invitedAt: new Date() } : row), invite };
  });

  /**
   * (Re)sends the "set up your account" email. The response includes the link
   * so an admin can text it if email isn't set up or didn't arrive.
   */
  app.post<{ Params: { id: string } }>("/:id/invite", { preHandler: requireRole("admin", AREA) }, async (req) => {
    const target = await manageable(req, req.params.id, false);
    if (target.passwordHash) throw new HttpError(409, `${target.firstName} already has a login. They can use "Forgot your password?" if needed.`);
    if (isInactive(target.status)) throw new HttpError(409, `This person is ${target.status}. Make them active first.`);
    return sendInvite(target, await actorName(req.user.sub));
  });

  /** Loads someone in the caller's company that the caller is allowed to manage. */
  async function manageable(req: { user: { companyId: string; sub: string; role: Role } }, id: string, allowSelf = true) {
    const [target] = await db
      .select()
      .from(employees)
      .where(and(eq(employees.id, id), eq(employees.companyId, req.user.companyId)));
    if (!target) notFound("Employee");
    const self = target.id === req.user.sub;
    if (self ? !allowSelf : !canManageAccount(roleIn(req, "people"), target.role as Role)) {
      throw new HttpError(403, self ? "Use your Security settings for your own account" : "Only the owner can change another admin's or the owner's account");
    }
    return target;
  }

  app.patch<{ Params: { id: string } }>("/:id", { preHandler: requireRole("admin", AREA) }, async (req) => {
    const body = parse(partialOf(employeeSchema), req.body);
    const target = await manageable(req, req.params.id);
    if (body.role && body.role !== target.role) {
      if (target.id === req.user.sub) throw new HttpError(403, "You can't change your own role");
      if (!canManageAccount(roleIn(req, "people"), body.role)) throw new HttpError(403, "Only the owner can make someone an admin or owner");
    }
    const { password, statusReason, ...rest } = body;
    // A pay change becomes a dated rate in the pay history (today unless a start date is given), so
    // payroll for earlier dates keeps the old rate. The current pay follows from the history.
    const { payEffectiveDate } = parse(z.object({ payEffectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }), req.body);
    const payChanged = (rest.payRateCents !== undefined && rest.payRateCents !== target.payRateCents) || (rest.payType !== undefined && rest.payType !== target.payType);
    if (payChanged) {
      await setRate(db, target, { effectiveDate: payEffectiveDate ?? (await companyToday(req.user.companyId)), payType: rest.payType ?? target.payType, payRateCents: rest.payRateCents ?? target.payRateCents }, req.user.sub);
    }
    delete rest.payRateCents;
    delete rest.payType;
    const changes = Object.fromEntries(Object.entries({
      ...rest,
      ...statusFields(body, target, req.user.sub),
      ...(rest.email ? { email: rest.email.toLowerCase() } : {}),
      ...(password ? { passwordHash: await bcrypt.hash(password, 10) } : {}),
    }).filter(([, v]) => v !== undefined));
    const where = and(eq(employees.id, req.params.id), eq(employees.companyId, req.user.companyId));
    const [row] = Object.keys(changes).length
      ? await db.update(employees).set(changes).where(where).returning()
      : await db.select().from(employees).where(where);
    if (!row) notFound("Employee");
    // Anything that changes who can sign in, or as what, ends their current sessions.
    const changedAccess =
      !!password ||
      (rest.email !== undefined && rest.email.toLowerCase() !== target.email) ||
      (rest.role !== undefined && rest.role !== target.role) ||
      (isInactive(rest.status) && !isInactive(target.status));
    return publicEmployee(changedAccess ? await signOutEverywhere(row.id) : row);
  });

  /** Someone's pay history (managers and up in People, like the rest of their pay). */
  app.get<{ Params: { id: string } }>("/:id/pay-rates", { preHandler: requireRole("manager", AREA) }, async (req) => {
    const [e] = await db.select().from(employees).where(and(eq(employees.id, req.params.id), eq(employees.companyId, req.user.companyId)));
    if (!e) notFound("Employee");
    const rows = await db.select().from(payRates).where(eq(payRates.employeeId, e.id)).orderBy(desc(payRates.effectiveDate));
    const names = await db.select({ id: employees.id, firstName: employees.firstName, lastName: employees.lastName }).from(employees).where(eq(employees.companyId, req.user.companyId));
    const today = await companyToday(req.user.companyId);
    const current = rateOn(rows, today);
    const history = rows.length ? rows : [{ id: null, effectiveDate: e.startDate ?? "2000-01-01", payType: e.payType, payRateCents: e.payRateCents, note: "Starting rate", createdById: null, createdAt: null }];
    return history.map((r) => {
      const who = names.find((n) => n.id === r.createdById);
      return { ...r, createdBy: who ? `${who.firstName} ${who.lastName}` : null, current: !rows.length || r.id === current?.id, upcoming: r.effectiveDate > today };
    });
  });

  /** Adds a raise (or any pay change) from a date; the same date replaces that entry. */
  app.post<{ Params: { id: string } }>("/:id/pay-rates", { preHandler: requireRole("admin", AREA) }, async (req) => {
    const body = parse(payRateSchema, req.body);
    const target = await manageable(req, req.params.id);
    await setRate(db, target, body, req.user.sub);
    return { ok: true, warning: await approvedOverlap(req.user.companyId, body.effectiveDate) };
  });

  /** Removes a rate entered by mistake (not the only one). */
  app.delete<{ Params: { id: string; rateId: string } }>("/:id/pay-rates/:rateId", { preHandler: requireRole("admin", AREA) }, async (req) => {
    const target = await manageable(req, req.params.id);
    const rows = await db.select().from(payRates).where(eq(payRates.employeeId, target.id));
    const rate = rows.find((r) => r.id === req.params.rateId);
    if (!rate) notFound("Pay rate");
    if (rows.length === 1) throw new HttpError(400, "Everyone needs at least one pay rate. Add the right one first, then remove this.");
    // To the recycle bin. What they are paid today follows the rates that are left; put back, it is as it was.
    const today = await companyToday(req.user.companyId);
    await binWith(binBy(req), "pay_rate", `Pay rate: ${target.firstName} ${target.lastName}`, `${formatMoney(rate.payRateCents)} ${rate.payType} from ${binDay(rate.effectiveDate)}`, async (entry, tx) => {
      await entry.take("pay_rates", [rate.id]);
      const now = await syncCurrentPay(tx as unknown as DB, target.id, today);
      if (now && (now.payType !== target.payType || now.payRateCents !== target.payRateCents)) {
        entry.changed("employees", target.id, { pay_type: target.payType, pay_rate_cents: target.payRateCents }, { pay_type: now.payType, pay_rate_cents: now.payRateCents });
      }
    });
    return { ok: true, warning: await approvedOverlap(req.user.companyId, rate.effectiveDate) };
  });

  /** Approved pay periods keep their saved figures; say so when a change reaches back into one. */
  async function approvedOverlap(companyId: string, from: string) {
    const [p] = await db.select({ id: payPeriods.id }).from(payPeriods)
      .where(and(eq(payPeriods.companyId, companyId), eq(payPeriods.status, "approved"), gte(payPeriods.periodEnd, from))).limit(1);
    return p ? "Pay periods already approved for those dates keep the figures they were approved with. To recalculate one, an admin can reopen it and approve it again." : null;
  }

  /** Ends all of someone's sessions, e.g. a lost phone or the day they leave. */
  app.post<{ Params: { id: string } }>("/:id/sign-out-everywhere", { preHandler: requireRole("admin", AREA) }, async (req) => {
    const target = await manageable(req, req.params.id);
    await signOutEverywhere(target.id);
    return { ok: true };
  });

  /**
   * For someone who lost their phone and backup codes: turns two-factor off
   * and signs them out. If their role requires it, they'll set it up again at
   * their next sign-in. Unlocks the account too.
   */
  app.post<{ Params: { id: string } }>("/:id/reset-two-factor", { preHandler: requireRole("admin", AREA) }, async (req) => {
    const target = await manageable(req, req.params.id, false);
    await db
      .update(employees)
      .set({ totpSecret: null, totpPendingSecret: null, totpEnabledAt: null, totpLastStep: null, failedLoginCount: 0, lockedUntil: null })
      .where(eq(employees.id, target.id));
    await db.delete(recoveryCodes).where(eq(recoveryCodes.employeeId, target.id));
    await signOutEverywhere(target.id);
    return { ok: true };
  });

  /** Unlocks an account locked by too many failed sign-in attempts. */
  app.post<{ Params: { id: string } }>("/:id/unlock", { preHandler: requireRole("admin", AREA) }, async (req) => {
    const target = await manageable(req, req.params.id);
    await db.update(employees).set({ failedLoginCount: 0, lockedUntil: null }).where(eq(employees.id, target.id));
    return { ok: true };
  });

  // ---- Profile photos ----

  /** Admins can set anyone's photo (within canManageAccount); everyone can set their own. */
  async function photoTarget(req: { user: { companyId: string; sub: string; role: Role } }, id: string) {
    if (id === req.user.sub) {
      const [me] = await db.select().from(employees).where(eq(employees.id, id));
      return me;
    }
    if (!hasRole(roleIn(req, AREA), "admin")) throw new HttpError(403, "You can only change your own photo");
    return manageable(req, id);
  }

  /** multipart/form-data with one image (JPEG, PNG or WebP, up to 5 MB). */
  app.put<{ Params: { id: string } }>("/:id/photo", async (req) => {
    const target = await photoTarget(req, req.params.id);
    const file = await req.file();
    if (!file) throw new HttpError(400, "No photo uploaded");
    const buf = await file.toBuffer();
    if (buf.length > MAX_PHOTO_BYTES) throw new HttpError(400, "That photo is too large (5 MB max)");
    if (!imageType(buf)) throw new HttpError(400, "Use a JPEG, PNG or WebP photo");
    const key = `${req.user.companyId}/photos/${target.id}-${randomUUID()}`;
    await storage.put(key, buf);
    const [row] = await db.update(employees).set({ photoKey: key, photoUpdatedAt: new Date() }).where(eq(employees.id, target.id)).returning();
    return publicEmployee(row);
  });

  app.delete<{ Params: { id: string } }>("/:id/photo", async (req) => {
    const target = await photoTarget(req, req.params.id);
    const [row] = await db.update(employees).set({ photoKey: null, photoUpdatedAt: new Date() }).where(eq(employees.id, target.id)).returning();
    return publicEmployee(row);
  });

  /** Anyone in the company can see coworkers' photos. Add ?v=<photoUpdatedAt> so a new photo isn't served from cache. */
  app.get<{ Params: { id: string } }>("/:id/photo", async (req, reply) => {
    const [row] = await db
      .select({ photoKey: employees.photoKey })
      .from(employees)
      .where(and(eq(employees.id, req.params.id), eq(employees.companyId, req.user.companyId)));
    if (!row?.photoKey) notFound("Photo");
    const buf = await storage.get(row.photoKey);
    reply.header("Content-Type", imageType(buf) ?? "application/octet-stream");
    reply.header("Cache-Control", "private, max-age=86400");
    reply.header("X-Content-Type-Options", "nosniff");
    return reply.send(buf);
  });

  /** Lets an employee update their own phone, home address and emergency contact. Passwords change via /auth/password. */
  app.patch("/me/profile", async (req) => {
    const body = parse(employeeContactSchema, req.body);
    const changes = Object.fromEntries(Object.entries(body).filter(([, v]) => v !== undefined));
    const [row] = Object.keys(changes).length
      ? await db.update(employees).set(changes).where(eq(employees.id, req.user.sub)).returning()
      : await db.select().from(employees).where(eq(employees.id, req.user.sub));
    return ownView(row);
  });

  /* ── The office's notes about an employee. People admins only, and never shown to the person they're about. ── */
  const notAboutYou = async (req: FastifyRequest) => {
    if ((req.params as { id: string }).id === req.user.sub && req.user.role !== "owner") throw new HttpError(403, "Notes about you aren't shown to you");
  };
  const notesFor = { preHandler: [requireRole("admin", AREA), notAboutYou] };
  const noteView = (n: typeof employeeNotes.$inferSelect, first: string | null, last: string | null) =>
    ({ id: n.id, body: n.body, createdAt: n.createdAt, editedAt: n.editedAt, authorId: n.authorId, author: first ? `${first} ${last}` : null });
  const listNotes = async (companyId: string, employeeId: string) =>
    (await db.select({ n: employeeNotes, first: employees.firstName, last: employees.lastName }).from(employeeNotes)
      .leftJoin(employees, eq(employees.id, employeeNotes.authorId))
      .where(and(eq(employeeNotes.companyId, companyId), eq(employeeNotes.employeeId, employeeId)))
      .orderBy(desc(employeeNotes.createdAt))).map((r) => noteView(r.n, r.first, r.last));
  const employeeIn = async (companyId: string, id: string) => {
    const [e] = await db.select({ id: employees.id }).from(employees).where(and(eq(employees.id, id), eq(employees.companyId, companyId)));
    if (!e) notFound("Employee");
  };

  app.get<{ Params: { id: string } }>("/:id/notes", notesFor, async (req) => {
    await employeeIn(req.user.companyId, req.params.id);
    return listNotes(req.user.companyId, req.params.id);
  });
  app.post<{ Params: { id: string } }>("/:id/notes", notesFor, async (req) => {
    await employeeIn(req.user.companyId, req.params.id);
    const { body } = parse(employeeNoteSchema, req.body);
    await db.insert(employeeNotes).values({ companyId: req.user.companyId, employeeId: req.params.id, body, authorId: req.user.sub });
    return listNotes(req.user.companyId, req.params.id);
  });
  app.put<{ Params: { id: string; noteId: string } }>("/:id/notes/:noteId", notesFor, async (req) => {
    const { body } = parse(employeeNoteSchema, req.body);
    const changed = await db.update(employeeNotes).set({ body, editedAt: new Date() })
      .where(and(eq(employeeNotes.id, req.params.noteId), eq(employeeNotes.employeeId, req.params.id), eq(employeeNotes.companyId, req.user.companyId))).returning({ id: employeeNotes.id });
    if (!changed.length) notFound("Note");
    return listNotes(req.user.companyId, req.params.id);
  });
  /** Into the recycle bin, without its words: nobody reads the notes kept about themselves, the owner included. */
  app.delete<{ Params: { id: string; noteId: string } }>("/:id/notes/:noteId", notesFor, async (req) => {
    if (!(await binEmployeeNote({ companyId: req.user.companyId, byId: req.user.sub }, req.params.noteId, req.params.id))) notFound("Note");
    return listNotes(req.user.companyId, req.params.id);
  });
};

export default routes;
