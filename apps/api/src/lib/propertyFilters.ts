import { sql, type SQL } from "drizzle-orm";
import { automationPick, propertyFilterField, type CustomFieldLike, type PropertyFilter } from "@crewdesk/shared";
import { dateOp, inList, list, numOp, textOp, uuidArray } from "./customerList";

const uuid = (v: string) => /^[0-9a-f-]{36}$/i.test(v);

/**
 * One Properties-list filter rule as SQL, over "properties" joined to its bill-to customer as "bill_to"
 * (see the list route). Null when the rule doesn't make sense, so it's skipped.
 */
export function propertyFilterSql(r: PropertyFilter, companyId: string, custom: CustomFieldLike[]): SQL | null {
  const field = propertyFilterField(r.f, custom);
  if (!field) return null;
  const vals = list(r.v);
  const P = sql.raw('"properties"'), B = sql.raw('"bill_to"');
  if (r.f.startsWith("cf:")) {
    const id = r.f.slice(3);
    if (!uuid(id)) return null;
    const x = sql`(${P}."custom" ->> ${id})`;
    switch (field.kind) {
      case "text": return textOp(x, r.op, r.v);
      case "enum": return vals.length ? (r.op === "isnot" ? sql`(${x} is null or not ${inList(x, vals)})` : inList(x, vals)) : null;
      case "bool": return r.op === "yes" ? sql`${x} = 'true'` : sql`coalesce(${x}, 'false') <> 'true'`;
      case "number": return numOp(sql`(case when ${x} ~ '^-?[0-9]+(\\.[0-9]+)?$' then (${x})::numeric end)`, r.op, r.v, r.v2);
      case "date": return dateOp(sql`(case when ${x} ~ '^\\d{4}-\\d{2}-\\d{2}$' then (${x})::date end)`, r.op, r.v, r.v2);
      default: return null;
    }
  }
  const enumOp = (x: SQL) => (vals.length ? (r.op === "isnot" ? sql`(${x} is null or not ${inList(x, vals)})` : inList(x, vals)) : null);
  const tagOp = (x: SQL) => {
    const ids = vals.filter(uuid);
    if (!ids.length) return null;
    if (r.op === "all") return sql`${x} @> ${uuidArray(ids)}`;
    if (r.op === "any") return sql`${x} && ${uuidArray(ids)}`;
    return sql`not (${x} && ${uuidArray(ids)})`;
  };
  switch (r.f) {
    case "address": return textOp(sql`(${P}."street" || ' ' || coalesce(${P}."city", '') || ' ' || coalesce(${P}."zip", ''))`, r.op === "equals" ? "contains" : r.op, r.v);
    case "name": return textOp(sql`${P}."name"`, r.op, r.v);
    case "city": return textOp(sql`${P}."city"`, r.op, r.v);
    case "zip": return textOp(sql`${P}."zip"`, r.op, r.v);
    case "mapCode": return textOp(sql`${P}."map_code"`, r.op, r.v);
    case "status": return enumOp(sql`${P}."status"`);
    case "propertyType": return enumOp(sql`${P}."property_type"`);
    case "tags": return tagOp(sql`${P}."tag_ids"`);
    case "customerTags": return tagOp(sql`coalesce(${B}."tag_ids", '{}'::uuid[])`);
    case "lawn": return numOp(sql`${P}."lawn_sq_ft"`, r.op, r.v, r.v2);
    case "lawnArea": return enumOp(sql`coalesce(${P}."lawn_area", 'whole')`);
    case "truck": {
      if (!vals.length) return null;
      const ids = vals.filter(uuid), none = vals.includes("none");
      const parts = [...(ids.length ? [sql`${P}."preferred_crew_id" in (${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)})`] : []), ...(none ? [sql`${P}."preferred_crew_id" is null`] : [])];
      if (!parts.length) return null;
      const m = sql`(${sql.join(parts, sql` or `)})`;
      return r.op === "isnot" ? sql`not ${m}` : m;
    }
    case "automationOff": {
      const id = automationPick(r.v);
      const existing = sql`array(select a.id from automations a where a.company_id = ${companyId})`;
      const off = id && uuid(id) ? sql`${id}::uuid = any(${P}."automation_off_ids")` : sql`${P}."automation_off_ids" && ${existing}`;
      return r.op === "off" ? off : sql`not (${off})`;
    }
    case "customer": return textOp(sql`(coalesce(${B}."company_name", '') || ' ' || coalesce(${B}."first_name", '') || ' ' || coalesce(${B}."last_name", ''))`, r.op === "equals" ? "contains" : r.op, r.v);
    case "cellPhone": return textOp(sql`${B}."phone"`, r.op === "with" ? "notblank" : "blank", null);
    case "hasBillTo": return r.op === "yes" ? sql`${B}."id" is not null` : sql`${B}."id" is null`;
    default: return null;
  }
}
