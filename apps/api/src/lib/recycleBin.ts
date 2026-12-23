/**
 * The recycle bin. Deleting something through `BinEntry` first copies it, and every row the database would delete or
 * unlink with it, into `recycle_bin`; the item then leaves every list and report as before. Putting it back inserts
 * those rows again as they were. What goes with an item is read from the database's own foreign keys (ON DELETE
 * CASCADE and SET NULL), so a new table that hangs off an existing one is covered without being named here.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "../db";
import { employees, recycleBin, type BinPayload } from "../db/schema";
import { HttpError, notFound } from "./errors";
import { storage } from "./storage";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Row = Record<string, unknown>;
interface Fk { child: string; childCol: string; parent: string; parentCol: string; onDelete: "c" | "n" | "a" | "r" | "d" }
interface Catalog { fks: Fk[]; columns: Map<string, string[]> }

/** The bin's own table is never part of what an entry holds. */
const BIN_TABLE = "recycle_bin";
const ident = (name: string) => sql.identifier(name);
const CHUNK = 2000;
const chunks = <T,>(list: T[]) => Array.from({ length: Math.ceil(list.length / CHUNK) }, (_, i) => list.slice(i * CHUNK, (i + 1) * CHUNK));

let catalogOnce: Promise<Catalog> | null = null;
/** Foreign keys and columns, read once: they only change with a new version of Crewdesk. */
function catalog(): Promise<Catalog> {
  catalogOnce ??= (async () => {
    const fkRows = (await db.execute(sql`
      select c.conrelid::regclass::text as child, c.confrelid::regclass::text as parent, c.confdeltype as on_delete,
        array(select a.attname::text from unnest(c.conkey) with ordinality k(n, o) join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.n order by k.o) as child_cols,
        array(select a.attname::text from unnest(c.confkey) with ordinality k(n, o) join pg_attribute a on a.attrelid = c.confrelid and a.attnum = k.n order by k.o) as parent_cols
      from pg_constraint c where c.contype = 'f' and c.connamespace = 'public'::regnamespace`)).rows as { child: string; parent: string; on_delete: Fk["onDelete"]; child_cols: string[]; parent_cols: string[] }[];
    const fks: Fk[] = [];
    for (const r of fkRows) {
      // Crewdesk's keys are single columns. One that isn't can't be followed safely, so it stops the delete (below).
      fks.push({ child: r.child.replace(/"/g, ""), parent: r.parent.replace(/"/g, ""), onDelete: r.on_delete, childCol: r.child_cols.length === 1 ? r.child_cols[0] : "", parentCol: r.parent_cols.length === 1 ? r.parent_cols[0] : "" });
    }
    const colRows = (await db.execute(sql`select table_name::text as t, column_name::text as c from information_schema.columns where table_schema = 'public' and is_generated = 'NEVER' order by ordinal_position`)).rows as { t: string; c: string }[];
    const columns = new Map<string, string[]>();
    for (const r of colRows) columns.set(r.t, [...(columns.get(r.t) ?? []), r.c]);
    return { fks, columns };
  })().catch((e) => { catalogOnce = null; throw e; });
  return catalogOnce;
}

/** A row's identity within its table: its id, or (a table keyed another way) the whole row. */
const keyOf = (row: Row) => (typeof row.id === "string" ? row.id : JSON.stringify(row));

export interface BinMeta { companyId: string; kind: string; label: string; detail?: string | null; byId: string | null }

/**
 * One delete, as the bin will hold it. `take` rows (they are copied with everything that goes with them, then
 * deleted), note what else the delete does (`madeRow`, `changed`), then `save`. All inside the caller's transaction,
 * so the item is never deleted without its copy, nor copied without being deleted.
 */
export class BinEntry {
  private taken = new Map<string, Map<string, Row>>();
  private payload: BinPayload = { tables: [], unlinks: [], remove: [], revert: [], relist: [] };
  constructor(private tx: Tx, private meta: BinMeta) {}

