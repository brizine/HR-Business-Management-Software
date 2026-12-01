"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAuth } from "@/lib/auth";

export function SettingsTabs() {
  const path = usePathname();
  const { me, can } = useAuth();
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
      {(me?.user.role === "owner" || me?.access?.claude || me?.access?.managesPermissions) && tab("/settings/claude", "Claude")}
      {can("admin") && tab("/settings/api", "API")}
      {can("admin", "customers") && tab("/settings/customers", "Customers & Billing")}
      {can("admin", "customers") && tab("/invoice-layout", "Invoice Layout")}
      {can("manager", "customers") && tab("/map-codes", "Map Codes")}
      {can("admin") && tab("/custom-fields", "Custom Fields")}
      {can("admin", "payroll") && tab("/settings/integrations", "Integrations")}
    </div>
  );
}
