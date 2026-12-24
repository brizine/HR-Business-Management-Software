import { z } from "zod";

/**
 * Crewdesk's own settings for zod 4, and the few places where zod 4 behaves differently from zod 3 and
 * Crewdesk keeps the earlier behaviour.
 *
 *  - The sentences people see when a form is refused ("Required", "String must contain at most 80
 *    character(s)") stay the ones zod 3 wrote; zod 4's own read "Too big: expected string to have <=80
 *    characters".
 *  - `partialOf` and `leftOut`: a field left out of a partial update stays left out. Under zod 4 a plain
 *    `.partial()` fills in every default, which would overwrite what is saved.
 *  - `missingOr`: the old `required_error` / `invalid_type_error` pair.
 *
 * Every schema file in this package takes `z` from here, so these settings are in force wherever a schema
 * is built, however the file was reached.
 *
 * Elsewhere in the schemas: ids use `.guid()` (any 8-4-4-4-12 hex id, as before) rather than zod 4's
 * stricter `.uuid()`; an object that fills itself in from `{}` uses `.prefault({})`, because zod 4's
 * `.default()` hands back the default as written instead of running it through the schema.
 */

export { z };

type Raw = z.core.$ZodRawIssue & Record<string, unknown>;

/** What zod 3 called the kind of value it was handed. */
function kindOf(v: unknown): string {
  switch (typeof v) {
    case "undefined": return "undefined";
    case "string": return "string";
    case "number": return Number.isNaN(v) ? "nan" : "number";
    case "boolean": return "boolean";
    case "function": return "function";
    case "bigint": return "bigint";
    case "symbol": return "symbol";
    case "object":
      if (Array.isArray(v)) return "array";
      if (v === null) return "null";
      if (typeof (v as { then?: unknown }).then === "function" && typeof (v as { catch?: unknown }).catch === "function") return "promise";
      if (v instanceof Map) return "map";
      if (v instanceof Set) return "set";
      if (v instanceof Date) return "date";
      return "object";
    default: return "unknown";
  }
}
const quoted = (values: readonly unknown[], sep = " | ") => values.map((v) => (typeof v === "string" ? `'${v}'` : String(v))).join(sep);
const EXPECTED: Record<string, string> = { int: "integer", record: "object", tuple: "array", file: "object" };
const FORMAT: Record<string, string> = { guid: "uuid", uuidv4: "uuid", uuidv6: "uuid", uuidv7: "uuid", ipv4: "ip", ipv6: "ip", cidrv4: "cidr", cidrv6: "cidr" };
const typeOf = (iss: Raw) => (iss.inst as { _zod?: { def?: { type?: string } } } | undefined)?._zod?.def?.type;

