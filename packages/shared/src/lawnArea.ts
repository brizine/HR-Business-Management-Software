import { z } from "./zodCompat";
import { isNumberField, type CustomFieldDef, type CustomValues } from "./customFields";

/**
 * Which size a line item is priced from. A property's sizes are custom fields (Total ft, Front Lawn
 * ft, Back Lawn ft, Other ft, and any number field the company adds, such as a bed or a side yard),
 * and each service says which one its price comes from. A line can use another one, or a size typed
 * in, for a single customer: flea & tick only in the back yard where the dog is. The price, the time
 * estimate and the product amounts for the line are all worked out from that size.
 *
 * A line stores a short key: Crewdesk's own four sizes are "whole", "front", "back" and "other"; a
 * field the company added is "cf:<its id>"; "custom" is a size typed on the line.
 */
/**
 * "partial": a part of the lawn that isn't measured separately (not the entire yard; the notes say where). Priced
 * from the total like "whole"; the tech is told to read the notes.
 */
export const LAWN_AREAS = ["whole", "front", "back", "other", "partial", "custom"] as const;
/** One of LAWN_AREAS, or "cf:<custom field id>". */
export type LawnArea = string;
/** What a service's lines start on: any of them except a typed size (that belongs to one customer's line). */
export type ServiceLawnArea = string;

const FIELD_KEY = /^cf:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isAreaKey = (v: unknown): v is string => typeof v === "string" && ((LAWN_AREAS as readonly string[]).includes(v) || FIELD_KEY.test(v));
/** The custom field a "cf:…" key points at (null for Crewdesk's own sizes and typed ones). */
export const areaFieldId = (area: string | null | undefined) => (area && FIELD_KEY.test(area) ? area.slice(3) : null);

const blankToNull = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : v);
const areaKey = z.string().refine(isAreaKey, "Pick which size it's priced from");

/** The two fields a line carries (work order, estimate and invoice lines). */
export const lawnAreaFields = {
  lawnArea: areaKey.default("whole"),
  /** The typed size, for "custom" only. */
  lawnAreaSqFt: z.preprocess(blankToNull, z.coerce.number().positive("Enter the size in sq ft").max(100_000_000).nullable()).optional(),
};
/** A service's own choice (never a typed size). */
export const serviceLawnArea = areaKey.refine((v) => v !== "custom", "A service is priced from one of the property's sizes");

export type LineArea = { lawnArea?: string | null; lawnAreaSqFt?: number | null };
/** A property's sizes: Crewdesk's own four, and its custom values for the company's number fields. */
export type LawnSizes = { lawnSqFt?: number | null; frontSqFt?: number | null; backSqFt?: number | null; otherSqFt?: number | null; custom?: CustomValues | null };

/**
 * What the customer is told about a line priced from one part of the yard: "back yard only" for a line set to the
 * back yard (flea & tick where the dog is), "front yard only" for the front. Nothing for the whole lawn or any other
 * size. No square feet: the note says where, not how much.
 */
export function yardOnlyWords(area: string | null | undefined): string | null {
  return area === "back" ? "back yard only" : area === "front" ? "front yard only" : null;
}

/**
 * The yard a customer has a service on: the whole lawn, or only the front or the back. Set once for an estimate or a
 * property's package, it applies to every line whose service is priced from the whole lawn (a service that's already
 * for the back yard, like flea & tick, keeps its own size). "whole" means each service's own size.
 */
