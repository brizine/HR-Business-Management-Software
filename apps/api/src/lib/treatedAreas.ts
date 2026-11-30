import { and, eq, inArray } from "drizzle-orm";
import { asTreatedArea, isTreatedArea, type TreatedArea } from "@crewdesk/shared";
import { db } from "../db";
import { serviceTypes } from "../db/schema";

type Run = Pick<typeof db, "select">;

/** What each service treats to start with (Lawn, Trees & Shrubs, Bare Ground), by service id. */
export async function serviceTreatedAreas(companyId: string, ids: (string | null | undefined)[], run: Run = db) {
  const want = [...new Set(ids.filter((x): x is string => !!x))];
  const rows = want.length ? await run.select({ id: serviceTypes.id, treatedArea: serviceTypes.treatedArea }).from(serviceTypes).where(and(eq(serviceTypes.companyId, companyId), inArray(serviceTypes.id, want))) : [];
  return new Map(rows.map((r) => [r.id, asTreatedArea(r.treatedArea)]));
}

/** Lines with their treated area filled in: the one chosen on the line, else its service's, else the lawn. */
export async function withTreatedAreas<T extends { serviceTypeId?: string | null; treatedArea?: string | null }>(companyId: string, lines: T[], run: Run = db): Promise<(T & { treatedArea: TreatedArea })[]> {
  const missing = lines.filter((l) => !isTreatedArea(l.treatedArea)).map((l) => l.serviceTypeId);
  const byService = missing.length ? await serviceTreatedAreas(companyId, missing, run) : new Map<string, TreatedArea>();
  return lines.map((l) => ({ ...l, treatedArea: isTreatedArea(l.treatedArea) ? l.treatedArea : (l.serviceTypeId && byService.get(l.serviceTypeId)) || "lawn" }));
}
