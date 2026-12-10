"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAuth } from "@/lib/auth";
import { useIntegrationSections } from "@/lib/integration-sections";

export function SettingsTabs() {
  const path = usePathname();
  const { me, can } = useAuth();
  const integrations = useIntegrationSections();
  const tab = (href: string, label: string) => (
    <Link href={href} className={`btn ${path === href ? "primary" : ""}`}>{label}</Link>
  );
  return (
    <div className="settings-tabs">
      {tab("/settings/profile", "My Info")}
      {tab("/settings/security", "Security")}
      {tab("/settings/notifications", "Notifications")}
      {tab("/settings/company-info", "Company Info")}
      {can("owner", "company") && tab("/settings/company", "Layout Editor")}
      {(me?.user.role === "owner" || me?.access?.managesPermissions) && tab("/settings/permissions", "Permissions")}
      {can("admin", "customers") && tab("/settings/customers", "Customers & Billing")}
      {can("manager", "customers") && tab("/map-codes", "Map Codes")}
      {can("admin") && tab("/custom-fields", "Custom Fields")}
      {/* Accounting, Stripe, texting, email replies, Claude and the API: shown to anyone who can use one of them. */}
      {Object.values(integrations).some(Boolean) && tab("/settings/integrations", "Integrations")}
    </div>
  );
}