export const YARDS = ["whole", "front", "back", "partial"] as const;
export type Yard = (typeof YARDS)[number];
export const YARD_LABELS: Record<Yard, string> = { whole: "Entire lawn", front: "Front yard only", back: "Back yard only", partial: "Part of the lawn (see notes)" };
/** A service the yard choice applies to: one priced from the whole lawn. */
export const followsYard = (s: { defaultLawnArea?: string | null } | null | undefined) => !!s && (s.defaultLawnArea ?? "whole") === "whole";
/** The size a line for this service takes for a yard (null: the service's own). */
export const areaForYard = (yard: Yard) => (yard === "whole" ? null : yard);
/** The yard a set of lines (or rounds) is on: the one they share, "mixed" when they differ, null with none to go by. */
export function yardOf(areas: (string | null | undefined)[]): Yard | "mixed" | null {
  if (!areas.length) return null;
  const keys = [...new Set(areas.map((a) => (a === "front" || a === "back" || a === "partial" ? a : !a || a === "whole" ? "whole" : "other")))];
  return keys.length === 1 && keys[0] !== "other" ? (keys[0] as Yard) : "mixed";
}

/** What gets saved for a line: the typed size only when the area is "custom". */
export function lineAreaValues(l: LineArea): { lawnArea: LawnArea; lawnAreaSqFt: number | null } {
  const lawnArea = isAreaKey(l.lawnArea) ? l.lawnArea : "whole";
  return { lawnArea, lawnAreaSqFt: lawnArea === "custom" ? l.lawnAreaSqFt ?? null : null };
}

/**
 * The size a line is priced from at a property. Null when it isn't known: nothing measured yet,
 * "front" or "back" at a property that only has a total, or a field with nothing in it.
 */
export function lineSqFt(line: LineArea | null | undefined, property: LawnSizes | null | undefined): number | null {
  const area = line?.lawnArea ?? "whole";
  switch (area) {
    case "front": return property?.frontSqFt ?? null;
    case "back": return property?.backSqFt ?? null;
    case "other": return property?.otherSqFt ?? null;
    case "custom": return line?.lawnAreaSqFt ?? null;
    case "whole": case "partial": return property?.lawnSqFt ?? null;
  }
  const id = areaFieldId(area);
  if (!id) return property?.lawnSqFt ?? null;
  const v = property?.custom?.[id];
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v.replace(/,/g, "")) : NaN;
  return Number.isFinite(n) ? n : null;
}

/**
 * Whether a property has any lawn size (a total, or a front, back or other part). With one, a line that still can't
 * be priced is for a part it doesn't have (flea & tick on the back yard of a commercial lot with no back yard), not a
 * lawn that hasn't been measured yet.
 */
export const hasLawnSize = (p: LawnSizes | null | undefined) => !!p && [p.lawnSqFt, p.frontSqFt, p.backSqFt, p.otherSqFt].some((n) => n != null && n > 0);

/** The size key a property field is priced under (null: not a size, e.g. Gate Code or a text field). */
export function areaKeyOf(f: Pick<CustomFieldDef, "id" | "type" | "builtin">): string | null {
  if (!isNumberField(f)) return null;
  switch (f.builtin) {
    case "lawnSqFt": return "whole";
    case "frontSqFt": return "front";
    case "backSqFt": return "back";
    case "otherSqFt": return "other";
  }
  return f.builtin ? null : `cf:${f.id}`;
}

/** The property's sizes a service or a line can be priced from, by the names the company gave them, total first. */
export function sizeChoices(fields: CustomFieldDef[]): { key: string; name: string }[] {
  const list = fields.map((f) => ({ key: areaKeyOf(f), name: f.name })).filter((c): c is { key: string; name: string } => !!c.key);
  return [...list.filter((c) => c.key === "whole"), ...list.filter((c) => c.key !== "whole")];
}

/** A field's name without its unit, for a sentence: "Side Yard ft" → "side yard". */
const plainName = (name: string) => name.replace(/\s*\(?\b(sq\.?\s*)?(ft|feet|foot)\.?\)?\s*$/i, "").trim().toLowerCase();

/**
 * "back yard only", "side yard only", "3,000 sq ft only"; empty for the whole lawn. `names` gives
 * the company's field names by key, for the fields it added.
 */