  private async rowsWhere(table: string, column: string, values: string[]): Promise<Row[]> {
    const out: Row[] = [];
    for (const part of chunks([...new Set(values)])) {
      const found = (await this.tx.execute(sql`select to_jsonb(t) as row from ${ident(table)} t where t.${ident(column)} in ${part}`)).rows as { row: Row }[];
      out.push(...found.map((f) => f.row));
    }
    return out;
  }

  /** Copies these rows and what the database would delete with them (following ON DELETE CASCADE all the way down). */
  private async copy(table: string, column: string, values: string[]) {
    if (!values.length || table === BIN_TABLE) return;
    const { fks } = await catalog();
    const mine = this.taken.get(table) ?? new Map<string, Row>();
    this.taken.set(table, mine);
    const fresh = (await this.rowsWhere(table, column, values)).filter((r) => !mine.has(keyOf(r)));
    if (!fresh.length) return;
    for (const r of fresh) mine.set(keyOf(r), r);
    for (const fk of fks.filter((f) => f.parent === table && f.onDelete === "c")) {
      if (!fk.childCol || !fk.parentCol) throw new HttpError(500, `This can't be deleted yet: ${fk.child} is tied to it in a way the recycle bin can't copy`);
      await this.copy(fk.child, fk.childCol, fresh.map((r) => r[fk.parentCol]).filter((v): v is string => typeof v === "string"));
    }
  }

  /**
   * Moves rows to the bin: copies them with everything that goes with them, notes the links the database will clear
   * on rows that stay, then deletes them. Returns how many of the named rows were there.
   */
  async take(table: string, ids: string[], column = "id"): Promise<number> {
    const want = [...new Set(ids)];
    if (!want.length) return 0;
    const before = this.taken.get(table)?.size ?? 0;
    await this.copy(table, column, want);
    const { fks, columns } = await catalog();
    // Links that will be cleared on rows that stay: found once everything going has been copied. (A table with no id
    // of its own can't be pointed back, so its link stays cleared.)
    for (const [parent, rows] of this.taken) {
      for (const fk of fks.filter((f) => f.parent === parent && f.onDelete === "n" && f.childCol && f.parentCol && f.child !== BIN_TABLE && columns.get(f.child)?.includes("id"))) {
        const values = [...rows.values()].map((r) => r[fk.parentCol]).filter((v): v is string => typeof v === "string");
        for (const part of chunks(values)) {
          if (!part.length) continue;
          const linked = (await this.tx.execute(sql`select t.id::text as id, t.${ident(fk.childCol)}::text as value from ${ident(fk.child)} t where t.${ident(fk.childCol)} in ${part}`)).rows as { id: string; value: string }[];
          const going = this.taken.get(fk.child);
          for (const l of linked) {
            if (going?.has(l.id)) continue; // it's being deleted too: its copy keeps the link
            const same = this.payload.unlinks.find((u) => u.table === fk.child && u.column === fk.childCol && u.value === l.value);
            if (same) { if (!same.ids.includes(l.id)) same.ids.push(l.id); } else this.payload.unlinks.push({ table: fk.child, column: fk.childCol, ids: [l.id], value: l.value });
          }
        }
      }
    }
    try {
      for (const part of chunks(want)) await this.tx.execute(sql`delete from ${ident(table)} where ${ident(column)} in ${part}`);
    } catch (e) {
      const pg = ((e as { cause?: unknown }).cause ?? e) as { code?: string; table?: string };
      if (pg.code === "23503") throw new HttpError(409, `This can't be deleted while something else still depends on it${pg.table ? ` (${pg.table.replace(/_/g, " ")})` : ""}.`);
      throw e;
    }
    return (this.taken.get(table)?.size ?? 0) - before;
  }

