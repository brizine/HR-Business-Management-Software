/**
 * Deleting everyday records into the recycle bin, with the words the Recycle Bin page shows for each. The bin's own
 * workings are in recycleBin.ts; this file only knows what a work order, a to-do or a package is called.
 */
import { eq, inArray } from "drizzle-orm";
import { customerName } from "@crewdesk/shared";
import { db } from "../db";
import { customers, todos, visits } from "../db/schema";
import { BinEntry, binDay, binDelete } from "./recycleBin";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
export interface BinBy { companyId: string; byId: string }
/** What the delete changed on a row that stays (a series told to make no more), set back when the item is put back. */
export interface BinRevert { table: string; id: string; was: Record<string, unknown> }
const STATUS: Record<string, string> = { open: "not started", on_site: "started", completed: "finished", skipped: "skipped", cancelled: "cancelled", held: "on hold" };
const later = (n: number) => (n === 1 ? "1 later one" : `${n} later ones`);

/**
 * Work orders into the bin. Each is its own item, so one can be put back without the rest; `asOne` keeps "this and
 * the later ones in its series" together. The caller takes them off their routes first: a work order comes back on
 * its day, not on a truck's route.
 */
export async function binVisits(tx: Tx, by: BinBy, ids: string[], o: { asOne?: boolean; revert?: BinRevert } = {}): Promise<number> {
  if (!ids.length) return 0;
  const rows = await tx.select({ id: visits.id, number: visits.number, title: visits.title, date: visits.date, status: visits.status, first: customers.firstName, last: customers.lastName, company: customers.companyName, kind: customers.kind })
    .from(visits).innerJoin(customers, eq(customers.id, visits.customerId)).where(inArray(visits.id, ids)).orderBy(visits.date, visits.number);
  const who = (r: (typeof rows)[number]) => customerName({ kind: r.kind, firstName: r.first, lastName: r.last, companyName: r.company });
  const about = (r: (typeof rows)[number]) => `${r.title} · ${r.date ? binDay(r.date) : "no day set"} · ${STATUS[r.status] ?? r.status}`;
  const groups = o.asOne ? [rows] : rows.map((r) => [r]);
  for (const group of groups) {
    const [first] = group;
    if (!first) continue;
    const entry = new BinEntry(tx, {
      companyId: by.companyId, byId: by.byId, kind: "work_order",
      label: `Work order #${first.number}${group.length > 1 ? ` and ${later(group.length - 1)} in its series` : ""}: ${who(first)}`,
      detail: about(first),
    });
    await entry.take("visits", group.map((r) => r.id));
    if (o.revert && o.asOne) entry.changed(o.revert.table, o.revert.id, o.revert.was);
    await entry.save();
  }
  return rows.length;
}

/** To-dos into the bin, each its own item, or (`asOne`) one with the later ones in its series. */
export async function binTodos(tx: Tx, by: BinBy, ids: string[], o: { asOne?: boolean; revert?: BinRevert } = {}): Promise<number> {
  if (!ids.length) return 0;
  const rows = await tx.select({ id: todos.id, title: todos.title, date: todos.date, doneAt: todos.doneAt }).from(todos).where(inArray(todos.id, ids)).orderBy(todos.date);
  const groups = o.asOne ? [rows] : rows.map((r) => [r]);
  for (const group of groups) {
    const [first] = group;
    if (!first) continue;
    const entry = new BinEntry(tx, {
      companyId: by.companyId, byId: by.byId, kind: "todo",
      label: `To-do: ${first.title}${group.length > 1 ? ` and ${later(group.length - 1)} in its series` : ""}`,
      detail: `${binDay(first.date)}${first.doneAt ? " · done" : ""}`,
    });
    await entry.take("todos", group.map((r) => r.id));
    if (o.revert && o.asOne) entry.changed(o.revert.table, o.revert.id, o.revert.was);
    await entry.save();
  }
  return rows.length;
}

/**
 * One everyday record into the bin, in its own transaction: a shift, a file, a contact, a fill-up. `label` and
 * `detail` are the words the Recycle Bin page shows. Returns whether it was there to delete.
 */
export const binOne = (by: BinBy, kind: string, table: string, id: string, label: string, detail?: string | null) =>
  db.transaction(async (tx) => (await binDelete(tx, { companyId: by.companyId, byId: by.byId, kind, label, detail }, table, [id])) > 0);

/**
 * The same for a set-up item that needs more than its own row said about it: `more` runs with the entry before the
 * item is taken (to take what the database wouldn't, or to note what the delete changes elsewhere).
 */
export const binWith = (by: BinBy, kind: string, label: string, detail: string | null | undefined, more: (entry: BinEntry, tx: Tx) => Promise<void>) =>
  db.transaction(async (tx) => {
    const entry = new BinEntry(tx, { companyId: by.companyId, byId: by.byId, kind, label, detail });
    await more(entry, tx);
    return entry.save();
  });

/** Who is deleting, from the request: the company and the person. */
export const binBy = (req: { user: { companyId: string; sub: string } }): BinBy => ({ companyId: req.user.companyId, byId: req.user.sub });

/** "Photo" for a picture, "File" for anything else. */
export const fileWord = (contentType: string | null | undefined) => (contentType?.startsWith("image/") ? "Photo" : "File");
