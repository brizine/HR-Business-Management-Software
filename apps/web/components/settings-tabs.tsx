"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAuth } from "@/lib/auth";
import { useIntegrationSections } from "@/lib/integration-sections";
import { LIST_TABS, isListsPage, useListSections } from "@/lib/lists-sections";
import { useCanSeeDefaults } from "@/lib/defaults-access";

export function SettingsTabs() {
  const path = usePathname();
  const { me, can } = useAuth();
  const integrations = useIntegrationSections();
  const lists = useListSections();
  const canDefaults = useCanSeeDefaults();
  const firstList = LIST_TABS.find((t) => lists[t.key]);
  const tab = (href: string, label: string, on = path === href) => (
    <Link href={href} className={`btn ${on ? "primary" : ""}`}>{label}</Link>
  );
  return (
    <div className="settings-tabs">
      {tab("/settings/profile", "My Info")}
      {tab("/settings/security", "Security")}
      {tab("/settings/notifications", "Notifications")}
      {tab("/settings/company-info", "Company Info")}
      {/* Every company-wide default in one place: anyone who manages one of its areas sees it; who can change each is set per setting. */}
      {canDefaults && tab("/settings/defaults", "Company Defaults")}
      {can("owner", "company") && tab("/settings/company", "Layout Editor")}
      {(me?.user.role === "owner" || me?.access?.managesPermissions) && tab("/settings/permissions", "Permissions")}
      {/* Drop-down lists, tags, Map Codes and custom fields: the first part this person can use, lit on any of them. */}
      {firstList && tab(firstList.href, "Lists & Fields", isListsPage(path))}
      {/* Accounting, Stripe, texting, email replies, Claude and the API: shown to anyone who can use one of them. */}
      {Object.values(integrations).some(Boolean) && tab("/settings/integrations", "Integrations")}
    </div>
  );
}
