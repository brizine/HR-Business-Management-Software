/**
 * Messages into the recycle bin: a text conversation, emails deleted from the Trash, and notes, with the words the
 * Recycle Bin page shows for each. The bin's own workings are in recycleBin.ts.
 */
import { and, asc, eq, inArray, isNotNull } from "drizzle-orm";
import { customerName, formatPhone } from "@crewdesk/shared";
import { db } from "../db";
import { companies, customerEmails, customers, customerTexts, employeeNotes, employees, properties, propertyPackages, techNotes, textThreads, todos, visits } from "../db/schema";
import { HttpError } from "./errors";
import { BinEntry, binWhen } from "./recycleBin";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
export interface BinBy { companyId: string; byId: string }

/** A message's first words, on one line. */
const snip = (s: string | null | undefined, max = 80) => {
  const t = (s ?? "").replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};
const quoted = (s: string | null | undefined, max?: number) => (snip(s, max) ? `“${snip(s, max)}”` : "");
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const zoneOf = async (tx: Tx, companyId: string) => (await tx.select({ tz: companies.timezone }).from(companies).where(eq(companies.id, companyId)))[0]?.tz ?? "America/Chicago";
const span = (first: Date, last: Date, tz: string) => (binWhen(first, tz) === binWhen(last, tz) ? binWhen(first, tz) : `${binWhen(first, tz)} to ${binWhen(last, tz)}`);

/* ───────────── Texts ───────────── */

/**
 * A text conversation's Delete. Its texts (with their pictures and the office's notes in it) go to the bin as one
 * item. The conversation's own row stays, emptied and off the list: that is where a number's STOP is kept, and who
 * the number belongs to, and neither may be lost with the texts. Texts that hadn't gone yet are dropped for good, as
 * when one is taken back: a copy put back after its time would be sent.
 */
export async function binConversation(by: BinBy, threadId: string) {
  return db.transaction(async (tx) => {
    const [t] = await tx.select().from(textThreads).where(and(eq(textThreads.id, threadId), eq(textThreads.companyId, by.companyId))).for("update");
    if (!t) throw new HttpError(404, "Conversation not found");
    const dropped = await tx.delete(customerTexts).where(and(eq(customerTexts.threadId, t.id), inArray(customerTexts.status, ["scheduled", "queued"]))).returning({ id: customerTexts.id });
    const texts = await tx.select({ id: customerTexts.id, at: customerTexts.createdAt, direction: customerTexts.direction }).from(customerTexts)
      .where(eq(customerTexts.threadId, t.id)).orderBy(asc(customerTexts.createdAt));
    if (texts.length) {
      const [c] = t.customerId ? await tx.select().from(customers).where(eq(customers.id, t.customerId)) : [];
      const [e] = !c && t.employeeId ? await tx.select({ first: employees.firstName, last: employees.lastName }).from(employees).where(eq(employees.id, t.employeeId)) : [];
      const who = c ? customerName(c) : e ? `${e.first} ${e.last}` : null;
      const notes = texts.filter((x) => x.direction === "note").length;
      const entry = new BinEntry(tx, {
        companyId: by.companyId, byId: by.byId, kind: "text_thread",
        label: `Texts with ${who ? `${who} (${formatPhone(t.phone)})` : formatPhone(t.phone)}`,
        detail: `${count(texts.length - notes, "text")}${notes ? ` and ${count(notes, "note")}` : ""} · ${span(texts[0].at, texts[texts.length - 1].at, await zoneOf(tx, by.companyId))}`,
      });
      await entry.take("customer_texts", texts.map((x) => x.id));
      // Put back, the conversation shows its last text again, unless a newer one has come in by then.
      entry.changed("text_threads", t.id, { last_at: t.lastAt.toISOString(), last_body: t.lastBody, last_direction: t.lastDirection, last_status: t.lastStatus, unread: t.unread, status: t.status }, { last_body: "" });
      await entry.save();
    }
    await tx.update(textThreads).set({ lastBody: "", unread: 0 }).where(eq(textThreads.id, t.id));
    return { ok: true, texts: texts.length, dropped: dropped.length };
  });
}

/* ───────────── Emails ───────────── */

/**
 * Emails deleted from the Trash, to the bin as one item: off the customer's timeline as well. Only ones in the Trash.
 * Their attachments stay in storage until the item is deleted for good, so it can be put back whole; an answer to one
 * of them stays, no longer linked to it. Returns how many went.
 */
