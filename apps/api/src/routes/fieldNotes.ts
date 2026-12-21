import type { FastifyPluginAsync, FastifyRequest } from "fastify";
import { and, eq, isNotNull, isNull } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db";
import { fieldNotes, properties, visitFiles, visits } from "../db/schema";
import { authenticate, requireRole } from "../lib/auth";
import { sendStored } from "../lib/attachments";
import { HttpError, notFound, parse } from "../lib/errors";
import { fieldNoteViews, isGalleryType, propertyPhotos, unreviewedCount } from "../lib/fieldNotes";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Notes from the field, for the office: the list to read through, marking one read, and putting one in the
 * property's notes so techs see it on every stop there. Techs write them from a stop (the work order routes).
 */
const routes: FastifyPluginAsync = async (app) => {
  app.addHook("preHandler", authenticate);
  app.addHook("preHandler", requireRole("manager", "customers"));

  app.get<{ Querystring: { status?: string; propertyId?: string } }>("/", async (req) => {
    const { companyId } = req.user;
    // One property's (its page): every note from stops there, read or not, newest first; `waiting` counts its unread.
    if (req.query.propertyId !== undefined) {
      const pid = req.query.propertyId;
      const [p] = UUID.test(pid) ? await db.select({ id: properties.id }).from(properties).where(and(eq(properties.id, pid), eq(properties.companyId, companyId))) : [];
      if (!p) notFound("Property");
      const notes = await fieldNoteViews(companyId, eq(fieldNotes.propertyId, p.id));
      return { waiting: notes.filter((n) => !n.reviewedAt).length, notes };
    }
    const reviewed = req.query.status === "reviewed";
    return { waiting: await unreviewedCount(companyId), notes: await fieldNoteViews(companyId, reviewed ? isNotNull(fieldNotes.reviewedAt) : isNull(fieldNotes.reviewedAt)) };
  });
  app.get("/count", async (req) => ({ waiting: await unreviewedCount(req.user.companyId) }));

  const mine = async (req: FastifyRequest, id: string) => {
    const [n] = UUID.test(id) ? await db.select().from(fieldNotes).where(and(eq(fieldNotes.id, id), eq(fieldNotes.companyId, req.user.companyId))) : [];
    if (!n) notFound("Note");
    return n;
  };

  /** Read (or not yet, to put one back on the list). */
  app.post<{ Params: { id: string } }>("/:id/review", async (req) => {
    const n = await mine(req, req.params.id);
    const { reviewed } = parse(z.object({ reviewed: z.boolean().default(true) }), req.body ?? {});
    await db.update(fieldNotes).set(reviewed ? { reviewedAt: n.reviewedAt ?? new Date(), reviewedById: n.reviewedById ?? req.user.sub } : { reviewedAt: null, reviewedById: null }).where(eq(fieldNotes.id, n.id));
    return (await fieldNoteViews(req.user.companyId, eq(fieldNotes.id, n.id)))[0];
  });

  /**
   * Into the property's notes: the words (as the office edits them) go on the end of its access notes, which techs
   * see on every stop there and dispatch sees on the stop. The note counts as read.
   */
  app.post<{ Params: { id: string } }>("/:id/share", async (req) => {
    const n = await mine(req, req.params.id);
    const { text } = parse(z.object({ text: z.string().trim().min(1, "Type what techs should see").max(1000) }), req.body);
    if (!n.propertyId) throw new HttpError(400, "This note isn't about a property, so there are no property notes to put it in");
    if (n.sharedAt) throw new HttpError(400, "This note is already in the property's notes. Edit them on the property's page");
    await db.transaction(async (tx) => {
      const [p] = await tx.select({ id: properties.id, accessNotes: properties.accessNotes }).from(properties).where(and(eq(properties.id, n.propertyId!), eq(properties.companyId, req.user.companyId))).for("update");
      if (!p) throw new HttpError(400, "That property isn't there any more");
      const next = [p.accessNotes?.trim(), text].filter(Boolean).join("\n");
      if (next.length > 2000) throw new HttpError(400, "The property's notes are full. Shorten them on the property's page first");
      await tx.update(properties).set({ accessNotes: next, updatedAt: new Date() }).where(eq(properties.id, p.id));
      await tx.update(fieldNotes).set({ sharedAt: new Date(), reviewedAt: n.reviewedAt ?? new Date(), reviewedById: n.reviewedById ?? req.user.sub }).where(eq(fieldNotes.id, n.id));
    });
    return (await fieldNoteViews(req.user.companyId, eq(fieldNotes.id, n.id)))[0];
  });
};

export default routes;

/**
 * A property's photos in one place: every picture and short video from its work orders, newest first. Anyone on the
 * team can see a property's (the app's Customers tab shows every property's visits and photos at the Basic level of
 * "Customers in the app"), so the last visit's "problem" photo is there when the next tech arrives.
 */
export const propertyPhotoRoutes: FastifyPluginAsync = async (app) => {
  app.addHook("preHandler", authenticate);

  const property = async (req: FastifyRequest, id: string) => {
    const [p] = UUID.test(id) ? await db.select({ id: properties.id }).from(properties).where(and(eq(properties.id, id), eq(properties.companyId, req.user.companyId))) : [];
    if (!p) notFound("Property");
    return p;
  };

  app.get<{ Params: { propertyId: string }; Querystring: { limit?: string } }>("/:propertyId", async (req) => {
    const p = await property(req, req.params.propertyId);
    const limit = Math.min(Math.max(Number(req.query.limit) || 60, 1), 300);
    return propertyPhotos(req.user.companyId, p.id, limit);
  });

  app.get<{ Params: { propertyId: string; fileId: string }; Querystring: { download?: string } }>("/:propertyId/:fileId", async (req, reply) => {
    const p = await property(req, req.params.propertyId);
    const [row] = UUID.test(req.params.fileId) ? await db.select({ f: visitFiles }).from(visitFiles).innerJoin(visits, eq(visits.id, visitFiles.visitId))
      .where(and(eq(visitFiles.id, req.params.fileId), eq(visits.propertyId, p.id), eq(visits.companyId, req.user.companyId))) : [];
    if (!row || !isGalleryType(row.f.contentType)) notFound("Photo");
    return sendStored(reply, row.f, !!req.query.download);
  });
};