  /** What has been taken so far, by table: how many rows of each. */
  contents(): { table: string; rows: number }[] { return [...this.taken].map(([table, rows]) => ({ table, rows: rows.size })).filter((t) => t.rows > 0); }
  /** How many rows that stay have had their link to what was taken cleared. */
  unlinked(): number { return this.payload.unlinks.reduce((n, u) => n + u.ids.length, 0); }

  /** The delete made this row (a day marked "deleted"): putting the item back takes it away again. */
  madeRow(table: string, match: Record<string, string>) { this.payload.remove!.push({ table, match }); }
  /**
   * The delete changed these fields on a row that stays: putting the item back sets them to `was`. With `onlyIf`,
   * only while the row still has those values (it is as the delete left it).
   */
  changed(table: string, id: string, was: Record<string, unknown>, onlyIf?: Record<string, unknown>) { this.payload.revert!.push({ table, id, set: was, ...(onlyIf ? { onlyIf } : {}) }); }
  /**
   * The delete took this id out of a list of ids (a uuid[] column) on these rows, which stay: putting the item back
   * adds it to each list again.
   */
  unlisted(table: string, column: string, ids: string[], value: string) { if (ids.length) this.payload.relist!.push({ table, column, ids, value }); }
  /** More to say about it once the delete knows (how many hours went with it). */
  describe(detail: string) { this.meta.detail = detail; }

  /** Writes the entry. Nothing taken or noted: nothing is written. Returns the entry's id. */
  async save(): Promise<string | null> {
    this.payload.tables = [...this.taken].filter(([, rows]) => rows.size).map(([table, rows]) => ({ table, rows: [...rows.values()] }));
    const count = this.payload.tables.reduce((n, t) => n + t.rows.length, 0);
    if (!count && !this.payload.remove!.length && !this.payload.revert!.length && !this.payload.relist!.length) return null;
    const [who] = this.meta.byId ? await this.tx.select({ first: employees.firstName, last: employees.lastName }).from(employees).where(eq(employees.id, this.meta.byId)) : [];
    const [row] = await this.tx.insert(recycleBin).values({
      companyId: this.meta.companyId, kind: this.meta.kind, label: this.meta.label.slice(0, 300), detail: this.meta.detail?.slice(0, 500) ?? null,
      deletedById: this.meta.byId, deletedByName: who ? `${who.first} ${who.last}` : null, rows: count, payload: this.payload,
    }).returning({ id: recycleBin.id });
    return row.id;
  }
}

/** The usual case: one kind of row, deleted to the bin in the caller's transaction. Returns how many were there. */
export async function binDelete(tx: Tx, meta: BinMeta, table: string, ids: string[]): Promise<number> {
  const entry = new BinEntry(tx, meta);
  const n = await entry.take(table, ids);
  if (n) await entry.save();
  return n;
}

/** Tables in an order that can be inserted: a table after every other table in the entry that it points to. */
async function insertOrder(tables: string[]): Promise<string[]> {
  const { fks } = await catalog();
  const waiting = new Set(tables);
  const order: string[] = [];
  while (waiting.size) {
    const ready = [...waiting].filter((t) => !fks.some((f) => f.child === t && f.parent !== t && waiting.has(f.parent)));
    // Tables that point at each other in a ring: taken as they were stored.
    for (const t of ready.length ? ready : [[...waiting][0]]) { order.push(t); waiting.delete(t); }
  }
  return order;
}

/** What the database said, in words the owner can act on. */
function whyNot(e: unknown): HttpError | null {
  const pg = ((e as { cause?: unknown }).cause ?? e) as { code?: string; table?: string; constraint?: string; detail?: string };
  const about = pg.table ? ` (${pg.table.replace(/_/g, " ")})` : "";
  if (pg.code === "23503") return new HttpError(409, `This can't be put back: something it belonged to has been deleted for good${about}. If that is in the recycle bin too, put that back first.`);
  if (pg.code === "23505") return new HttpError(409, `This can't be put back as it is: something else now uses the same number, name or day${about}. Change or delete that one first.`);
  if (pg.code === "23502" || pg.code === "23514") return new HttpError(409, `This can't be put back: Crewdesk has changed since it was deleted and it no longer fits${about}.`);
  return null;
}

