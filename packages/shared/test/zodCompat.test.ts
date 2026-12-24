import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_INVOICE_LAYOUT, customerChangeSchema, estimateLayoutSchema, invoiceLayoutSchema, leftOut, missingOr, partialOf,
  propertyChangeSchema, z, zodMessage,
} from "../src";

/** The first refusal a schema gives for a value, as "field: sentence". */
const said = (schema: z.ZodType, value: unknown) => {
  const r = schema.safeParse(value);
  return r.success ? "ok" : r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`.replace(/^: /, "")).join(" | ");
};

describe("the form checks keep the behaviour Crewdesk was built on", () => {
  it("words a refusal the way it always has", () => {
    expect(said(z.object({ name: z.string() }), {})).toBe("name: Required");
    expect(said(z.string(), 5)).toBe("Expected string, received number");
    expect(said(z.object({}), null)).toBe("Expected object, received null");
    expect(said(z.array(z.string()), "a")).toBe("Expected array, received string");
    expect(said(z.string().min(1), "")).toBe("String must contain at least 1 character(s)");
    expect(said(z.string().max(2), "abc")).toBe("String must contain at most 2 character(s)");
    expect(said(z.string().length(2), "abc")).toBe("String must contain exactly 2 character(s)");
    expect(said(z.number().min(0), -1)).toBe("Number must be greater than or equal to 0");
    expect(said(z.number().max(5), 6)).toBe("Number must be less than or equal to 5");
    expect(said(z.number().positive(), 0)).toBe("Number must be greater than 0");
    expect(said(z.number().int(), 1.5)).toBe("Expected integer, received float");
    expect(said(z.number().multipleOf(5), 3)).toBe("Number must be a multiple of 5");
    expect(said(z.coerce.number(), "abc")).toBe("Expected number, received nan");
    expect(said(z.array(z.string()).min(1), [])).toBe("Array must contain at least 1 element(s)");
    expect(said(z.array(z.string()).max(1), ["a", "b"])).toBe("Array must contain at most 1 element(s)");
    expect(said(z.enum(["a", "b"]), "c")).toBe("Invalid enum value. Expected 'a' | 'b', received 'c'");
    expect(said(z.enum(["a", "b"]), undefined)).toBe("Required");
    expect(said(z.literal("a"), "c")).toBe('Invalid literal value, expected "a"');
    expect(said(z.string().email(), "nope")).toBe("Invalid email");
    expect(said(z.string().url(), "nope")).toBe("Invalid url");
    expect(said(z.string().guid(), "nope")).toBe("Invalid uuid");
    expect(said(z.string().datetime(), "nope")).toBe("Invalid datetime");
    expect(said(z.string().regex(/^a/), "b")).toBe("Invalid");
    expect(said(z.string().startsWith("a"), "b")).toBe('Invalid input: must start with "a"');
    expect(said(z.object({ a: z.string() }).strict(), { a: "x", b: 1, c: 2 })).toBe("Unrecognized key(s) in object: 'b', 'c'");
    expect(said(z.union([z.string(), z.number()]), true)).toBe("Invalid input");
    expect(said(z.discriminatedUnion("t", [z.object({ t: z.literal("a") }), z.object({ t: z.literal("b") })]), { t: "c" })).toBe("t: Invalid discriminator value. Expected 'a' | 'b'");
    expect(said(z.string().refine(() => false), "x")).toBe("Invalid input");
    expect(said(z.coerce.date(), "nope")).toBe("Invalid date");
    expect(said(z.record(z.string().regex(/^[a-z]+$/), z.number()), { "Bad Key": 1 })).toBe("Bad Key: Invalid");
    // A message a schema gives itself always wins.
    expect(said(z.string().min(1, "Name the truck"), "")).toBe("Name the truck");
    expect(zodMessage({ code: "custom", input: 1 } as never)).toBe("Invalid input");
  });

  it("missingOr: one message for a field left out, one for the wrong kind of value, the field's own for the rest", () => {
    const id = z.string(missingOr({ required: "Pick the customer", invalid: "Pick a customer from the list" })).guid({ message: "That isn't a customer" });
    expect(said(id, undefined)).toBe("Pick the customer");
    expect(said(id, 5)).toBe("Pick a customer from the list");
    expect(said(id, "abc")).toBe("That isn't a customer");
    const amount = z.coerce.number(missingOr({ invalid: "Type the amount" })).min(0, "An amount can't be negative");
    expect(said(amount, "abc")).toBe("Type the amount");
    expect(said(amount, -1)).toBe("An amount can't be negative");
    expect(said(z.string(missingOr({ required: "Give every round a start date" })), 5)).toBe("Expected string, received number");
  });

  it("a partial update changes only what was sent: nothing left out is filled in", () => {
    const base = z.object({ a: z.string().default("A"), b: z.number().int().default(5), c: z.boolean().catch(false), d: z.array(z.string()).default([]), e: z.string().nullable().default(null) });
    expect(base.parse({})).toEqual({ a: "A", b: 5, c: false, d: [], e: null });
    expect(partialOf(base).parse({})).toEqual({});
    expect(partialOf(base).parse({ b: 7 })).toEqual({ b: 7 });
    expect(partialOf(base).parse({ e: null })).toEqual({ e: null });
    expect(JSON.stringify(partialOf(base).parse({ a: undefined, c: undefined }))).toBe("{}");
    expect(said(partialOf(base), { b: "x" })).toBe("b: Expected number, received string");
    expect(said(partialOf(base).strict(), { zzz: 1 })).toBe("Unrecognized key(s) in object: 'zzz'");
    expect(z.object({ a: leftOut(z.string().default("A")) }).parse({})).toEqual({});
    // The schemas the customer's and property's pages save one detail with.
    expect(customerChangeSchema.parse({ phone: "405-555-0100" })).toEqual({ phone: "(405) 555-0100" });
    expect(propertyChangeSchema.parse({ city: "Norman" })).toEqual({ city: "Norman" });
    expect(said(customerChangeSchema, {})).toBe("Nothing was changed");
  });

  it("an object that fills itself in still does, and a layout left out is the default one", () => {
    const layout = estimateLayoutSchema.parse({});
    expect(layout.logo).toEqual({ show: true, place: "left", size: "normal" });
    expect(layout.header.amount).toBe("total");
    expect(z.object({ layout: invoiceLayoutSchema }).parse({})).toEqual({ layout: DEFAULT_INVOICE_LAYOUT });
  });

  it("ids are any 8-4-4-4-12 id, upper or lower case, as before", () => {
    const id = z.string().guid();
    for (const ok of ["a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11", "A0EEBC99-9C0B-4EF8-BB6D-6BB9BD380A11", "11111111-1111-1111-1111-111111111111", "00000000-0000-0000-0000-000000000000"]) expect(said(id, ok)).toBe("ok");
    for (const bad of ["", "abc", "a0eebc99-9c0b-4ef8-bb6d", "a0eebc999c0b4ef8bb6d6bb9bd380a11"]) expect(said(id, bad)).toBe("Invalid uuid");
  });
});

/**
 * zod 4 quietly changed what a few everyday spellings do. These would still compile, or behave differently
 * without failing a test, so the schemas are kept off them:
 *  - `.partial()` fills in every default (use `partialOf`);
 *  - `.default({})` hands back `{}` as written instead of filling the object in (use `.prefault({})`);
 *  - `.uuid()` refuses ids that aren't RFC 4122 (use `.guid()`);
 *  - `required_error`, `invalid_type_error` and `errorMap` are ignored (use `missingOr` or `{ error }`);
 *  - a schema file in this package that imports "zod" directly can miss Crewdesk's wording (take `z` from zodCompat).
 */
describe("schemas stay off the spellings zod 4 changed", () => {
  const root = join(__dirname, "..", "..", "..");
  const files = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : /\.tsx?$/.test(name) ? [path] : [];
  });
  const shared = files(join(root, "packages", "shared", "src"));
  const server = files(join(root, "apps", "api", "src")).filter((f) => !f.includes(`${join("src", "db")}`));
  const hits = (list: string[], pattern: RegExp, skip: (file: string) => boolean = () => false) => list.filter((f) => !skip(f)).flatMap((f) =>
    readFileSync(f, "utf8").split("\n").flatMap((line, i) => (pattern.test(line) && !/^\s*(\*|\/\/|\/\*)/.test(line) ? [`${f.slice(root.length + 1)}:${i + 1}`] : [])));
  const compat = (f: string) => f.endsWith("zodCompat.ts");

  it("no plain .partial() on a schema", () => { expect(hits([...shared, ...server], /\.partial\(\)/, compat)).toEqual([]); });
  it("no .default({}) on an object", () => { expect(hits([...shared, ...server], /\.default\(\{\s*\}\)/, compat)).toEqual([]); });
  it("no .uuid() check", () => { expect(hits([...shared, ...server], /\.uuid\(/, compat)).toEqual([]); });
  it("no required_error, invalid_type_error or errorMap", () => { expect(hits([...shared, ...server], /\b(required_error|invalid_type_error|errorMap)\b/, compat)).toEqual([]); });
  it("shared schema files take z from zodCompat", () => { expect(hits(shared, /from "zod"/, compat)).toEqual([]); });
});