export function lawnAreaNote(line: LineArea | null | undefined, names?: Record<string, string> | null): string {
  const area = line?.lawnArea ?? "whole";
  switch (area) {
    case "whole": return "";
    case "front": return "front yard only";
    case "back": return "back yard only";
    case "other": return "other area only";
    case "partial": return "part of the lawn, see notes";
    case "custom": return line?.lawnAreaSqFt ? `${Math.round(line.lawnAreaSqFt).toLocaleString("en-US")} sq ft only` : "";
  }
  const name = names?.[area] ? plainName(names[area]) : "";
  return name ? `${name} only` : "";
}

/** A line's wording with its area, so the crew and the customer both see it: "Flea & tick (back yard only)". */
export function withAreaNote(text: string, line: LineArea | null | undefined, names?: Record<string, string> | null): string {
  const note = lawnAreaNote(line, names);
  return note ? `${text} (${note})` : text;
}

/** The note lines saved before it said "yard": "back lawn only". */
const OLD_NOTES: Record<string, string> = { front: "front lawn only", back: "back lawn only" };

/**
 * Every automatic wording a line of `base` can carry for its area: the plain words, with today's note, and with the
 * note it had before ("Flea & tick (back lawn only)"), so a line saved then is still known as automatic.
 */
export function areaWordings(base: string, line: LineArea | null | undefined, names?: Record<string, string> | null): string[] {
  const old = OLD_NOTES[line?.lawnArea ?? ""];
  return [base, withAreaNote(base, line, names), ...(old ? [`${base} (${old})`] : [])];
}

/**
 * The note the customer sees after a line on an estimate: "back yard only" or "front yard only", unless the line's
 * wording already says so (the office form adds it to the wording; lines from templates and the website don't).
 */
export function yardNoteFor(line: { description: string; lawnArea?: string | null }): string | null {
  const words = yardOnlyWords(line.lawnArea);
  if (!words) return null;
  const d = line.description.toLowerCase();
  return d.includes(words) || d.includes(OLD_NOTES[line.lawnArea ?? ""] ?? "\u0000") ? null : words;
}

/**
 * The wording after a line's area changes: a line still carrying its automatic wording (with or
 * without the old area's note) gets the new note; one somebody reworded keeps its words. `bases`
 * are the wordings the service gives a line (its name, its invoice description); the first is used
 * for an empty line.
 */
export function rewordForArea(
  description: string, bases: string | (string | null | undefined)[], before: LineArea | null | undefined, after: LineArea | null | undefined,
  names?: Record<string, string> | null,
): string {
  const d = description.trim();
  const list = (Array.isArray(bases) ? bases : [bases]).map((b) => b?.trim()).filter((b): b is string => !!b);
  if (!d) return list[0] ? withAreaNote(list[0], after, names) : description;
  const base = list.find((b) => areaWordings(b, before, names).includes(d));
  if (base) return withAreaNote(base, after, names);
  // Other words ending with the old area's note (a package round's own name, "Spring (front yard only)"): the note
  // is swapped and the words kept.
  for (const tail of areaWordings("", before, names).filter(Boolean)) {
    if (d.length > tail.length && d.endsWith(tail)) return withAreaNote(d.slice(0, -tail.length), after, names);
  }
  return description;
}

/** Field names by size key, for the notes above. */
export const areaNames = (fields: CustomFieldDef[]): Record<string, string> => Object.fromEntries(sizeChoices(fields).map((c) => [c.key, c.name]));

/**
 * What the tech is told to treat for a line, in the phone app's Open stop: "Entire lawn", "Front lawn only", "Back lawn
 * only", "Other lawn area only", a company size ("Side Yard only"), or a typed size ("2,400 sq ft only"). `only`: it's
 * not the whole lawn, so the app makes it hard to miss.
 */
