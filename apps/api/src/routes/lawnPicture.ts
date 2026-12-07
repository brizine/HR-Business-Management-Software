import type { FastifyPluginAsync } from "fastify";
import { and, eq } from "drizzle-orm";
import { formatAddress } from "@crewdesk/shared";
import { db } from "../db";
import { companies, measurements, properties } from "../db/schema";
import { authenticate } from "../lib/auth";
import { HttpError } from "../lib/errors";
import { imageryFor } from "../lib/imagery";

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
};

export default routes;

/** What the picture's page draws, from its short-lived link (no session needed). */
export const lawnPictureViewRoutes: FastifyPluginAsync = async (app) => {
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
