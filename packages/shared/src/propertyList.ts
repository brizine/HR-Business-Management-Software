import { z } from "./zodCompat";
import { PROPERTY_TYPES } from "./customers";
import { PROPERTY_TREAT, PROPERTY_TREAT_LABELS } from "./lawnArea";
import { customerFilterSchema, fieldFor, type CustomFieldLike, type FilterField } from "./customerList";

/**
 * The Properties list's filter rules: the same editor, chips and saved views as the Customers list, with the
 * property's own fields and its bill-to customer's. "Assigned truck" gets the company's trucks as options at run time.
 */
export const PROPERTY_FILTER_FIELDS: readonly FilterField[] = [
  { key: "address", label: "Address", group: "Property", kind: "text" },
  { key: "name", label: "Property label", group: "Property", kind: "text" },
  { key: "city", label: "City", group: "Property", kind: "text" },
  { key: "zip", label: "ZIP code", group: "Property", kind: "text" },
  { key: "mapCode", label: "Map Code", group: "Property", kind: "text" },
  { key: "status", label: "Status", group: "Property", kind: "enum", options: [["active", "Active"], ["lead", "Lead"], ["cancelled", "Inactive"]] },
  { key: "propertyType", label: "Property type", group: "Property", kind: "enum", options: PROPERTY_TYPES.map((t) => [t, t] as const) },
  { key: "tags", label: "Property tags", group: "Property", kind: "tags" },
  { key: "lawn", label: "Lawn size (sq ft)", group: "Property", kind: "number" },
  { key: "lawnArea", label: "Where to treat", group: "Property", kind: "enum", options: PROPERTY_TREAT.map((t) => [t, PROPERTY_TREAT_LABELS[t]] as const) },
  { key: "truck", label: "Assigned truck", group: "Service", kind: "enum", options: [["none", "No assigned truck"]] },
  { key: "automationOff", label: "Automation turned off here", group: "Service", kind: "automationHere" },
  { key: "customer", label: "Bill-to customer", group: "Bill-to customer", kind: "text" },
  { key: "customerTags", label: "Bill-to customer's tags", group: "Bill-to customer", kind: "tags" },
  { key: "cellPhone", label: "Bill-to customer's cell phone", group: "Bill-to customer", kind: "has" },
  { key: "hasBillTo", label: "Has a bill-to customer", group: "Bill-to customer", kind: "bool" },
];

/** The fields with the company's trucks filled in under "Assigned truck". */
export const propertyFilterFields = (trucks: { id: string; name: string }[]): FilterField[] =>
  PROPERTY_FILTER_FIELDS.map((f) => (f.key === "truck" ? { ...f, options: [...trucks.map((t) => [t.id, t.name] as const), ["none", "No assigned truck"] as const] } : f));

export const propertyFilterField = (key: string, custom: CustomFieldLike[] = [], trucks: { id: string; name: string }[] = []): FilterField | undefined =>
  fieldFor(key, propertyFilterFields(trucks), custom);

export const propertyFiltersSchema = z.array(customerFilterSchema).max(20);
export type PropertyFilter = z.infer<typeof customerFilterSchema>;

export function parsePropertyFilters(raw: unknown): PropertyFilter[] {
  if (typeof raw !== "string" || !raw.trim()) return [];
  try {
    const r = propertyFiltersSchema.safeParse(JSON.parse(raw));
    return r.success ? r.data : [];
  } catch {
    return [];
  }
}

export const PROPERTY_PAGE_SIZES = [25, 50, 100, 250] as const;
