/**
 * The owner deleting a people or fleet record entered by mistake: an employee, a vehicle or piece of equipment, a
 * repair order, an inspection, an applicant. What goes with it is read from the database (the same way the recycle
 * bin copies it), so the box the owner sees before deleting lists exactly what the bin will hold.
 */
import { and, eq, sql } from "drizzle-orm";
import { db } from "../db";
import { accountingPostings } from "../db/schema";
import { HttpError, notFound } from "./errors";
import { BinEntry } from "./recycleBin";
import type { DeletionPreview } from "./deletion";

type Row = Record<string, unknown>;
interface Kind {
  table: string;
  /** What it is called in the bin and in the box. */
  label: (r: Row) => string;
  /** A reason it can't be deleted at all (said as it is). */
  refuse?: (r: Row, by: { id: string }) => string | null;
  /** History that stops it: [table, column, one, many]. While there is any, make it inactive instead. */
  history?: [string, string, string, string][];
  /** What to do instead when history stops it. */
  instead: string;
}
const text = (v: unknown) => (v == null ? "" : String(v));

export const OWNER_DELETES: Record<string, Kind> = {
  employee: {
    table: "employees",
    label: (r) => `Employee: ${text(r.first_name)} ${text(r.last_name)}`.trim(),
    refuse: (r, by) => (r.role === "owner" ? "The owner can't be deleted" : r.id === by.id ? "You can't delete yourself" : null),
    history: [["time_entries", "employee_id", "clock punch", "clock punches"], ["extra_pay", "employee_id", "extra pay entry", "extra pay entries"], ["pto_requests", "employee_id", "time off request", "time off requests"]],
    instead: "Delete those first if they were mistakes too, or make the employee inactive, which keeps the history.",
  },
  asset: {
    table: "assets",
    label: (r) => `Fleet: ${text(r.name)}${r.type ? ` (${text(r.type)})` : ""}`,
    instead: "Retire it instead, which keeps the history.",
  },
  repair_order: {
    table: "work_orders",
    label: (r) => `Repair order #${text(r.number)}: ${text(r.title)}`,
    instead: "Cancel it instead.",
  },
  inspection: {
    table: "inspections",
    // `of` is the vehicle or equipment's name, looked up when the record is loaded.
    label: (r) => `Inspection of ${r.of ? `${text(r.of)}, ` : ""}${new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" }).format(new Date(text(r.created_at)))} (${r.passed ? "passed" : "failed"})`,
    instead: "",
  },
  applicant: {
    table: "applicants",
    label: (r) => `Applicant: ${text(r.first_name)} ${text(r.last_name)}`.trim(),
    instead: "",
  },
};

/** What the tables that go with a record are called, one and many. Anything not here is said by its table's name. */
const NAMES: Record<string, [string, string]> = {
  inspections: ["inspection", "inspections"], work_orders: ["repair order", "repair orders"], fuel_entries: ["fuel entry", "fuel entries"],
  meter_readings: ["meter reading", "meter readings"], maintenance_schedules: ["service schedule", "service schedules"], documents: ["document", "documents"],
  asset_passcodes: ["tablet passcode", "tablet passcodes"], sensitive_access_log: ["access log line", "access log lines"], employee_notes: ["employee note", "employee notes"],
  crew_members: ["place on a truck", "places on trucks"], shifts: ["shift", "shifts"], visit_assignees: ["work order assignment", "work order assignments"],
  todo_assignees: ["to-do assignment", "to-do assignments"], notifications: ["notification", "notifications"], sessions: ["sign-in", "sign-ins"],
};
const named = (table: string, n: number) => { const [one, many] = NAMES[table] ?? [table.replace(/_/g, " "), table.replace(/_/g, " ")]; return n === 1 ? one : many; };

class Preview extends Error {}