export async function binEmails(by: BinBy, ids: string[]) {
  if (!ids.length) return 0;
  return db.transaction(async (tx) => {
    const rows = await tx.select({
      id: customerEmails.id, direction: customerEmails.direction, subject: customerEmails.subject, at: customerEmails.createdAt,
      fromName: customerEmails.fromName, fromEmail: customerEmails.fromEmail, toName: customerEmails.toName, toAddress: customerEmails.toAddress, customerId: customerEmails.customerId,
    }).from(customerEmails)
      .where(and(eq(customerEmails.companyId, by.companyId), inArray(customerEmails.id, ids), isNotNull(customerEmails.trashedAt))).orderBy(asc(customerEmails.createdAt)).for("update");
    if (!rows.length) return 0;
    const first = rows[0];
    const last = rows[rows.length - 1];
    const [c] = first.customerId ? await tx.select().from(customers).where(eq(customers.id, first.customerId)) : [];
    const other = (r: typeof first) => (r.direction === "out" ? r.toName || r.toAddress : r.fromName || r.fromEmail) || "an unknown sender";
    const who = c ? customerName(c) : other(first);
    const subject = quoted(last.subject, 70) || "(no subject)";
    const entry = new BinEntry(tx, {
      companyId: by.companyId, byId: by.byId, kind: "email",
      label: rows.length === 1 ? `Email ${first.direction === "out" ? "to" : "from"} ${who}: ${subject}` : `${count(rows.length, "email")} with ${who}: ${subject}`,
      detail: span(first.at, last.at, await zoneOf(tx, by.companyId)),
    });
    const n = await entry.take("customer_emails", rows.map((r) => r.id));
    await entry.save();
    return n;
  });
}

/* ───────────── Notes ───────────── */

type NoteTable = "customer_notes" | "tech_notes" | "employee_notes" | "todo_notes";

/** One note into the bin. `on` says what it was written on; `body` is left out where its words aren't the owner's to read. */
async function binNote(tx: Tx, by: BinBy, table: NoteTable, n: { id: string; what: string; on: string; body?: string | null; authorId?: string | null; at: Date }) {
  const [author] = n.authorId ? await tx.select({ first: employees.firstName, last: employees.lastName }).from(employees).where(eq(employees.id, n.authorId)) : [];
  const entry = new BinEntry(tx, {
    companyId: by.companyId, byId: by.byId, kind: "note",
    label: `${n.what} on ${n.on}${quoted(n.body) ? `: ${quoted(n.body)}` : ""}`,
    detail: `Written ${author ? `by ${author.first} ${author.last} ` : ""}on ${binWhen(n.at, await zoneOf(tx, by.companyId))}`,
  });
  await entry.take(table, [n.id]);
  await entry.save();
}

/** A note or call note on a customer's page. */
export const binCustomerNote = (by: BinBy, n: { id: string; kind: string; body: string; byId: string | null; createdAt: Date }, customer: Parameters<typeof customerName>[0]) =>
  db.transaction((tx) => binNote(tx, by, "customer_notes", { id: n.id, what: n.kind === "call" ? "Call note" : "Note", on: customerName(customer), body: n.body, authorId: n.byId, at: n.createdAt }));

/** A note on a to-do. */
export const binTodoNote = (by: BinBy, n: { id: string; body: string; authorId: string | null; createdAt: Date; todoId: string }) =>
  db.transaction(async (tx) => {
    const [t] = await tx.select({ title: todos.title }).from(todos).where(eq(todos.id, n.todoId));
    await binNote(tx, by, "todo_notes", { id: n.id, what: "Note", on: `the to-do ${quoted(t?.title, 60)}`, body: n.body, authorId: n.authorId, at: n.createdAt });
  });

/**
 * A note on an employee's record. Its words stay out of the Recycle Bin's list: nobody reads the notes kept about
 * themselves, the owner included.
 */
export const binEmployeeNote = (by: BinBy, noteId: string, employeeId: string) =>
  db.transaction(async (tx) => {
    const [n] = await tx.select().from(employeeNotes).where(and(eq(employeeNotes.id, noteId), eq(employeeNotes.employeeId, employeeId), eq(employeeNotes.companyId, by.companyId))).for("update");
    if (!n) return false;
    const [e] = await tx.select({ first: employees.firstName, last: employees.lastName }).from(employees).where(eq(employees.id, n.employeeId));
    await binNote(tx, by, "employee_notes", { id: n.id, what: "Employee note", on: e ? `${e.first} ${e.last}` : "an employee", authorId: n.authorId, at: n.createdAt });
    return true;
  });

/** A note for the tech: on a work order, or on a property's package (all of it, some services, some rounds). */
export const binTechNote = (by: BinBy, noteId: string) =>
  db.transaction(async (tx) => {
    const [n] = await tx.select().from(techNotes).where(and(eq(techNotes.id, noteId), eq(techNotes.companyId, by.companyId))).for("update");
    if (!n) return false;
    const [v] = n.visitId ? await tx.select({ number: visits.number }).from(visits).where(eq(visits.id, n.visitId)) : [];
    const [p] = n.propertyPackageId ? await tx.select({ name: propertyPackages.packageName }).from(propertyPackages).where(eq(propertyPackages.id, n.propertyPackageId)) : [];
    const [at] = n.propertyId ? await tx.select({ street: properties.street }).from(properties).where(eq(properties.id, n.propertyId)) : [];
    const on = v ? `work order #${v.number}` : p ? `the package ${p.name}` : "a property";
    await binNote(tx, by, "tech_notes", { id: n.id, what: "Note for the tech", on: `${on}${at ? ` (${at.street})` : ""}`, body: n.body, authorId: n.createdById, at: n.createdAt });
    return true;
  });
