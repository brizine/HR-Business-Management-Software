import type { FastifyPluginAsync, FastifyRequest } from "fastify";
import { z } from "zod";
import { authenticate, requireRole, roleIn, requireDeleting, mayDelete } from "../lib/auth";
import { hasRole } from "@crewdesk/shared";
import { assignConversation, assignEmail, deleteConversation, deleteEmail, emailFile, inboxCounts, inboxList, inboxThread, knownHook, markUnread, newEmailFor, officeLeftOut, readEmail, receiveEmail, replySettings, saveReplySettings, sendNewEmail, sendReply, setEmailStatus, trashConversation, trashEmail, untrashConversation, untrashEmail, type InboxFilter, type Incoming } from "../lib/emailReplies";
import { parse } from "../lib/errors";

const AREA = "customers" as const;
/** Kinds of file a browser can show without running anything; the rest are saved to disk. */
const SHOWN = /^(image\/(png|jpe?g|gif|webp)|application\/pdf)$/;

/**
 * The mail service calling with an email a customer sent (no sign-in: the address itself is the secret, made for
 * the company and shown only on its settings screen).
 */
export const emailInRoutes: FastifyPluginAsync = async (app) => {
  app.post<{ Params: { token: string } }>("/postmark/:token", {
    // An email with its files can be large, so the address is checked before any of it is read.
    bodyLimit: 50 * 1024 * 1024, config: { rateLimit: { max: 300, timeWindow: "1 minute" } },
    // 403 is the answer that tells the mail service not to try this one again.
    onRequest: async (req, reply) => { if (!(await knownHook((req.params as { token: string }).token))) return reply.status(403).send({ error: "Not found" }); },
  }, async (req, reply) => {
    const r = await receiveEmail(req.params.token, (req.body && typeof req.body === "object" ? req.body : {}) as Incoming);
    if (r === "unknown") return reply.status(403).send({ error: "Not found" });
    return { ok: true };
  });
};

