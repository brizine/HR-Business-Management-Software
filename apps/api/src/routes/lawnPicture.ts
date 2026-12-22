import type { FastifyPluginAsync } from "fastify";
import { and, eq } from "drizzle-orm";
import { formatAddress } from "@crewdesk/shared";
import { db } from "../db";
import { companies, measurements, properties } from "../db/schema";
import { authenticate } from "../lib/auth";
import { HttpError } from "../lib/errors";
import { imageryFor } from "../lib/imagery";
import { LAWN_COLORS, lawnBaseImage, lawnFrame, lawnOverlayPng } from "../lib/lawnImage";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** How long a lawn picture's link works: long enough to look at it on the job, short enough not to be passed around. */
const LINK_MINUTES = 15;

/**
 * The lawn picture for the phone: a property's measurement (its outlines over the aerial photo, with the sizes),
 * opened in the phone's browser through a link that works for a few minutes, so the tech doesn't sign in again.
 * The office sees the same picture on the property's page.
 */
const routes: FastifyPluginAsync = async (app) => {
  app.addHook("preHandler", authenticate);

  app.post<{ Params: { propertyId: string } }>("/:propertyId/link", async (req) => {
    const [p] = UUID.test(req.params.propertyId) ? await db.select({ id: properties.id, measurementId: properties.measurementId }).from(properties)
      .where(and(eq(properties.id, req.params.propertyId), eq(properties.companyId, req.user.companyId))) : [];
    if (!p) throw new HttpError(404, "Property not found");
    if (!p.measurementId) throw new HttpError(404, "This property has no lawn picture yet. The office adds one from Property Measure");
    const token = app.jwt.sign({ sub: req.user.sub, companyId: req.user.companyId, role: req.user.role, purpose: "lawn", property: p.id }, { expiresIn: `${LINK_MINUTES}m` });
    return { path: `/lawn?t=${token}`, minutes: LINK_MINUTES };
  });

  /** The property and its saved measurement, or a 404 the app can show. */
  const lawnOf = async (companyId: string, propertyId: string) => {
    const [p] = UUID.test(propertyId) ? await db.select().from(properties).where(and(eq(properties.id, propertyId), eq(properties.companyId, companyId))) : [];
    if (!p) throw new HttpError(404, "Property not found");
    const [m] = p.measurementId ? await db.select().from(measurements).where(and(eq(measurements.id, p.measurementId), eq(measurements.companyId, companyId))) : [];
    if (!m) throw new HttpError(404, "This property has no lawn picture yet. The office adds one from Property Measure");
    return { p, m };
  };

  /**
   * The lawn picture as two images the app lays one on the other: the aerial photo of the area (a link to the photo's
   * own map server, which the phone loads) and the measured outlines drawn here, the same size. With the sizes and a
   * key of the colors used.
   */
  app.get<{ Params: { propertyId: string } }>("/:propertyId/image", async (req, reply) => {
    const { p, m } = await lawnOf(req.user.companyId, req.params.propertyId);
    const frame = lawnFrame(m);
    const imagery = await imageryFor(req.user.companyId).catch(() => ({ sources: [] }));
    const base = lawnBaseImage(frame, imagery.sources, m.imagery);
    const shapes = m.shapes ?? [];
    const has = (test: (s: (typeof shapes)[number]) => boolean) => shapes.some(test);
    reply.header("Cache-Control", "private, no-store");
    return {
      width: frame.width, height: frame.height,
      base: base.url, photo: base.label,
      // A plain link (no sign-in header: not every place the app shows a picture can send one), good for a day's work.
      overlay: `/public/lawn/overlay.png?t=${app.jwt.sign({ sub: req.user.sub, companyId: req.user.companyId, role: req.user.role, purpose: "lawn-overlay", property: p.id }, { expiresIn: `${OVERLAY_HOURS}h` })}`,
      address: formatAddress(p), measuredAt: m.updatedAt,
      sizes: { front: p.frontSqFt, back: p.backSqFt, other: p.otherSqFt, total: p.lawnSqFt },
      key: [
        has((s) => s.kind === "turf" && s.zone === "front") && { label: "Front lawn", color: LAWN_COLORS.front },
        has((s) => s.kind === "turf" && s.zone === "back") && { label: "Back lawn", color: LAWN_COLORS.back },
        has((s) => s.kind === "turf" && !s.zone) && { label: "Treated area", color: LAWN_COLORS.turf },
        has((s) => s.kind === "cut") && { label: "Left out (beds, the house, a pool)", color: LAWN_COLORS.cut },
        has((s) => s.kind === "line") && { label: "A measured line", color: LAWN_COLORS.line },
      ].filter(Boolean),
    };
  });

};

