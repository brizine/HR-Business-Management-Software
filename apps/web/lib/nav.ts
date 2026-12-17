import type { PermissionArea, Role } from "@crewdesk/shared";

/**
 * The app's menus, laid out like Homeworks: a top bar on every page, and a left menu of icon groups
 * for the side you're on (Operations or Team). Each group pops out its pages; when the menu is
 * expanded, each heading opens and closes its pages (like Homeworks).
 */
export type Side = "operations" | "team";
export const SIDES: { key: Side; label: string }[] = [{ key: "operations", label: "Operations" }, { key: "team", label: "Team" }];

/** `gate: "chemical"`: only admins and the people they add to Chemical Tracking see it. */
/** `badge`: a small tag after the label (the second dispatch board is marked Beta, as in Homeworks). */
/** `also`: pages under this item without a menu entry of their own (it stays highlighted on them). */
/** `pin`: a saved view this person pinned to their own menu (it sits under the page it belongs to). */
/** `anyArea`: shown to someone with the role in any one of these areas (in place of `area`). */
export type NavItem = { href: string; label: string; min?: Role; area?: PermissionArea; anyArea?: PermissionArea[]; gate?: "chemical" | "texting" | "sprayOriginal"; badge?: string; also?: string[]; pin?: boolean };
export type NavGroup = { key: string; label: string; icon: string; items: NavItem[] };

export const NAV: Record<Side, NavGroup[]> = {
  operations: [
    { key: "myday", label: "My Day", icon: "dashboard", items: [{ href: "/my-day", label: "My Day", min: "manager", area: "customers" }] },
    // Right after My Day, as in Homeworks.
    { key: "kpi", label: "KPI Cockpit", icon: "gauge", items: [{ href: "/kpi", label: "KPI Cockpit", min: "manager", area: "customers" }] },
    {
      key: "customers", label: "Customers", icon: "customers",
      items: [
        { href: "/customers", label: "Customers", min: "manager", area: "customers" },
        { href: "/properties", label: "Properties", min: "manager", area: "customers" },
      ],
    },
    {
      key: "schedule", label: "Schedule", icon: "calendar",
      items: [
        { href: "/calendar", label: "Calendar" },
        // Two dispatch boards for now: the one from the Crewdesk plan and a copy of Homeworks' beta board. One will be kept.
        { href: "/dispatch", label: "Dispatch", min: "manager", area: "customers" },
        { href: "/dispatch-beta", label: "New Dispatch", badge: "Beta", min: "manager", area: "customers" },
        { href: "/visits", label: "Work Orders" },
        { href: "/waitlist", label: "Waiting List", min: "manager", area: "customers" },
        // The office's end-of-day check: what wasn't done, times that look wrong, what isn't invoiced.
        { href: "/close-out", label: "Close Out Day", min: "manager", area: "customers" },
        // What techs send the office from a stop in the phone app.
        { href: "/field-notes", label: "Notes from the Field", min: "manager", area: "customers" },
        { href: "/todos", label: "To-dos" },
      ],
    },
    {
      key: "billing", label: "Billing", icon: "billing",
      items: [
        { href: "/invoices", label: "Invoices", min: "manager", area: "customers" },
        { href: "/payments", label: "Payments", min: "manager", area: "customers" },
        { href: "/level-billing", label: "Level Billing", min: "manager", area: "customers" },
        { href: "/estimates", label: "Estimates", min: "manager", area: "customers" },
        { href: "/prepay-offers", label: "Prepay Offers", min: "manager", area: "customers" },
        { href: "/sales-tax", label: "Sales Tax Report", min: "manager", area: "customers" },
      ],
    },
    {
      // Like Homeworks' Resources: the lists the rest of the app draws on.
      key: "resources", label: "Resources", icon: "layers",
      items: [
        { href: "/price-list", label: "Products & Services", min: "manager", area: "customers" },
        { href: "/chemical-tracking", label: "Chemical Tracking", gate: "chemical" },
        { href: "/custom-fields", label: "Custom Fields", min: "admin" },
        { href: "/settings/lists/tags", label: "Tags", min: "admin", area: "customers" },
        { href: "/map-codes", label: "Map Codes", min: "manager", area: "customers" },
        // What Crewdesk says to customers, and when. These were the Marketing group (as in Homeworks).
        // Estimate Templates, Estimate Layouts and Invoice Layout are tabs of Templates.
        { href: "/templates", label: "Templates", min: "manager", area: "customers", also: ["/estimate-templates", "/estimate-layouts", "/invoice-layout"] },
        { href: "/automations", label: "Automations", min: "manager", area: "customers" },
        { href: "/docs", label: "Documents", min: "manager", area: "customers" },
        { href: "/visit-forms", label: "Visit Forms", min: "manager", area: "customers" },
        // Customers & billing managers, and anyone picked to answer texts.
        { href: "/texts", label: "Text", gate: "texting" },
        // Customers' emails and the answers sent from Crewdesk, a conversation per customer.
        { href: "/email-replies", label: "Email", min: "manager", area: "customers" },
      ],
    },
    {
      key: "field", label: "Field", icon: "field",
      items: [
        { href: "/measure", label: "Property Measure" },
        { href: "/spray-mix", label: "Spray Mix Calculator" },
        // The calculator as it was (its own sheets): the owner and people ticked on the Permissions page.
        { href: "/spray-mix/original", label: "Original Spray Mix Calculator", gate: "sprayOriginal" },
        { href: "/product-labels", label: "Product Labels" },
      ],
    },
    {
      key: "fleet", label: "Fleet", icon: "truck",
      items: [
        { href: "/fleet", label: "Assets" },
        { href: "/work-orders", label: "Repair Orders" },
        { href: "/inspections", label: "Inspections" },
      ],
    },
    { key: "reports", label: "Reports", icon: "reports", items: [{ href: "/reports/operations", label: "Operations Reports", min: "manager", anyArea: ["customers", "fleet"] }] },
    // The company's public website: the requests it sends in, its open / waiting-list switch and the facts it shows.
    { key: "marketing", label: "Marketing", icon: "megaphone", items: [{ href: "/marketing", label: "Website", min: "manager", area: "customers" }, { href: "/marketing/reviews", label: "Reminders & Reviews", min: "manager", area: "customers" }, { href: "/marketing/offers", label: "Portal Offers", min: "manager", area: "customers" }] },
  ],
  team: [
    { key: "dashboard", label: "Dashboard", icon: "dashboard", items: [{ href: "/dashboard", label: "Dashboard", min: "manager", area: "dashboard" }] },
    {
      key: "people", label: "People", icon: "people",
      items: [
        { href: "/people", label: "Team" },
        { href: "/schedule", label: "Shifts" },
        { href: "/crews", label: "Trucks & Crews", min: "manager", area: "customers" },
        { href: "/time", label: "Time Clock" },
        { href: "/attendance", label: "Attendance" },
        { href: "/time-off", label: "Time Off" },
        { href: "/reviews", label: "Reviews & Discipline" },
        { href: "/training", label: "Training" },
        { href: "/documents", label: "Documents" },
        { href: "/onboarding", label: "Onboarding" },
        { href: "/hiring", label: "Hiring", min: "manager", area: "hiring" },
      ],
    },
    {
      key: "pay", label: "Pay", icon: "pay",
      items: [
        { href: "/payroll", label: "Payroll", min: "admin", area: "payroll" },
        // Opens Bigcapital in a new tab once it's connected; until then, the Integrations settings.
        { href: "/accounting", label: "Accounting", min: "admin", area: "payroll" },
        { href: "/tax-forms", label: "Pay & Tax Forms" },
      ],
    },
    { key: "reports", label: "Reports", icon: "reports", items: [{ href: "/reports/team", label: "Team Reports", min: "manager" }] },
  ],
};

