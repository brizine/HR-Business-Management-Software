import type { z, ZodTypeAny } from "zod";

/**
 * JSON Schema for the zod definitions the Claude tools and the open API take (the types they use:
 * strings, numbers, booleans, enums, arrays, objects; optional and default), with each field's
 * description. The tools' input schemas and the API reference come from the same definitions as the
 * checks, so they never drift.
 */

export function jsonSchema(t: ZodTypeAny): Record<string, unknown> {
  const def = (t as { _def: { typeName: string; [k: string]: unknown } })._def;
  const base = t.description ? { description: t.description } : {};
  switch (def.typeName) {
    case "ZodOptional": case "ZodNullable": return { ...jsonSchema(def.innerType as ZodTypeAny), ...base };
    case "ZodDefault": return { ...jsonSchema(def.innerType as ZodTypeAny), default: (def.defaultValue as () => unknown)(), ...base };
    case "ZodString": {
      const checks = (def.checks as { kind: string; value?: number; regex?: RegExp }[]) ?? [];
      const max = checks.find((c) => c.kind === "max")?.value, re = checks.find((c) => c.kind === "regex")?.regex;
      return { type: "string", ...(max ? { maxLength: max } : {}), ...(re ? { pattern: re.source } : {}), ...base };
    }
    case "ZodNumber": {
      const checks = (def.checks as { kind: string; value?: number }[]) ?? [];
      const min = checks.find((c) => c.kind === "min")?.value, max = checks.find((c) => c.kind === "max")?.value;
      return { type: checks.some((c) => c.kind === "int") ? "integer" : "number", ...(min != null ? { minimum: min } : {}), ...(max != null ? { maximum: max } : {}), ...base };
    }
    case "ZodBoolean": return { type: "boolean", ...base };
    case "ZodEnum": return { type: "string", enum: def.values as string[], ...base };
    case "ZodArray": {
      const max = (def.maxLength as { value: number } | null)?.value;
      return { type: "array", items: jsonSchema(def.type as ZodTypeAny), ...(max ? { maxItems: max } : {}), ...base };
    }
    case "ZodEffects": return { ...jsonSchema(def.schema as ZodTypeAny), ...base };
    case "ZodObject": {
      const shape = (t as z.AnyZodObject).shape as Record<string, ZodTypeAny>;
      const required = Object.entries(shape).filter(([, v]) => !v.isOptional()).map(([k]) => k);
      return { type: "object", properties: Object.fromEntries(Object.entries(shape).map(([k, v]) => [k, jsonSchema(v)])), ...(required.length ? { required } : {}), additionalProperties: false, ...base };
    }
    default: return { ...base };
  }
}