/** Emails customers sent back: the settings, the inbox (conversations and the emails in one), and one email in full. */
const routes: FastifyPluginAsync = async (app) => {
  app.addHook("preHandler", authenticate);
  app.addHook("preHandler", requireRole("manager", AREA));
  const admin = { preHandler: requireRole("admin", AREA) };

  // The receiving address works like a password, so only the admins who set this up are shown it. The same goes for
  // the address the office mailbox forwards to, its provider's confirmation message (whose link switches forwarding
  // on), and the address a copy of the office's own answers goes to.
  const shown = (req: FastifyRequest, s: Awaited<ReturnType<typeof replySettings>>) => (hasRole(roleIn(req, AREA), "admin") ? s : { ...s, hookAddress: null, officeAddress: null, officeNote: null, officeNotes: [], sentAddress: null, sentShown: null });
  app.get("/settings", async (req) => shown(req, await replySettings(req.user.companyId)));
  app.put("/settings", admin, async (req) => {
    const body = parse(z.object({
      on: z.boolean().optional(), domain: z.string().trim().max(253).nullable().optional(), forward: z.boolean().optional(),
      office: z.boolean().optional(), officeUnknown: z.enum(["leave", "hold"]).optional(), clearOfficeNote: z.boolean().optional(), watchOffice: z.boolean().optional(),
      sent: z.boolean().optional(), newSentAddress: z.boolean().optional(), clearSentShown: z.boolean().optional(),
    }), req.body);
    return shown(req, await saveReplySettings(req.user.companyId, body));
  });
  /** Mail the office mailbox forwarded that wasn't taken in: who it was from and its subject. */
  app.get("/office/left-out", admin, async (req) => officeLeftOut(req.user.companyId));

  /** The inbox: conversations (a customer's emails, or one sender's while no customer is picked), a page at a time. */
  // "discarded" was the Set aside list's name: those emails are in the Trash now.
  const filterOf = (f?: string): InboxFilter => (f === "discarded" ? "trash" : f === "unread" || f === "unmatched" || f === "auto" || f === "trash" || f === "sent" ? f : "all");
  /** Deleting for good (from the timeline too) is for the admins. */
  /** Deleting an email is the owner's alone (their own role, whatever the Permissions page says), with deleting switched on: it goes to the recycle bin. */
  const canDelete = (req: FastifyRequest) => mayDelete(req);
  app.get<{ Querystring: { filter?: string; q?: string; page?: string } }>("/inbox", async (req) =>
    inboxList(req.user.companyId, { filter: filterOf(req.query.filter), q: req.query.q, page: Number(req.query.page) || 1 }));
  app.get<{ Querystring: { key?: string; filter?: string; before?: string; peek?: string } }>("/inbox/thread", async (req) => {
    const before = req.query.before && !Number.isNaN(Date.parse(req.query.before)) ? new Date(req.query.before) : null;
    return { ...(await inboxThread(req.user.companyId, req.query.key ?? "", { filter: filterOf(req.query.filter), before, peek: req.query.peek === "1" })), canDelete: await canDelete(req) };
  });
  app.post("/inbox/assign", async (req) => {
    const { key, customerId } = parse(z.object({ key: z.string().min(3).max(330), customerId: z.string().guid() }), req.body);
    return assignConversation(req.user.companyId, key, customerId);
  });
  /**
   * The Trash for a whole conversation: what the list it's in shows goes in (it stays on the customer's timeline),
   * comes back out, or (admins, from the Trash) is deleted for good.
   */
  const conversation = z.object({ key: z.string().min(3).max(330), filter: z.string().max(20).optional(), ids: z.array(z.string().guid()).max(2000).optional() });
  app.post("/inbox/trash", async (req) => {
    const { key, filter } = parse(conversation, req.body);
    return trashConversation(req.user.companyId, key, filterOf(filter), req.user.sub);
  });
  app.post("/inbox/untrash", async (req) => { const { key, ids } = parse(conversation, req.body); return untrashConversation(req.user.companyId, key, ids); });
  app.post("/inbox/delete", { preHandler: requireDeleting }, async (req) => deleteConversation(req.user.companyId, parse(conversation, req.body).key, req.user.sub));
  /** For the envelope in the top bar: conversations with something unread, and emails waiting for a customer. */
  app.get("/count", async (req) => inboxCounts(req.user.companyId));

  /** Files sent along with an email written here: base64, 15 MB together at most. */
  const sentFiles = z.array(z.object({ name: z.string().trim().min(1).max(200), contentType: z.string().trim().max(120).optional(), content: z.string() })).max(10).optional();
  const filesOf = (files: z.infer<typeof sentFiles>) => files?.map((f) => ({
    name: f.name.replace(/[\\/\u0000-\u001f"]/g, "_"),
    contentType: /^[\w.+-]+\/[\w.+-]+$/.test(f.contentType ?? "") ? f.contentType!.toLowerCase() : "application/octet-stream",
    data: Buffer.from(f.content, "base64"),
  }));
  const sending = { bodyLimit: 22 * 1024 * 1024, config: { rateLimit: { max: 30, timeWindow: "1 minute" } } };

  /** A new email to a customer: what it starts from (who it can go to, the signature), and sending it. */
  app.get<{ Querystring: { customerId?: string } }>("/new", async (req) => {
    const { customerId } = parse(z.object({ customerId: z.string().guid() }), req.query);
    return newEmailFor(req.user.companyId, customerId, req.user.sub);
  });
  app.post("/new", sending, async (req) => {
    const body = parse(z.object({ customerId: z.string().guid(), to: z.string().trim().min(3).max(320), subject: z.string().max(1000), body: z.string().max(40_000), files: sentFiles }), req.body);
    return sendNewEmail(req.user.companyId, req.user.sub, { customerId: body.customerId, to: body.to, subject: body.subject, body: body.body, files: filesOf(body.files) });
  });

  app.get<{ Params: { id: string } }>("/:id", async (req) => ({ ...(await readEmail(req.user.companyId, req.params.id, req.user.sub)), canDelete: await canDelete(req) }));
  /** The office's answer, sent from Crewdesk to whoever wrote. */
  app.post<{ Params: { id: string } }>("/:id/reply", sending, async (req) => {
    const body = parse(z.object({ body: z.string().max(40_000), files: sentFiles }), req.body);
    return sendReply(req.user.companyId, req.params.id, req.user.sub, { body: body.body, files: filesOf(body.files) });
  });
  app.get<{ Params: { id: string; fileId: string }; Querystring: { download?: string } }>("/:id/files/:fileId", async (req, reply) => {
    const f = await emailFile(req.user.companyId, req.params.id, req.params.fileId);
    const show = !req.query.download && SHOWN.test(f.contentType);
    reply.header("Content-Type", show ? f.contentType : "application/octet-stream");
    reply.header("Content-Disposition", `${show ? "inline" : "attachment"}; filename="${f.name.replace(/[^\x20-\x7e]|["\\]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(f.name)}`);
    reply.header("Cache-Control", "private, max-age=3600");
    reply.header("X-Content-Type-Options", "nosniff");
    // A picture is shown on a page that can do nothing else (a PDF opens in the browser's own viewer, which needs none of this).
    if (!show || f.contentType.startsWith("image/")) reply.header("Content-Security-Policy", "sandbox; default-src 'none'; img-src 'self'; style-src 'unsafe-inline'");
    return reply.send(f.data);
  });
  app.post<{ Params: { id: string } }>("/:id/assign", async (req) => {
    const { customerId } = parse(z.object({ customerId: z.string().guid() }), req.body);
    return assignEmail(req.user.companyId, req.params.id, customerId);
  });
  app.post<{ Params: { id: string } }>("/:id/unread", async (req) => markUnread(req.user.companyId, req.params.id));
  /** An automatic reply or spam that a person did write: onto the timeline after all. */
  app.post<{ Params: { id: string } }>("/:id/restore", async (req) => setEmailStatus(req.user.companyId, req.params.id, "received"));
  /** One email into the Trash (off the Emails page, still on the timeline), back out, or (the owner, from the Trash) deleted: to the recycle bin. */
  app.post<{ Params: { id: string } }>("/:id/trash", async (req) => trashEmail(req.user.companyId, req.params.id, req.user.sub));
  app.post<{ Params: { id: string } }>("/:id/untrash", async (req) => untrashEmail(req.user.companyId, req.params.id));
  app.delete<{ Params: { id: string } }>("/:id", { preHandler: requireDeleting }, async (req) => deleteEmail(req.user.companyId, req.params.id, req.user.sub));
};

export default routes;
