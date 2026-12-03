import { and, eq, isNotNull } from "drizzle-orm";
import { z } from "zod";
import { TEXT_MAX, customerName, formatPhone, isAutopayPreference, paymentMethodLabel, systemTemplate, textSegments } from "@crewdesk/shared";
import { db } from "../db";
import { customerContacts, customers, estimates, invoices } from "../db/schema";
import { billToEmailFor } from "./billTo";
import { emailTransport } from "./channels";
import { confirm, customerOf, id, manager, money, write, type WriteTool } from "./claudeChanges";
import type { Ctx } from "./mcp";
import { ToolError } from "./mcp";
import { payingFor } from "./paymentMethods";
import { stripeConfig } from "./stripe";
import { fillTemplateText, messageTemplates, renderTemplateEmail, templateVars } from "./templates";
import { textNumberFor, textingConfig } from "./texting";

/**
 * What Claude can send to customers, for people whose Claude access includes sending (Settings → Permissions), on
 * connections made with that allowed. The same two steps as every change: the preview says exactly what goes, to
 * whom (the address and number on file, never one Claude makes up), with the words as the customer will get them, and
 * anything else that happens (an invoice's number, autopay); nothing goes until the person says yes. The code also
 * covers the document as it was previewed, so if it's edited in between, it has to be shown again. One customer at a
 * time, through the same routes as Crewdesk's own Send buttons.
 */

const EXCERPT_CHARS = 1500;
/** Words for the preview: the start of a long email, so the preview stays readable. */
const excerpt = (text: string) => {
  const t = text.replace(/\n{3,}/g, "\n\n").trim();
  return t.length > EXCERPT_CHARS ? `${t.slice(0, EXCERPT_CHARS).trimEnd()}…` : t;
};
const indent = (text: string) => text.split("\n").map((l) => `    ${l}`).join("\n");
const quoted = (text: string) => `"${text}"`;

