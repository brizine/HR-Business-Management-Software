import type { FastifyPluginAsync } from "fastify";
import { and, asc, eq } from "drizzle-orm";
import { db } from "../db";
import { productLabels, products } from "../db/schema";
import { authenticate } from "../lib/auth";
import { HttpError } from "../lib/errors";
import { currentLabels } from "../lib/productLabels";
import { storage } from "../lib/storage";

/**
 * Product labels for everyone who applies the products (techs in the app, and anyone on the website): each active
 * product's current label, opened through a link that works for 5 minutes (so a phone's viewer can open it without
 * signing in). Labels are uploaded in Chemical Tracking → Products.
 */
const routes: FastifyPluginAsync = async (app) => {
  app.addHook("preHandler", authenticate);

  /** Active products that have a label, by name, with what a tech checks before applying (EPA number, signal word, re-entry). */
  app.get("/", async (req) => {
    const { companyId } = req.user;
    const list = await db.select({
      id: products.id, name: products.name, manufacturer: products.manufacturer, epaRegNo: products.epaRegNo, signalWord: products.signalWord,
      reiHours: products.reiHours, restrictedUse: products.restrictedUse,
    }).from(products).where(and(eq(products.companyId, companyId), eq(products.active, true))).orderBy(asc(products.name));
    const labels = await currentLabels(companyId, list.map((p) => p.id));
    return list.filter((p) => labels.has(p.id)).map((p) => {
      const l = labels.get(p.id)!;
      return { productId: p.id, name: p.name, manufacturer: p.manufacturer, epaRegNo: p.epaRegNo, signalWord: p.signalWord, reiHours: p.reiHours, restrictedUse: p.restrictedUse,
        label: { id: l.id, fileName: l.fileName, contentType: l.contentType, sizeBytes: l.sizeBytes, uploadedAt: l.createdAt } };
    });
  });

  /** A 5-minute link that opens one label in a browser or the phone's viewer, without signing in. */
  app.post<{ Params: { labelId: string } }>("/:labelId/link", async (req) => {
    if (!/^[0-9a-f-]{36}$/i.test(req.params.labelId)) throw new HttpError(404, "Label not found");
    const [l] = await db.select({ id: productLabels.id }).from(productLabels).where(and(eq(productLabels.id, req.params.labelId), eq(productLabels.companyId, req.user.companyId)));
    if (!l) throw new HttpError(404, "Label not found");
    const token = app.jwt.sign({ sub: req.user.sub, companyId: req.user.companyId, role: req.user.role, purpose: "label", label: l.id }, { expiresIn: "5m" });
    return { path: `/product-labels/view?t=${token}` };
  });
};

export default routes;

/** Opens a label from its short-lived link (no session needed). */
export const productLabelViewRoutes: FastifyPluginAsync = async (app) => {
  app.get<{ Querystring: { t?: string } }>("/", async (req, reply) => {
    let claims: { label?: string; purpose?: string; companyId: string };
    try { claims = app.jwt.verify(req.query.t ?? ""); } catch { throw new HttpError(404, "This link has expired. Open the label again from Crewdesk."); }
    if (claims.purpose !== "label" || !claims.label) throw new HttpError(404, "Not found");
    const [l] = await db.select().from(productLabels).where(and(eq(productLabels.id, claims.label), eq(productLabels.companyId, claims.companyId)));
    if (!l) throw new HttpError(404, "Label not found");
    reply.header("Content-Type", l.contentType);
    reply.header("Content-Disposition", `inline; filename="${l.fileName.replace(/["\\]/g, "")}"`);
    reply.header("Cache-Control", "private, no-store");
    reply.header("X-Content-Type-Options", "nosniff");
    return reply.send(await storage.get(l.storageKey));
  });
};
