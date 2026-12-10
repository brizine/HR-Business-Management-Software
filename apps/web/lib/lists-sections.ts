import { useAuth } from "@/lib/auth";

/** The parts of Settings → Lists & Fields, in order, with where each lives. */
export const LIST_TABS = [
  { key: "menus", href: "/settings/lists", label: "Drop-down Lists" },
  { key: "tags", href: "/settings/lists/tags", label: "Tags" },
  { key: "mapCodes", href: "/map-codes", label: "Map Codes" },
  { key: "customFields", href: "/custom-fields", label: "Custom Fields" },
] as const;
export type ListTabKey = (typeof LIST_TABS)[number]["key"];

/**
 * Who sees each part of Lists & Fields (and so who gets its tab: anyone who sees one). The drop-down lists page has
 * the reasons for going inactive (Customers & billing admins), the to-do categories (To-dos managers) and the menus (the owner).
 */
export function useListSections(): Record<ListTabKey, boolean> & { reasons: boolean; dropDowns: boolean; todoCategories: boolean } {
  const { can } = useAuth();
  const reasons = can("admin", "customers");
  const dropDowns = can("owner", "company");
  const todoCategories = can("manager", "todos");
  return { menus: reasons || dropDowns || todoCategories, reasons, dropDowns, todoCategories, tags: can("admin", "customers"), mapCodes: can("manager", "customers"), customFields: can("admin") };
}

/** The pages of Lists & Fields (so its tab is lit on each). */
export const isListsPage = (path: string) => LIST_TABS.some((t) => path === t.href);