/** A document by its number or id, after checking the person can open it in Crewdesk. */
async function documentOf<T extends { id: string }>(ctx: Ctx, kind: "estimate" | "invoice", ref: string, find: (where: { id?: string; number?: number }) => Promise<T | undefined>) {
  const n = /^(?:#|est(?:imate)?-?\s*|inv(?:oice)?-?\s*)?(\d+)$/i.exec(ref.trim());
  const row = n ? await find({ number: Number(n[1]) }) : id.safeParse(ref).success ? await find({ id: ref }) : undefined;
  if (!row) throw new ToolError(`No ${kind} ${ref}. Give its number or id (list_${kind}s finds them).`);
  await ctx.get(`/${kind}s/${row.id}`); // Your access to it (Customers & billing), as Crewdesk checks it.
  return row;
}
const estimateOf = (ctx: Ctx, ref: string) => documentOf(ctx, "estimate", ref, async (w) => (await db.select().from(estimates).where(and(eq(estimates.companyId, ctx.who.employee.companyId), w.id ? eq(estimates.id, w.id) : eq(estimates.number, w.number!))))[0]);
const invoiceOf = (ctx: Ctx, ref: string) => documentOf(ctx, "invoice", ref, async (w) => (await db.select().from(invoices).where(and(eq(invoices.companyId, ctx.who.employee.companyId), w.id ? eq(invoices.id, w.id) : eq(invoices.number, w.number!))))[0]);
const customerRow = async (ctx: Ctx, customerId: string) => (await db.select().from(customers).where(and(eq(customers.id, customerId), eq(customers.companyId, ctx.who.employee.companyId))))[0];

/** The texting checks Crewdesk makes before a text goes, said before the person is asked. */
async function textable(ctx: Ctx, c: typeof customers.$inferSelect) {
  if (!(await textingConfig(ctx.who.employee.companyId))) throw new ToolError("Texting isn't connected (Settings → Integrations), so nothing can be texted.");
  if (c.textOptOutAt) throw new ToolError(`${customerName(c)} replied STOP, so they can't be texted until they reply START.`);
  const phone = textNumberFor(c);
  if (!phone) throw new ToolError(`${customerName(c)} has no mobile number on file. Add one in Crewdesk first.`);
  return phone;
}
const emailReady = () => { if (!emailTransport()) throw new ToolError("Email isn't set up on this server yet, so nothing can be emailed."); };
const segmentsNote = (body: string) => { const s = textSegments(body).segments; return s > 1 ? ` (${s} text messages long)` : ""; };

export const SEND_TOOLS: WriteTool[] = [
  write({
    name: "send_estimate", title: "Send an estimate",
    description: "Sends an estimate to its customer by email (with the PDF and the link to accept online), by text (the link and each service's price), or both, to the email and mobile number on file. Leave out via to use the customer's own delivery choices. Previews first: the preview shows the email and the text as the customer will get them; see confirm.",
    input: z.object({
      estimate: z.string().max(60).describe("Its number (1023) or id."),
      via: z.enum(["email", "text", "both"]).optional().describe("Blank: the customer's delivery choices."),
      message: z.string().max(2000).optional().describe("A line of your own added to the email (texts keep to the template)."),
      confirm,
    }),
    ...manager, sends: true,
    plan: async (ctx, a) => {
      const companyId = ctx.who.employee.companyId;
      const e = await estimateOf(ctx, a.estimate);
      if (e.status === "accepted" || e.status === "declined") throw new ToolError(`Estimate #${e.number} is already ${e.status}.`);
      const c = await customerRow(ctx, e.customerId);
      const own = (c.delivery ?? []).filter((x): x is "email" | "text" => x === "email" || x === "text");
      const via: ("email" | "text")[] = a.via === "both" ? ["email", "text"] : a.via ? [a.via] : own.length ? own : ["email"];
      const lines = [`Send estimate #${e.number}${e.title ? ` (${e.title})` : ""}, ${money(e.totalCents)}, to ${customerName(c)}${e.status !== "draft" ? `. It was sent before${e.sentAt ? ` on ${e.sentAt.toISOString().slice(0, 10)}` : ""}; this sends it again with the same link` : ""}:`];
      const chosen = await messageTemplates(companyId, "estimate");
      let phone: string | null = null;
      if (via.includes("email")) {
        if (!c.email) throw new ToolError(`${customerName(c)} has no email address on file. Send it by text, or add their email in Crewdesk first.`);
        emailReady();
        const tpl = chosen.email ?? { subject: systemTemplate("estimate_email")!.subject!, body: systemTemplate("estimate_email")!.body };
        const vars = await templateVars(companyId, { estimateId: e.id, message: a.message });
        vars.ESTIMATE_LINK ||= "[the estimate's link]";
        const m = await renderTemplateEmail(companyId, tpl, vars);
        lines.push(`• Email to ${c.email}${chosen.attachPdf || !chosen.email ? ", with the estimate's PDF attached" : ""}.`, `  Subject: ${quoted(m.subject)}`, "  The email says:", indent(excerpt(m.text)));
      }
      if (via.includes("text")) {
        phone = await textable(ctx, c);
        const tpl = chosen.text ?? { body: systemTemplate("estimate_text")!.body };
        const vars = await templateVars(companyId, { estimateId: e.id, forText: true });
        vars.ESTIMATE_LINK ||= "[the estimate's link]";
        const body = fillTemplateText(tpl.body, vars);
        lines.push(`• Text to ${formatPhone(phone)} from your business number${segmentsNote(body)}:`, indent(quoted(body)));
      }
      lines.push(`It's then marked as sent, and ${customerName(c)} can accept it online.`);
      return {
        preview: lines.join("\n"),
        stamp: [e.updatedAt.toISOString(), e.status, e.totalCents, c.email, phone, a.via ? "" : own.join("+")].join("|"),
        apply: async () => {
          const r = await ctx.send("POST", `/estimates/${e.id}/send`, { via, ...(a.message ? { message: a.message } : {}) });
          const went = [via.includes("email") && `by email to ${c.email}`, via.includes("text") && !r.textError && `by text to ${formatPhone(phone)}`].filter(Boolean).join(" and ");
          return { data: { estimate: e.number, status: r.status, textError: r.textError ?? null }, summary: `Sent estimate #${e.number} to ${customerName(c)}${went ? ` ${went}` : ""}${r.textError ? `; the text didn't go: ${r.textError}` : ""}` };
        },
      };
    },
  }),

  write({
    name: "send_invoice", title: "Send an invoice",
    description: "Sends an invoice to its customer: by email (the PDF and a pay link, to the email on file and contacts marked to get invoices), onto the print queue to be mailed, or both. A draft gets its number. As with Crewdesk's own Send button, credit or a prepayment on the account is used first, a text goes too when the customer gets invoices by text, and autopay then charges the card or bank account on file: the preview says so. Leave out via to use the customer's delivery choices. Previews first; see confirm.",
    input: z.object({
      invoice: z.string().max(60).describe("Its number (1050) or id."),
      via: z.enum(["email", "paper", "both"]).optional().describe("Blank: the customer's delivery choices. paper puts it on the print queue to be mailed."),
      message: z.string().max(2000).optional().describe("A line of your own added to the email."),
      confirm,
    }),
    ...manager, sends: true,
    plan: async (ctx, a) => {
      const companyId = ctx.who.employee.companyId;
      const inv = await invoiceOf(ctx, a.invoice);
      if (inv.status === "void") throw new ToolError(`Invoice #${inv.number} is void, so it can't be sent.`);
      const c = await customerRow(ctx, inv.customerId);
      if (c.poRequired && !inv.poNumber) throw new ToolError(`${customerName(c)} needs a PO number on every invoice. Add it in Crewdesk, then send.`);
      // A text goes too when they get invoices by text and can get one (as the auto-send does).
      const chosen = await messageTemplates(companyId, "invoice");
      const phone = (c.delivery ?? []).includes("text") && (await textingConfig(companyId)) && !c.textOptOutAt ? textNumberFor(c) : null;
      const own = (c.delivery ?? []).filter((x): x is "email" | "paper" => x === "email" || x === "paper");
      const via: ("email" | "paper" | "text")[] = a.via === "both" ? ["email", "paper"] : a.via ? [a.via] : own.length || phone ? own : ["email"];
      if (phone) via.push("text");
      const label = inv.number != null ? `invoice #${inv.number}` : "the draft invoice";
      const balance = Math.max(0, inv.totalCents - inv.paidCents - inv.creditedCents);
      const lines = [`Send ${label} (${money(inv.totalCents)}${balance !== inv.totalCents ? `, ${money(balance)} still owed` : ""}) to ${customerName(c)}${inv.sentOn ? `. It was sent before, on ${inv.sentOn}; this sends it again` : ""}:`];
      if (inv.number == null) lines.push("• It's a draft: it gets its invoice number now.");
      // Its property's bill to email, else the customer's, else their email (as Crewdesk's Send does).
      const to = await billToEmailFor(c, inv.propertyId);
      if (via.includes("email")) {
        if (!to) throw new ToolError(`${customerName(c)} has no email address on file. Send it by paper, or add their email in Crewdesk first.`);
        emailReady();
        const copies = (await db.select({ email: customerContacts.email }).from(customerContacts)
          .where(and(eq(customerContacts.customerId, c.id), eq(customerContacts.getsInvoices, true), isNotNull(customerContacts.email)))).map((x) => x.email!).filter((x) => x !== to);
        const tpl = chosen.email ?? { subject: systemTemplate("invoice_email")!.subject!, body: systemTemplate("invoice_email")!.body };
        const vars = await templateVars(companyId, { invoiceId: inv.id, message: a.message });
        if (inv.number == null) vars.INVOICE_NUMBER = "[its new number]";
        const m = await renderTemplateEmail(companyId, tpl, vars);
        lines.push(`• Email to ${to}${copies.length ? `, copied to ${copies.join(", ")}` : ""}${chosen.attachPdf || !chosen.email ? ", with the invoice's PDF attached" : ""}.`, `  Subject: ${quoted(m.subject)}`, "  The email says:", indent(excerpt(m.text)));
      }
      if (via.includes("paper")) lines.push("• It goes on the print queue to be mailed (Invoices → To mail).");
      if (phone) {
        const vars = await templateVars(companyId, { invoiceId: inv.id, forText: true });
        if (inv.number == null) vars.INVOICE_NUMBER = "[its new number]";
        const body = fillTemplateText((chosen.text ?? { body: systemTemplate("invoice_text")!.body }).body, vars);
        lines.push(`• ${via.length > 1 ? "And a" : "A"} text to ${formatPhone(phone)} (they get invoices by text)${segmentsNote(body)}:`, indent(quoted(body)));
      }
      lines.push("• If they have credit or a prepayment on their account, it's used on this invoice first.");
      const { preferred, method } = await payingFor(companyId, inv);
      const autopay = isAutopayPreference(preferred) && method && balance > 0 && (await stripeConfig(companyId));
      if (autopay) lines.push(`• Then autopay charges what's still owed (up to ${money(balance)}) to ${paymentMethodLabel(method)}, as it does when the invoice is sent from Crewdesk.`);
      return {
        preview: lines.join("\n"),
        stamp: [inv.updatedAt.toISOString(), inv.status, inv.totalCents, inv.paidCents, inv.creditedCents, to, phone, preferred, method?.id, a.via ? "" : own.join("+")].join("|"),
        apply: async () => {
          const r = await ctx.send("POST", `/invoices/${inv.id}/send`, { via, ...(a.message ? { message: a.message } : {}) });
          const went = [via.includes("text") && !r.textError && `texted to ${formatPhone(phone)}`, via.includes("email") && `emailed to ${to}`, via.includes("paper") && "on the print queue"].filter(Boolean).join(" and ") || "with no message";
          const paid = r.autopay ? (r.autopay.ok ? "; autopay charged the card or account on file" : `; autopay didn't go through: ${r.autopay.error}`) : "";
          return { data: { invoice: r.number, status: r.status, autopay: r.autopay ?? null, textError: r.textError ?? null }, summary: `Sent invoice #${r.number} to ${customerName(c)}, ${went}${r.textError ? `; the text didn't go: ${r.textError}` : ""}${paid}` };
        },
      };
    },
  }),

  write({
    name: "text_customer", title: "Text a customer",
    description: "Texts a customer at the mobile number on file, from the business's texting number, as the person (it shows in the customer's texts in Crewdesk). Write the words yourself. Previews first; see confirm.",
    input: z.object({ customer_id: id, message: z.string().trim().min(1).max(TEXT_MAX), confirm }),
    ...manager, sends: true,
    plan: async (ctx, a) => {
      const view = await customerOf(ctx, a.customer_id);
      const c = await customerRow(ctx, a.customer_id);
      const phone = await textable(ctx, c);
      return {
        preview: `Text ${view.name} at ${formatPhone(phone)} from your business number${segmentsNote(a.message)}:\n${indent(quoted(a.message))}`,
        stamp: [phone, c.textOptOutAt?.toISOString() ?? ""].join("|"),
        apply: async () => {
          await ctx.send("POST", `/texting/customers/${a.customer_id}`, { body: a.message });
          return { data: { to: formatPhone(phone) }, summary: `Texted ${view.name} at ${formatPhone(phone)}` };
        },
      };
    },
  }),

  write({
    name: "email_customer", title: "Email a customer",
    description: "Emails one customer at the email address on file, from the business, inside the business's letterhead with its footer and an unsubscribe link (customers who unsubscribed don't get it). Write the subject and the words yourself, as plain text. It's listed with the business's other emails to customers. Previews first; see confirm.",
    input: z.object({ customer_id: id, subject: z.string().trim().min(1).max(200), message: z.string().trim().min(1).max(20000), confirm }),
    ...manager, sends: true,
    plan: async (ctx, a) => {
      const view = await customerOf(ctx, a.customer_id);
      const p = await ctx.send("POST", "/customer-messages/preview", { ids: [a.customer_id], subject: a.subject, body: a.message });
      if (!p.emailReady) throw new ToolError("Email isn't set up on this server yet, so nothing can be emailed.");
      if (!p.sending || !p.sample) throw new ToolError(`${view.name} won't get it: ${p.skipped?.[0]?.label ?? "they can't be emailed"}.`);
      return {
        preview: [`Email ${view.name} at ${p.sample.email}.`, `  Subject: ${quoted(p.sample.subject)}`, "  The email says:", indent(excerpt(p.sample.text))].join("\n"),
        stamp: String(p.sample.email),
        apply: async () => {
          const r = await ctx.send("POST", "/customer-messages", { ids: [a.customer_id], subject: a.subject, body: a.message, audience: `${view.name}, via Claude` });
          return { data: { message: r.id, counts: r.counts ?? null }, summary: `Emailed ${view.name} at ${p.sample.email}` };
        },
      };
    },
  }),
];
