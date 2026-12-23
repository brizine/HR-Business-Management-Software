import type { FastifyError, FastifyInstance } from "fastify";
import { ZodError, type ZodType, type z } from "zod";

export class HttpError extends Error {
  /** `code` lets clients react to specific errors (e.g. "location_required" → offer to open settings). */
  constructor(
    public statusCode: number,
    message: string,
    public code?: string,
    /** Extra for the client to act on (sent alongside the message), e.g. the existing record a duplicate was refused for. */
    public extra?: Record<string, unknown>,
  ) {
    super(message);
  }
}

export function notFound(what = "Record"): never {
  throw new HttpError(404, `${what} not found`);
}

export function parse<S extends ZodType>(schema: S, data: unknown): z.infer<S> {
  return schema.parse(data);
}

export function registerErrorHandler(app: FastifyInstance) {
  app.setErrorHandler((err: FastifyError | HttpError | ZodError, req, reply) => {
    // A route that was about to send a file set that file's headers before it failed. What goes back now is this
    // message, to be read and not saved as "invoice.pdf".
    if (reply.hasHeader("Content-Disposition")) {
      reply.removeHeader("Content-Disposition");
      reply.type("application/json; charset=utf-8");
    }
    if (err instanceof ZodError) {
      return reply.status(400).send({ error: "Validation failed", issues: err.issues });
    }
    // Postgres unique violation (Drizzle wraps the driver's error, so look at its cause too).
    const pgCode = (err as { code?: string }).code ?? (err as { cause?: { code?: string } }).cause?.code;
    if (pgCode === "23505") {
      return reply.status(409).send({ error: "A record with that value already exists" });
    }
    const status = err.statusCode ?? 500;
    if (status >= 500) req.log.error(err);
    const code = err instanceof HttpError ? err.code : undefined;
    // A stored file opened in its own browser tab (a link clicked, not the app asking) that isn't there any more:
    // the reason as a page to read, not a line of code. The words are Crewdesk's own (lib/storage), never the caller's.
    if (code === "file_missing" && /\btext\/html\b/.test(String(req.headers.accept ?? ""))) {
      const words = err.message.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
      return reply.status(status).type("text/html; charset=utf-8").send(
        `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>File missing</title>` +
        `<body style="font: 16px/1.5 system-ui, sans-serif; margin: 12vh auto; max-width: 34rem; padding: 0 1.25rem; color: #1f2937"><h1 style="font-size: 1.25rem">This file can&#39;t be opened</h1><p>${words}</p></body></html>`,
      );
    }
    // Unexpected errors stay vague; an HttpError's message was written to be shown, whatever its status.
    return reply.status(status).send({ error: status >= 500 && !(err instanceof HttpError) ? "Internal server error" : err.message, ...(code ? { code } : {}), ...(err instanceof HttpError && err.extra ? err.extra : {}) });
  });
}