export function treatWords(line: LineArea | null | undefined, names?: Record<string, string> | null): { words: string; only: boolean } {
  const area = line?.lawnArea ?? "whole";
  if (area === "whole") return { words: "Entire lawn", only: false };
  if (area === "front") return { words: "Front lawn only", only: true };
  if (area === "back") return { words: "Back lawn only", only: true };
  if (area === "other") return { words: "Other lawn area only", only: true };
  if (area === "partial") return { words: "Part of the lawn only (see notes)", only: true };
  if (area === "custom") return { words: line?.lawnAreaSqFt ? `${Math.round(line.lawnAreaSqFt).toLocaleString("en-US")} sq ft only` : "A part of the lawn only (see notes)", only: true };
  const id = areaFieldId(area);
  return { words: id && names?.[id] ? `${names[id]} only` : "A part of the lawn only (see notes)", only: true };
}

/**
 * Where to treat at a property: the master setting in Property Info. It applies to every service priced from the
 * whole lawn, at every package and work order there, unless something more specific says otherwise (see
 * resolveLawnArea). Null means "Entire lawn".
 */
export const PROPERTY_TREAT = YARDS;
export type PropertyTreat = Yard;
export const PROPERTY_TREAT_LABELS = YARD_LABELS;
/** Who decided a line's area, most specific first. */
export type LawnAreaSource = "line" | "property_package" | "package" | "service" | "property" | "default";
export const LAWN_AREA_SOURCE_LABELS: Record<LawnAreaSource, string> = {
  line: "set on this line", property_package: "set on this customer's package", package: "from the package", service: "from the service", property: "from the property", default: "entire lawn",
};
/**
 * The order of precedence for where a line is treated:
 *   1. the line itself (manual entry: a work order, estimate or invoice line somebody set)
 *   2. this customer's package on their property (the round's own setting there)
 *   3. the package template (Products & Services → Packages: "every round in this package is back yard")
 *   4. the service (Products & Services → Services: flea & tick is a back-yard service)
 *   5. the property's master "Where to treat", for services priced from the whole lawn
 *   6. the entire lawn.
 * Each level stores null to defer to the next, so a change higher up reaches every line that didn't say otherwise.
 */
export function resolveLawnArea(o: {
  line?: string | null; propertyPackage?: string | null; package?: string | null; service?: string | null; property?: string | null;
}): { lawnArea: string; source: LawnAreaSource } {
  if (o.line) return { lawnArea: o.line, source: "line" };
  if (o.propertyPackage) return { lawnArea: o.propertyPackage, source: "property_package" };
  if (o.package && o.package !== "whole") return { lawnArea: o.package, source: "package" };
  if (o.service && o.service !== "whole") return { lawnArea: o.service, source: "service" };
  if (o.property && o.property !== "whole") return { lawnArea: o.property, source: "property" };
  return { lawnArea: "whole", source: "default" };
}

/**
 * The yard a customer's package is on at their property: "inherit" (nothing chosen here: the package's own area, the
 * service's, then the property's master decide), or one of YARDS chosen for this customer.
 */
export const PACKAGE_YARDS = ["inherit", ...YARDS] as const;
export type PackageYard = (typeof PACKAGE_YARDS)[number];
export const PACKAGE_YARD_LABELS: Record<PackageYard, string> = { inherit: "Follows the property", ...YARD_LABELS };
/** What a round stores for a package yard: nothing for "inherit", else the yard itself. */
export const packageAreaForYard = (yard: PackageYard): string | null => (yard === "inherit" ? null : yard);
/** The package yard a set of rounds is on: the one they share, "mixed" when they differ, null with none to go by. */
export function packageYardOf(areas: (string | null | undefined)[]): PackageYard | "mixed" | null {
  if (!areas.length) return null;
  const keys = [...new Set(areas.map((a) => (!a ? "inherit" : (YARDS as readonly string[]).includes(a) ? a : "other")))];
  return keys.length === 1 && keys[0] !== "other" ? (keys[0] as PackageYard) : "mixed";
}
