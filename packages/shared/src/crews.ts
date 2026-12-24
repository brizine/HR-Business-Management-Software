import { z } from "./zodCompat";

/** Crews (like Homeworks'): a named team (a lead, members and the truck they take) that work orders go to. */

const blankToNull = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : v);

export const crewSchema = z.object({
  name: z.string().trim().min(1, "Name the truck").max(60),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/, "Pick a color").default("#2563eb"),
  leadId: z.preprocess(blankToNull, z.string().guid().nullable()).optional(),
  memberIds: z.array(z.string().guid()).max(50).default([]),
  /** Hours a day it can work (the waiting list's workload strip). */
  dailyHours: z.coerce.number().min(1).max(24).default(8),
  /** When its day usually starts ("HH:MM"); the dispatch boards can give one day its own. Left out: stays as it is (08:00 for a new crew). */
  startTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use a time like 08:00").optional(),
  /** The truck or equipment the crew takes. */
  assetId: z.preprocess(blankToNull, z.string().guid().nullable()).optional(),
  /** No vehicle picked: make it a Fleet vehicle named after the truck (or take the same-named one). */
  createVehicle: z.boolean().default(false),
  notes: z.preprocess(blankToNull, z.string().trim().max(1000).nullable()).optional(),
  active: z.boolean().default(true),
  /** Editing: also give this crew's open work orders (today on) the new members. */
  updateOpenWorkOrders: z.boolean().default(false),
});
export type CrewInput = z.infer<typeof crewSchema>;

/** Everyone on the crew: the lead (if any) first, then the members, no repeats. */
export const crewPeople = (c: { leadId?: string | null; memberIds: string[] }) => [...new Set([...(c.leadId ? [c.leadId] : []), ...c.memberIds])];

/* ───────────── Trucks: the truck is the unit work goes to; its vehicle and people can change for a day ───────────── */

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const uuid = z.string().guid();

/** The most days one change covers (a truck in the shop for a week or two). */
export const TRUCK_DAY_MAX_DAYS = 31;

/**
 * Change a truck for one day or more: the vehicle it takes and/or who rides (the first is the lead that day), and a
 * note for the board. `vehicle.set` / `people.set` false: that part stays the truck's usual. Someone listed comes off
 * their usual truck those days. `alsoVisitIds`: work orders whose people were picked by hand that should take the
 * day's people too (the rest of them are left as they are).
 */
export const truckDaySchema = z.object({
  crewId: uuid,
  dates: z.array(isoDate).min(1, "Pick the day").max(TRUCK_DAY_MAX_DAYS, `One change covers at most ${TRUCK_DAY_MAX_DAYS} days`),
  vehicle: z.object({ set: z.boolean(), assetId: z.preprocess(blankToNull, uuid.nullable()).default(null) }).default({ set: false, assetId: null }),
  people: z.object({ set: z.boolean(), employeeIds: z.array(uuid).max(20) }).default({ set: false, employeeIds: [] }),
  note: z.preprocess(blankToNull, z.string().trim().max(300).nullable()).default(null),
  alsoVisitIds: z.array(uuid).max(500).default([]),
});
export type TruckDayInput = z.infer<typeof truckDaySchema>;

/** Put a truck back to its usual vehicle and people on these days. */
export const truckDayBackSchema = z.object({ crewId: uuid, dates: z.array(isoDate).min(1).max(TRUCK_DAY_MAX_DAYS) });

/** A truck's usual vehicle and people (the lead first). */
export type UsualTruck = { id: string; people: string[]; assetId: string | null };
/** A truck's change for a day, as stored. */
export type TruckDayRow = { crewId: string; vehicleSet: boolean; assetId: string | null; peopleSet: boolean; employeeIds: string[]; note?: string | null };
export type DayRoster = {
  crewId: string;
  /** Who rides that day, the lead first. */
  people: string[];
  usual: string[];
  vehicleId: string | null;
  usualVehicleId: string | null;
  peopleChanged: boolean;
  vehicleChanged: boolean;
  /** Its usual people riding another truck that day. */
  lent: { employeeId: string; crewId: string }[];
  note: string | null;
};

/** The same people, in any order. */
export const samePeople = (a: string[], b: string[]) => {
  const x = new Set(a), y = new Set(b);
  return x.size === y.size && [...x].every((p) => y.has(p));
};

/**
 * Who rides each truck on a day, and in what. A truck with its own change for the day has the people listed there;
 * any other truck has its usual people less anyone another truck's change takes that day. The vehicle is the day's
 * when it was changed, else the usual one.
 */
export function dayRosters(trucks: UsualTruck[], rows: TruckDayRow[]): Map<string, DayRoster> {
  const own = new Map(rows.map((r) => [r.crewId, r]));
  // Who rides somewhere else that day (the first truck that lists them wins; saving keeps it to one).
  const ridesOn = new Map<string, string>();
  for (const r of rows) if (r.peopleSet) for (const e of r.employeeIds) if (!ridesOn.has(e)) ridesOn.set(e, r.crewId);
  const out = new Map<string, DayRoster>();
  for (const t of trucks) {
    const r = own.get(t.id);
    const away = (p: string) => { const w = ridesOn.get(p); return !!w && w !== t.id; };
    const people = r?.peopleSet ? [...new Set(r.employeeIds)] : t.people.filter((p) => !away(p));
    const lent = t.people.filter((p) => away(p) && !people.includes(p)).map((p) => ({ employeeId: p, crewId: ridesOn.get(p)! }));
    const vehicleId = r?.vehicleSet ? r.assetId : t.assetId;
    out.set(t.id, {
      crewId: t.id, people, usual: t.people, vehicleId, usualVehicleId: t.assetId,
      peopleChanged: !samePeople(people, t.people) || (people[0] ?? null) !== (t.people[0] ?? null),
      vehicleChanged: vehicleId !== t.assetId, lent, note: r?.note ?? null,
    });
  }
  return out;
}

/** The trucks' changes for a day once a truck's change is saved: its own row, and its people taken off any other truck's change that day. */
export function withTruckChange(rows: TruckDayRow[], change: TruckDayRow | null, crewId: string): TruckDayRow[] {
  const taken = new Set(change?.peopleSet ? change.employeeIds : []);
  const others = rows.filter((r) => r.crewId !== crewId).map((r) => (r.peopleSet && r.employeeIds.some((e) => taken.has(e)) ? { ...r, employeeIds: r.employeeIds.filter((e) => !taken.has(e)) } : r));
  return change ? [...others, change] : others;
}

/** A change that changes nothing (no vehicle, no people, no note) is no row at all. */
export const emptyTruckChange = (r: Pick<TruckDayRow, "vehicleSet" | "peopleSet" | "note">) => !r.vehicleSet && !r.peopleSet && !r.note;

/**
 * Setting the assigned truck on many properties at once (the Properties list: ticked, or all that match), and what
 * else goes with it: their packages, their recurring work orders, and their waiting-list work orders. Work orders
 * already on a day stay where they are.
 */
export const assignTruckSchema = z.object({
  crewId: z.preprocess(blankToNull, uuid.nullable()),
  propertyIds: z.array(uuid).max(5000).default([]),
  /** "All that match": the Properties list's search and filters. */
  match: z.record(z.string(), z.string()).optional(),
  packages: z.boolean().default(true),
  series: z.boolean().default(true),
  waiting: z.boolean().default(true),
});
export type AssignTruckInput = z.infer<typeof assignTruckSchema>;
/** The most properties one bulk change covers. */
export const ASSIGN_TRUCK_MAX = 5000;
