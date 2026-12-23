import type { FastifyPluginAsync, FastifyReply } from "fastify";
import { randomUUID } from "node:crypto";
import { and, desc, eq, getTableColumns, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db";
import { assets, documents, employees } from "../db/schema";
import { authenticate, isManager } from "../lib/auth";
import { binOne } from "../lib/binItems";
import { HttpError, notFound, parse } from "../lib/errors";
import { storage } from "../lib/storage";
import { except, notify } from "../lib/notify";
import { completeSignTaskFor } from "./onboarding";

/** Which area of the Permissions page controls access here. */
const AREA = "documents" as const;

/** Text files are served as UTF-8 so characters like "—" display correctly. */
const contentType = (mime: string) => (mime.startsWith("text/") && !mime.includes("charset") ? `${mime}; charset=utf-8` : mime);

const routes: FastifyPluginAsync = async (app) => {
  app.addHook("preHandler", authenticate);

  /**
   * Managers see everything; employees see company-wide docs and their own. `mine=true` (the
   * phone app's Me tab) is just your own documents and company-wide ones, for everyone.
   */
  app.get<{ Querystring: { employeeId?: string; assetId?: string; mine?: string } }>("/", async (req) => {
    const { companyId, sub } = req.user;
    const filters = [eq(documents.companyId, companyId)];
    if (req.query.employeeId) filters.push(eq(documents.employeeId, req.query.employeeId));
    if (req.query.assetId) filters.push(eq(documents.assetId, req.query.assetId));
    if (req.query.mine === "true") filters.push(or(eq(documents.employeeId, sub), and(isNull(documents.employeeId), isNull(documents.assetId)))!);
    else if (!isManager(req, AREA)) filters.push(or(eq(documents.employeeId, sub), isNull(documents.employeeId))!);
    // With whose file it's in and which asset it's for, so lists can show and search them.
    return db
      .select({
        ...getTableColumns(documents),
        employeeName: sql<string | null>`case when ${employees.id} is null then null else ${employees.firstName} || ' ' || ${employees.lastName} end`,
        assetName: assets.name,
      })
      .from(documents)
      .leftJoin(employees, eq(employees.id, documents.employeeId))
      .leftJoin(assets, eq(assets.id, documents.assetId))
      .where(and(...filters))
      .orderBy(desc(documents.createdAt));
  });

  /**
   * multipart/form-data upload. Fields: file, name?, category?, employeeId?,
   * assetId?, requiresSignature?. Employees may only upload to their own file.
   */
  app.post("/", async (req) => {
    const file = await req.file();
    if (!file) throw new HttpError(400, "No file uploaded");
    const field = (n: string) => {
      const f = file.fields[n] as { value?: string } | undefined;
      return f?.value || undefined;
    };
    let employeeId = field("employeeId") ?? null;
    if (!isManager(req, AREA)) employeeId = req.user.sub;

    const buf = await file.toBuffer();
    const key = `${req.user.companyId}/${randomUUID()}-${file.filename.replace(/[^\w.-]/g, "_")}`;
    await storage.put(key, buf);

    const [row] = await db
      .insert(documents)
      .values({
        companyId: req.user.companyId,
        employeeId,
        assetId: field("assetId") ?? null,
        name: field("name") ?? file.filename,
        category: field("category") ?? "general",
        storageKey: key,
        mimeType: file.mimetype,
        sizeBytes: buf.length,
        requiresSignature: field("requiresSignature") === "true",
        uploadedById: req.user.sub,
      })
      .returning();
    if (row.requiresSignature && row.employeeId) {
      notify(req.user.companyId, except([row.employeeId], req.user.sub), {
        kind: "documents.sign",
        title: "Document ready for your signature",
        body: row.name,
        link: { screen: "documents" },
      });
    }
    return row;
  });

  async function loadVisible(req: { user: { companyId: string; sub: string; role: string } }, id: string) {
    const [doc] = await db
      .select()
      .from(documents)
      .where(and(eq(documents.id, id), eq(documents.companyId, req.user.companyId)));
    if (!doc) notFound("Document");
    if (!isManager(req as never, AREA) && doc.employeeId && doc.employeeId !== req.user.sub) notFound("Document");
    return doc;
  }

  async function sendFile(reply: FastifyReply, doc: typeof documents.$inferSelect) {
    reply.header("Content-Type", contentType(doc.mimeType));
    reply.header("Content-Disposition", `attachment; filename="${doc.name.replace(/["\\]/g, "")}"`);
    reply.header("Cache-Control", "private, no-store");
    return reply.send(await storage.get(doc.storageKey));
  }

  app.get<{ Params: { id: string } }>("/:id/download", async (req, reply) => {
    const doc = await loadVisible(req, req.params.id);
    return sendFile(reply, doc);
  });

  /**
   * A 5-minute link that opens one document in a browser or viewer without
   * the session (the phone app uses it so people can read before signing).
   */
  app.post<{ Params: { id: string } }>("/:id/link", async (req) => {
    const doc = await loadVisible(req, req.params.id);
    const token = app.jwt.sign({ sub: req.user.sub, companyId: req.user.companyId, role: req.user.role, purpose: "view", doc: doc.id }, { expiresIn: "5m" });
    return { path: `/documents/view?t=${token}` };
  });

  /**
   * Records a typed-name e-signature with timestamp and IP. For legally
   * stronger signing (audit trail PDFs), integrate a provider like Dropbox Sign.
   */
  app.post<{ Params: { id: string } }>("/:id/sign", async (req) => {
    const { signedName } = parse(z.object({ signedName: z.string().min(2) }), req.body);
    const doc = await loadVisible(req, req.params.id);
    if (!doc.requiresSignature) throw new HttpError(400, "This document does not require a signature");
    if (doc.employeeId !== req.user.sub) throw new HttpError(403, "Only the assigned employee can sign");
    if (doc.signedAt) throw new HttpError(409, "Already signed");
    const [row] = await db
      .update(documents)
      .set({ signedAt: new Date(), signedName, signedIp: req.ip })
      .where(eq(documents.id, doc.id))
      .returning();
    await completeSignTaskFor(doc.id, req.user.sub);
    return row;
  });

  app.delete<{ Params: { id: string } }>("/:id", async (req) => {
    if (!isManager(req, AREA)) throw new HttpError(403, "Only managers can delete documents");
    const [row] = await db.select().from(documents).where(and(eq(documents.id, req.params.id), eq(documents.companyId, req.user.companyId)));
    if (!row) notFound("Document");
    const [who] = row.employeeId ? await db.select({ first: employees.firstName, last: employees.lastName }).from(employees).where(eq(employees.id, row.employeeId)) : [];
    // Its stored file stays until the item is deleted from the recycle bin for good, so it can be put back.
    await binOne({ companyId: req.user.companyId, byId: req.user.sub }, "document", "documents", row.id, `Document: ${row.name}${who ? ` (${who.first} ${who.last})` : ""}`,
      `${row.category}${row.signedAt ? ` · signed by ${row.signedName ?? "the employee"}` : row.requiresSignature ? " · not signed yet" : ""}`);
    return { ok: true };
  });
};

export default routes;

/** Opens a document from a short-lived view link (no session needed). */
export const documentViewRoutes: FastifyPluginAsync = async (app) => {
  app.get<{ Querystring: { t?: string } }>("/", async (req, reply) => {
    let claims: { doc?: string; purpose?: string; companyId: string };
    try {
      claims = app.jwt.verify(req.query.t ?? "");
    } catch {
      throw new HttpError(404, "This link has expired. Open the document again from Crewdesk.");
    }
    if (claims.purpose !== "view" || !claims.doc) throw new HttpError(404, "Not found");
    const [doc] = await db
      .select()
      .from(documents)
      .where(and(eq(documents.id, claims.doc), eq(documents.companyId, claims.companyId)));
    if (!doc) notFound("Document");
    reply.header("Content-Type", contentType(doc.mimeType));
    reply.header("Content-Disposition", `inline; filename="${doc.name.replace(/["\\]/g, "")}"`);
    reply.header("Cache-Control", "private, no-store");
    return reply.send(await storage.get(doc.storageKey));
  });
};
