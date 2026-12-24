import { z } from "./zodCompat";
import { APPLICANT_STAGES, ASSET_TYPES, EMPLOYEE_STATUSES, EMPLOYMENT_TYPES, PAY_TYPES, WORK_ORDER_STATUSES } from "./schemas";
import { ROLES } from "./roles";
import { MIX_UNITS } from "./sprayMix";
import { LEAD_SOURCES, PROPERTY_CONTACT_TYPES, PROPERTY_TYPES } from "./customers";

/**
 * Drop-down menus the owner can edit (Settings → Company, and the layout editor's Edit drop-down
 * menus, which shows only the lists on the page being edited).
 *
 * - "list": plain names, fully editable (add, rename, reorder, remove). Job titles and departments
 *   have their own columns; the others are stored in companies.menu_lists.
 * - "labels": choices Crewdesk acts on (e.g. "inactive" locks someone out), so they can't be added
 *   or removed, but how each one reads can be renamed (companies.menu_labels).
 *
 * `pages` are layout page keys (see pageKey in the web app) where the menu appears.
 */
export const MENU_LISTS = [
  { key: "jobTitles", label: "Job Titles", noun: "job title", kind: "list", pages: ["/people", "/people/:id", "/hiring"] },
  { key: "departments", label: "Departments", noun: "department", kind: "list", pages: ["/people", "/people/:id", "/hiring"] },
  { key: "employeeStatus", label: "Employee Status", kind: "labels", values: EMPLOYEE_STATUSES, pages: ["/people", "/people/:id"] },
  { key: "role", label: "Role", kind: "labels", values: ROLES, pages: ["/people", "/people/:id", "/hiring"] },
  { key: "employmentType", label: "Employment Type", kind: "labels", values: EMPLOYMENT_TYPES, pages: ["/people", "/people/:id", "/hiring"] },
  { key: "payType", label: "Pay Type", kind: "labels", values: PAY_TYPES, pages: ["/people", "/people/:id", "/hiring"] },
  { key: "applicantStage", label: "Applicant Stages", kind: "labels", values: APPLICANT_STAGES, pages: ["/hiring"] },
  { key: "documentCategories", label: "Document Categories", noun: "category", kind: "list", defaults: ["general", "tax", "id", "policy", "certification", "contract", "registration", "insurance", "manual"], pages: ["/documents", "/people/:id", "/fleet/:id"] },
  { key: "mixUnits", label: "Spray Mix Measurements", noun: "measurement", kind: "list", defaults: [...MIX_UNITS], pages: ["/spray-mix"] },
  { key: "assetTypes", label: "Asset Types", noun: "asset type", kind: "list", defaults: [...ASSET_TYPES], pages: ["/fleet", "/fleet/:id"] },
  { key: "contactTypes", label: "Contact Types", noun: "contact type", kind: "list", defaults: [...PROPERTY_CONTACT_TYPES], pages: ["/properties/:id"] },
  /** "How they heard about us" on a customer (and a new lead on an estimate); the Customers page filters by it. */
  { key: "leadSources", label: "How They Heard About Us", noun: "source", kind: "list", defaults: [...LEAD_SOURCES], pages: ["/customers", "/customers/:id", "/estimates/new"] },
  /** A property's Property Type (Residential, Commercial, HOA, Rental…), in its Property Info. */
  { key: "propertyTypes", label: "Property Types", noun: "property type", kind: "list", defaults: [...PROPERTY_TYPES], pages: ["/properties", "/properties/:id", "/customers", "/customers/:id"] },
  { key: "assetStatus", label: "Asset Status", kind: "labels", values: ["active", "in_shop", "out_of_service", "retired"], pages: ["/fleet", "/fleet/:id"] },
  { key: "workOrderStatus", label: "Repair Order Status", kind: "labels", values: WORK_ORDER_STATUSES, pages: ["/work-orders", "/fleet/:id"] },
  { key: "workOrderPriority", label: "Repair Order Priority", kind: "labels", values: ["low", "medium", "high", "critical"], pages: ["/work-orders", "/fleet/:id"] },
] as const;

export type MenuKey = (typeof MENU_LISTS)[number]["key"];
/** Lists stored in companies.menu_lists (job titles and departments have their own columns). */
export const STORED_LISTS = ["documentCategories", "mixUnits", "assetTypes", "contactTypes", "leadSources", "propertyTypes"] as const;
export type StoredList = (typeof STORED_LISTS)[number];
export type LabelMenu = Extract<(typeof MENU_LISTS)[number], { kind: "labels" }>["key"];
export const LABEL_MENUS = MENU_LISTS.filter((m) => m.kind === "labels").map((m) => m.key) as LabelMenu[];

/** Fixed choices whose default wording isn't their stored value: an asset taken out of the fleet reads "inactive". */
const DEFAULT_WORDS: Record<string, string> = { retired: "inactive" };
/** How a fixed choice reads by default ("in_progress" → "in progress"). */
export const defaultLabel = (value: string) => DEFAULT_WORDS[value] ?? value.replace(/_/g, " ");

const entry = z.string().trim().min(1).max(80);
export const menuListSchema = z.object({ values: z.array(entry).max(200).transform((l) => [...new Set(l)]) });
export const menuListRenameSchema = z.object({ from: entry, to: entry });
/** value → label; null or "" puts back the default wording. */
export const menuLabelsSchema = z.object({ labels: z.record(z.string(), z.string().trim().max(60).nullable()) });

/** The default stored lists, for companies that haven't edited them. */
export function defaultList(key: StoredList): string[] {
  const m = MENU_LISTS.find((x) => x.key === key)!;
  return "defaults" in m ? [...m.defaults] : [];
}

/** Menus that appear on a layout page. */
export const menusForPage = (page: string) => MENU_LISTS.filter((m) => (m.pages as readonly string[]).includes(page));