/** How long the outlines image's link works (a day's work; it holds only colored shapes, nothing about the customer). */
const OVERLAY_HOURS = 12;
/** Drawn overlays, by measurement and when it last changed (each is drawn once, not on every look). */
const overlays = new Map<string, Buffer>();

export default routes;

/** What the picture's page draws, from its short-lived link (no session needed). */
export const lawnPictureViewRoutes: FastifyPluginAsync = async (app) => {
  /** The measured outlines as a see-through PNG, for the app to lay over the aerial photo (from its signed link). */
  app.get<{ Querystring: { t?: string } }>("/overlay.png", async (req, reply) => {
    let claims: { property?: string; purpose?: string; companyId: string };
    try { claims = app.jwt.verify(req.query.t ?? ""); } catch { throw new HttpError(404, "This picture's link has expired"); }
    if (claims.purpose !== "lawn-overlay" || !claims.property) throw new HttpError(404, "Not found");
    const [p] = await db.select({ measurementId: properties.measurementId }).from(properties).where(and(eq(properties.id, claims.property), eq(properties.companyId, claims.companyId)));
    const [m] = p?.measurementId ? await db.select().from(measurements).where(and(eq(measurements.id, p.measurementId), eq(measurements.companyId, claims.companyId))) : [];
    if (!m) throw new HttpError(404, "This property has no lawn picture any more");
    const key = `${m.id}:${m.updatedAt.getTime()}`;
    let png = overlays.get(key);
    if (!png) {
      png = lawnOverlayPng(m.shapes ?? [], lawnFrame(m));
      overlays.set(key, png);
      if (overlays.size > 60) overlays.delete(overlays.keys().next().value!);
    }
    reply.header("Cache-Control", "private, max-age=3600").type("image/png");
    return reply.send(png);
  });

  app.get<{ Querystring: { t?: string } }>("/", async (req, reply) => {
    let claims: { property?: string; purpose?: string; companyId: string };
    try { claims = app.jwt.verify(req.query.t ?? ""); } catch { throw new HttpError(404, "This link has expired. Open the lawn picture again from the stop in Crewdesk."); }
    if (claims.purpose !== "lawn" || !claims.property) throw new HttpError(404, "Not found");
    const [p] = await db.select().from(properties).where(and(eq(properties.id, claims.property), eq(properties.companyId, claims.companyId)));
    const [m] = p?.measurementId ? await db.select().from(measurements).where(and(eq(measurements.id, p.measurementId), eq(measurements.companyId, claims.companyId))) : [];
    if (!p || !m) throw new HttpError(404, "This property has no lawn picture any more");
    const [c] = await db.select({ name: companies.name }).from(companies).where(eq(companies.id, claims.companyId));
    const imagery = await imageryFor(claims.companyId).catch(() => ({ sources: [] as unknown[] }));
    reply.header("Cache-Control", "private, no-store");
    return {
      company: c?.name ?? "",
      address: formatAddress(p),
      // The property's own sizes (the office may have corrected them by hand after measuring).
      sizes: { front: p.frontSqFt, back: p.backSqFt, other: p.otherSqFt, total: p.lawnSqFt },
      measurement: {
        id: m.id, name: m.name, address: m.address, lat: m.lat, lng: m.lng, zoom: m.zoom, imagery: m.imagery, pinLat: m.pinLat, pinLng: m.pinLng,
        shapes: m.shapes, netSqFt: m.netSqFt, frontSqFt: m.frontSqFt, backSqFt: m.backSqFt, updatedAt: m.updatedAt,
      },
      sources: imagery.sources,
    };
  });
};