/** Puts an entry back: every row as it was, links set again, and what the delete changed undone. Then the entry goes. */
export async function restoreFromBin(companyId: string, id: string) {
  const { columns, fks } = await catalog();
  try {
    return await db.transaction(async (tx) => {
      const [entry] = await tx.select().from(recycleBin).where(and(eq(recycleBin.id, id), eq(recycleBin.companyId, companyId))).for("update");
      if (!entry) notFound("That item in the recycle bin");
      const p = entry.payload;
      for (const r of p.remove ?? []) {
        const conds = Object.entries(r.match).map(([col, value]) => sql`${ident(col)} = ${value}`);
        if (conds.length) await tx.execute(sql`delete from ${ident(r.table)} where ${sql.join(conds, sql` and `)}`);
      }
      const byTable = new Map(p.tables.map((t) => [t.table, t.rows]));
      const back = new Set<string>();
      const fillLater: { table: string; column: string; rows: { id: string; val: string }[] }[] = [];
      for (const table of await insertOrder([...byTable.keys()])) {
        let rows = byTable.get(table)!;
        // A link to a table that comes back later in this same entry (two tables that point at each other, as an
        // estimate and the work order made from it do): left empty for now and filled in once both are back.
        for (const f of fks.filter((k) => k.child === table && k.parent !== table && k.onDelete === "n" && k.childCol && byTable.has(k.parent) && !back.has(k.parent))) {
          const linked = rows.filter((r) => typeof r[f.childCol] === "string" && typeof r.id === "string");
          if (!linked.length) continue;
          fillLater.push({ table, column: f.childCol, rows: linked.map((r) => ({ id: r.id as string, val: r[f.childCol] as string })) });
          const ids = new Set(linked.map((r) => r.id));
          rows = rows.map((r) => (ids.has(r.id) ? { ...r, [f.childCol]: null } : r));
        }
        back.add(table);
        const known = columns.get(table);
        if (!known) throw new HttpError(409, `This can't be put back: Crewdesk no longer keeps ${table.replace(/_/g, " ")}.`);
        // Only the columns the copy has and the table still has: a column added since takes its default.
        const cols = known.filter((c) => rows.some((r) => c in r));
        const list = sql.join(cols.map(ident), sql`, `);
        for (const part of chunks(rows)) {
          await tx.execute(sql`insert into ${ident(table)} (${list}) select ${list} from jsonb_populate_recordset(null::${ident(table)}, ${JSON.stringify(part)}::jsonb)`);
        }
      }
      for (const f of fillLater) {
        for (const part of chunks(f.rows)) await tx.execute(sql`update ${ident(f.table)} t set ${ident(f.column)} = v.val::uuid from jsonb_to_recordset(${JSON.stringify(part)}::jsonb) as v(id uuid, val text) where t.id = v.id`);
      }
      for (const u of p.unlinks) {
        for (const part of chunks(u.ids)) await tx.execute(sql`update ${ident(u.table)} set ${ident(u.column)} = ${u.value} where id in ${part} and ${ident(u.column)} is null`);
      }
      for (const r of p.revert ?? []) {
        const cols = Object.keys(r.set).filter((c) => columns.get(r.table)?.includes(c));
        if (!cols.length) continue;
        const list = sql.join(cols.map(ident), sql`, `);
        // "Only while it is as the delete left it": a column the table no longer has can't be checked, so nothing is set back.
        const still = Object.entries(r.onlyIf ?? {});
        if (still.some(([c]) => !columns.get(r.table)?.includes(c))) continue;
        const same = still.map(([c, v]) => (v === null ? sql`and ${ident(c)} is null` : sql`and ${ident(c)}::text = ${String(v)}`));
        await tx.execute(sql`update ${ident(r.table)} set (${list}) = (select ${list} from jsonb_populate_record(null::${ident(r.table)}, ${JSON.stringify(r.set)}::jsonb)) where id = ${r.id} ${sql.join(same, sql` `)}`);
      }
      for (const l of p.relist ?? []) {
        if (!columns.get(l.table)?.includes(l.column)) continue;
        for (const part of chunks(l.ids)) await tx.execute(sql`update ${ident(l.table)} set ${ident(l.column)} = array_append(${ident(l.column)}, ${l.value}::uuid) where id in ${part} and not (${l.value}::uuid = any(${ident(l.column)}))`);
      }
      await tx.delete(recycleBin).where(eq(recycleBin.id, entry.id));
      return { restored: true, kind: entry.kind, label: entry.label, rows: entry.rows };
    });
  } catch (e) {
    throw whyNot(e) ?? e;
  }
}