async function load(companyId: string, kind: string, id: string) {
  const k = OWNER_DELETES[kind];
  if (!k) throw new HttpError(400, "That kind of record can't be deleted this way");
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound("That record");
  const [row] = (await db.execute(sql`select to_jsonb(t) as row from ${sql.identifier(k.table)} t where t.id = ${id} and t.company_id = ${companyId}`)).rows as { row: Row }[];
  if (!row) notFound("That record");
  // What an inspection was of, for its name in the box and the bin.
  if (kind === "inspection" && row.row.asset_id) {
    const [a] = (await db.execute(sql`select name from assets where id = ${text(row.row.asset_id)}`)).rows as { name: string }[];
    row.row.of = a?.name ?? null;
  }
  return { k, row: row.row };
}

async function blockers(companyId: string, kind: string, k: Kind, row: Row) {
  const out: { what: string; count: number }[] = [];
  for (const [table, column, one, many] of k.history ?? []) {
    const [{ n }] = (await db.execute(sql`select count(*)::int as n from ${sql.identifier(table)} where ${sql.identifier(column)} = ${text(row.id)}`)).rows as { n: number }[];
    if (n) out.push({ what: n === 1 ? one : many, count: n });
  }
  // A repair order whose cost went to the books has to come out of the books first.
  if (kind === "repair_order") {
    const posted = await db.select({ id: accountingPostings.id }).from(accountingPostings)
      .where(and(eq(accountingPostings.companyId, companyId), eq(accountingPostings.kind, "work_order"), eq(accountingPostings.sourceId, text(row.id)), eq(accountingPostings.status, "posted")));
    if (posted.length) out.push({ what: "expense sent to the books", count: 1 });
  }
  return out;
}

/** What would go with it, what stays and what stops it. Nothing is changed: the delete is tried and undone. */
export async function ownerDeletePreview(companyId: string, kind: string, id: string, by: { id: string }): Promise<DeletionPreview> {
  const { k, row } = await load(companyId, kind, id);
  const name = k.label(row);
  const refused = k.refuse?.(row, by);
  if (refused) return { name, goes: [], stays: [], blockers: [{ what: refused, count: 0 }] };
  const stops = await blockers(companyId, kind, k, row);
  let goes: { what: string; count: number }[] = [];
  let unlinked = 0;
  try {
    await db.transaction(async (tx) => {
      const entry = new BinEntry(tx, { companyId, byId: by.id, kind, label: name });
      await entry.take(k.table, [id]);
      goes = entry.contents().filter((c) => c.table !== k.table).map((c) => ({ what: named(c.table, c.rows), count: c.rows }));
      unlinked = entry.unlinked();
      throw new Preview();
    });
  } catch (e) {
    // Something else depends on it in a way that stops the delete: said in the box, as a reason.
    if (e instanceof HttpError && e.statusCode === 409) stops.push({ what: e.message, count: 0 });
    else if (!(e instanceof Preview)) throw e;
  }
  const stays = unlinked ? [`${unlinked} other ${unlinked === 1 ? "record that mentions it stays" : "records that mention it stay"}, without the link (linked again if it is put back).`] : [];
  return { name, goes, stays, blockers: stops };
}

/** Deletes it and what goes with it, to the recycle bin as one item. */
export async function ownerDelete(companyId: string, kind: string, id: string, by: { id: string }) {
  const { k, row } = await load(companyId, kind, id);
  const refused = k.refuse?.(row, by);
  if (refused) throw new HttpError(400, refused);
  const stops = await blockers(companyId, kind, k, row);
  if (stops.length) throw new HttpError(409, `This has history on record (${stops.map((b) => `${b.count} ${b.what}`).join(", ")}) and can't be deleted. ${k.instead}`.trim());
  const goes = await db.transaction(async (tx) => {
    const entry = new BinEntry(tx, { companyId, byId: by.id, kind, label: k.label(row) });
    await entry.take(k.table, [id]);
    const with_ = entry.contents().filter((c) => c.table !== k.table).map((c) => ({ what: named(c.table, c.rows), count: c.rows }));
    entry.describe(with_.length ? `With ${with_.map((g) => `${g.count} ${g.what}`).join(", ")}` : "Nothing else was on it");
    await entry.save();
    return with_;
  });
  return { deleted: true, goes };
}
