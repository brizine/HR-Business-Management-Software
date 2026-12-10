"use client";
import { PageHead } from "@/components/ui";
import { SettingsTabs } from "@/components/settings-tabs";
import { CompanyDefaults } from "@/components/company-defaults";
import { useCanSeeDefaults } from "@/lib/defaults-access";

/** Settings → Company Defaults: every company-wide default in one place (billing, late fees, sending, estimates, cards, scheduling, messages, portal, team). */
export default function CompanyDefaultsPage() {
  const canSee = useCanSeeDefaults();
  return (
    <>
      <PageHead title="Company Defaults" sub="How Crewdesk works for your company unless a customer, property or route says otherwise. Each setting says what a change reaches; Edit opens just that one." />
      <SettingsTabs />
      {canSee ? <CompanyDefaults /> : <p className="muted">Company defaults are for managers and admins.</p>}
    </>
  );
}