/**
 * Tables whose rows each stand for one stored file (an email's attachment, a picture on a text, a photo on a work
 * order, a document). Deleting such a row to the bin leaves its file where it is, so the item can be put back whole;
 * the file goes when the item is deleted for good, unless something else still uses it (a document handed out from a
 * template shares the template's file).
 */
const FILE_TABLES = ["customer_email_files", "text_media", "customer_files", "visit_files", "todo_files", "documents"];
/** The stored files that entries matching `where` hold: in the tables above, or (`anywhere`) in any row at all. */
const filesHeld = async (where: ReturnType<typeof and>, anywhere = false) => ((await db.execute(sql`
  select distinct r->>'storage_key' as key from ${recycleBin}, jsonb_array_elements(${recycleBin.payload}->'tables') t, jsonb_array_elements(t->'rows') r
  where ${where} and ${anywhere ? sql`true` : sql`t->>'table' in ${FILE_TABLES}`} and r->>'storage_key' is not null`)).rows as { key: string }[]).map((r) => r.key);

/**
 * Deletes entries for good: the named ones, or all (of one kind, if given). Returns how many went. Attachments and
 * pictures they held are removed from storage, unless something still in Crewdesk or in the bin uses the same file.
 */
export async function purgeBin(companyId: string, what: { ids: string[] } | { all: true; kind?: string }) {
  const mine = eq(recycleBin.companyId, companyId);
  const where = "ids" in what ? and(mine, inArray(recycleBin.id, what.ids)) : and(mine, what.kind ? eq(recycleBin.kind, what.kind) : undefined);
  const files = await filesHeld(where);
  const gone = (await db.delete(recycleBin).where(where).returning({ id: recycleBin.id })).length;
  if (files.length) {
    // Still used: by something left in the bin, or by any record still in Crewdesk that keeps a stored file.
    const kept = new Set(await filesHeld(mine, true));
    const { columns } = await catalog();
    for (const table of [...columns].filter(([t, cols]) => t !== BIN_TABLE && cols.includes("storage_key")).map(([t]) => t)) {
      for (const part of chunks(files)) {
        for (const r of (await db.execute(sql`select storage_key as key from ${ident(table)} where storage_key in ${part}`)).rows as { key: string }[]) kept.add(r.key);
      }
    }
    // A stored file that won't go is only space: nothing points to it any more.
    for (const key of files) if (!kept.has(key)) await storage.remove(key).catch(() => undefined);
  }
  return gone;
}

/** A moment in the company's own time, for an entry's words: "Mar 3, 2026, 2:00 PM". */
export const binWhen = (at: Date | string, timeZone: string) => new Intl.DateTimeFormat("en-US", { timeZone, month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(at));
/** A calendar day, for an entry's words: "Mar 3, 2026". */
export const binDay = (iso: string) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" }).format(new Date(`${iso}T12:00:00Z`));