/** The sentence for a refused value, worded as Crewdesk has always worded it. */
export function zodMessage(issue: z.core.$ZodRawIssue): string {
  const iss = issue as Raw;
  switch (iss.code) {
    case "invalid_type": {
      if (iss.input === undefined) return "Required";
      if (iss.expected === "date" && iss.input instanceof Date) return "Invalid date";
      if (iss.expected === "int") return `Expected integer, received ${typeof iss.input === "number" ? "float" : kindOf(iss.input)}`;
      if (iss.expected === "number" && typeof iss.input === "number" && !Number.isNaN(iss.input) && !Number.isFinite(iss.input)) return "Number must be finite";
      return `Expected ${EXPECTED[String(iss.expected)] ?? String(iss.expected)}, received ${kindOf(iss.input)}`;
    }
    case "invalid_value": {
      const values = (iss.values as unknown[]) ?? [];
      if (typeOf(iss) === "literal") return `Invalid literal value, expected ${JSON.stringify(values.length === 1 ? values[0] : values)}`;
      if (iss.input === undefined) return "Required";
      if (typeof iss.input !== "string") return `Expected ${quoted(values)}, received ${kindOf(iss.input)}`;
      return `Invalid enum value. Expected ${quoted(values)}, received '${iss.input}'`;
    }
    case "unrecognized_keys": return `Unrecognized key(s) in object: ${quoted((iss.keys as string[]) ?? [], ", ")}`;
    case "invalid_format":
      if (iss.format === "starts_with") return `Invalid input: must start with "${String(iss.prefix)}"`;
      if (iss.format === "ends_with") return `Invalid input: must end with "${String(iss.suffix)}"`;
      if (iss.format === "includes") return `Invalid input: must include "${String(iss.includes)}"`;
      if (iss.format === "regex") return "Invalid";
      return `Invalid ${FORMAT[String(iss.format)] ?? String(iss.format)}`;
    case "too_small": {
      const o = iss.origin, n = iss.minimum as number | bigint;
      if (o === "array" || o === "set") return `Array must contain ${iss.exact ? "exactly" : iss.inclusive ? "at least" : "more than"} ${n} element(s)`;
      if (o === "string") return `String must contain ${iss.exact ? "exactly" : iss.inclusive ? "at least" : "over"} ${n} character(s)`;
      if (o === "number" || o === "int" || o === "bigint") return `Number must be ${iss.exact ? "exactly equal to " : iss.inclusive ? "greater than or equal to " : "greater than "}${n}`;
      if (o === "date") return `Date must be ${iss.exact ? "exactly equal to " : iss.inclusive ? "greater than or equal to " : "greater than "}${new Date(Number(n))}`;
      return "Invalid input";
    }
    case "too_big": {
      const o = iss.origin, n = iss.maximum as number | bigint;
      if (o === "array" || o === "set") return `Array must contain ${iss.exact ? "exactly" : iss.inclusive ? "at most" : "less than"} ${n} element(s)`;
      if (o === "string") return `String must contain ${iss.exact ? "exactly" : iss.inclusive ? "at most" : "under"} ${n} character(s)`;
      if (o === "number" || o === "int") return `Number must be ${iss.exact ? "exactly" : iss.inclusive ? "less than or equal to" : "less than"} ${n}`;
      if (o === "bigint") return `BigInt must be ${iss.exact ? "exactly" : iss.inclusive ? "less than or equal to" : "less than"} ${n}`;
      if (o === "date") return `Date must be ${iss.exact ? "exactly" : iss.inclusive ? "smaller than or equal to" : "smaller than"} ${new Date(Number(n))}`;
      return "Invalid input";
    }
    case "not_multiple_of": return `Number must be a multiple of ${String(iss.divisor)}`;
    case "invalid_union": {
      const options = iss.options as unknown[] | undefined;
      return Array.isArray(options) && options.length ? `Invalid discriminator value. Expected ${quoted(options)}` : "Invalid input";
    }
    case "invalid_key": {
      // A record's key that its key rule refuses: zod 3 reported the key rule's own sentence.
      const inner = (iss.issues as { message?: string }[] | undefined)?.[0]?.message;
      return inner || "Invalid input";
    }
    default: return "Invalid input";
  }
}

/**
 * The phone app runs on Hermes: there zod checks with its ordinary code rather than code it writes for itself
 * at run time (the two give the same answers; this one does not depend on the engine's `new Function`).
 */
const onPhone = typeof navigator !== "undefined" && (navigator as { product?: string }).product === "ReactNative";
z.config({ customError: zodMessage, ...(onPhone ? { jitless: true } : {}) });

/**
 * One message when a field is left out and one when it holds the wrong kind of value (zod 3's
 * `required_error` and `invalid_type_error`). Anything else the field refuses keeps its own message.
 */
export function missingOr(o: { required?: string; invalid?: string }) {
  return { error: (iss: z.core.$ZodRawIssue) => (iss.input === undefined ? o.required : iss.code === "invalid_type" ? o.invalid : undefined) };
}

/**
 * Optional the way zod 3 meant it: a value left out stays left out. zod 4's own `.optional()` hands a missing
 * value on to the field, so a field with a default fills itself in.
 */
export function leftOut<T extends z.ZodType>(field: T): z.ZodOptional<T> {
  return z.preprocess((v) => v, field).optional() as unknown as z.ZodOptional<T>;
}

/**
 * `.partial()` for updates that change only what was sent: every field may be left out, and one that is left
 * out stays out of the result (no defaults filled in).
 */
export function partialOf<S extends z.core.$ZodShape, C extends z.core.$ZodObjectConfig>(schema: z.ZodObject<S, C>): z.ZodObject<{ [K in keyof S]: z.ZodOptional<S[K]> }, C> {
  const shape: Record<string, z.ZodType> = {};
  for (const [key, field] of Object.entries(schema.shape)) shape[key] = leftOut(field as z.ZodType);
  return schema.extend(shape) as unknown as z.ZodObject<{ [K in keyof S]: z.ZodOptional<S[K]> }, C>;
}
