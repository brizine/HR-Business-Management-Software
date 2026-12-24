import type { z } from "zod";

/**
 * JSON Schema for the zod definitions the Claude tools and the open API take (the types they use:
 * strings, numbers, booleans, enums, arrays, objects; optional and default), with each field's
 * description. The tools' input schemas and the API reference come from the same definitions as the
 * checks, so they never drift.
 */

type Def = { type: string; [k: string]: unknown };
const defOf = (t: z.ZodType) => (t as unknown as { _zod: { def: Def } })._zod.def;
/** The rules chained onto a string, number or array (`.max(80)`, `.regex(…)`, `.int()`), in the order written. */
const checksOf = (def: Def) => ((def.checks as { _zod: { def: Record<string, unknown> } }[] | undefined) ?? []).map((c) => c._zod.def);
const WHOLE = ["safeint", "int32", "uint32"];

export function jsonSchema(t: z.ZodType): Record<string, unknown> {
  const def = defOf(t);
  const base = t.description ? { description: t.description } : {};
  switch (def.type) {
    case "optional": case "nullable": return { ...jsonSchema(def.innerType as z.ZodType), ...base };
    case "default": case "prefault": return { ...jsonSchema(def.innerType as z.ZodType), default: def.defaultValue, ...base };
    case "string": {
      const checks = checksOf(def);
      const max = checks.find((c) => c.check === "max_length")?.maximum as number | undefined;
      const re = checks.find((c) => c.check === "string_format" && c.format === "regex")?.pattern as RegExp | undefined;
      return { type: "string", ...(max ? { maxLength: max } : {}), ...(re ? { pattern: re.source } : {}), ...base };
    }
    case "number": {
      const checks = checksOf(def);
      const min = checks.find((c) => c.check === "greater_than")?.value as number | undefined, max = checks.find((c) => c.check === "less_than")?.value as number | undefined;
      const whole = WHOLE.includes(String(def.format)) || checks.some((c) => c.check === "number_format" && WHOLE.includes(String(c.format)));
      return { type: whole ? "integer" : "number", ...(min != null ? { minimum: min } : {}), ...(max != null ? { maximum: max } : {}), ...base };
    }
    case "boolean": return { type: "boolean", ...base };
    case "enum": return { type: "string", enum: Object.values(def.entries as Record<string, string>), ...base };
    case "array": {
      const max = checksOf(def).find((c) => c.check === "max_length")?.maximum as number | undefined;
      return { type: "array", items: jsonSchema(def.element as z.ZodType), ...(max ? { maxItems: max } : {}), ...base };
    }
    case "pipe": {
      // A value tidied before it is checked (preprocess) or after (transform): describe the checked side.
      const before = def.in as z.ZodType, after = def.out as z.ZodType;
      const checked = defOf(before).type === "transform" ? after : defOf(after).type === "transform" ? before : null;
      return checked ? { ...jsonSchema(checked), ...base } : { ...base };
    }
    case "object": {
      const shape = (t as z.ZodObject).shape as Record<string, z.ZodType>;
      const required = Object.entries(shape).filter(([, v]) => !v.isOptional()).map(([k]) => k);
      return { type: "object", properties: Object.fromEntries(Object.entries(shape).map(([k, v]) => [k, jsonSchema(v)])), ...(required.length ? { required } : {}), additionalProperties: false, ...base };
    }
    default: return { ...base };
  }
}

/** A field's description, wherever in its chain it was written (`.describe("…").optional()` or `.optional().describe("…")`). */
export const describedAs = (t: z.ZodType) => jsonSchema(t).description as string | undefined;