/** Pages that belong to a side without a menu item of their own. */
const EXTRA: Record<Side, string[]> = { operations: [], team: ["/pay-periods"] };

export const pathMatches = (path: string, href: string) => path === href || path.startsWith(`${href}/`);
/** A menu item is the current page's: its own page, or one of the pages under it. */
export const itemMatches = (path: string, i: NavItem) => pathMatches(path, i.href) || !!i.also?.some((h) => pathMatches(path, h));

/** Which side a page belongs to (null for shared pages such as Notifications, Wiki, Help and Settings). */
export function sideOf(path: string): Side | null {
  for (const side of ["operations", "team"] as Side[]) {
    if (NAV[side].some((g) => g.items.some((i) => itemMatches(path, i))) || EXTRA[side].some((h) => pathMatches(path, h))) return side;
  }
  return null;
}

/** The "+ New" menu, grouped; each opens the page with its add form showing. */
export type NewItem = { label: string; href: string; icon?: string; min?: Role; area?: PermissionArea };
export const NEW_MENU: { group: string; items: NewItem[] }[] = [
  {
    group: "Team & Resources",
    items: [
      { label: "Employee", href: "/people?new=1", icon: "user", min: "admin", area: "people" },
      { label: "Time Off Request", href: "/time-off?new=1", icon: "calendar" },
      { label: "Product & Service", href: "/price-list?new=1", icon: "billing", min: "admin", area: "customers" },
      { label: "Equipment", href: "/fleet?new=1", icon: "truck", min: "manager", area: "fleet" },
    ],
  },
  {
    group: "Finance",
    items: [
      { label: "Invoice", href: "/invoices/new", icon: "billing", min: "manager", area: "customers" },
      { label: "Estimate", href: "/estimates/new", icon: "billing", min: "manager", area: "customers" },
      { label: "Payment", href: "/payments?new=1", icon: "billing", min: "manager", area: "customers" },
    ],
  },
  {
    group: "Events",
    items: [
      { label: "Work Order", href: "/visits/new", icon: "clipboard", min: "manager", area: "customers" },
      { label: "To-do", href: "/todos?new=1", icon: "todo" },
      { label: "Repair Order", href: "/work-orders?new=1", icon: "settings" },
    ],
  },
  {
    group: "Customer",
    items: [
      { label: "Customer", href: "/customers?new=1", icon: "user", min: "manager", area: "customers" },
      { label: "Lead", href: "/customers?new=lead", icon: "user", min: "manager", area: "customers" },
      { label: "Property", href: "/properties?new=1", icon: "property", min: "manager", area: "customers" },
    ],
  },
];
