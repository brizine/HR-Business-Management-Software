"use client";
import { useAuth } from "@/lib/auth";
import { PageHead } from "@/components/ui";
import { SettingsTabs } from "@/components/settings-tabs";
import { AccountingCard } from "@/components/accounting";
import { StripeCard } from "@/components/stripe-settings";
import { TextingCard } from "@/components/texting";
import { EmailRepliesCard } from "@/components/email-replies";

/** Integrations: connections to other systems: Bigcapital (accounting), Stripe (online payments), Talkroute (texting) and the mail service (customers' email replies). */
export default function Integrations() {
  const { can, me } = useAuth();
  return (
    <>
      <SettingsTabs />
      <PageHead title="Integrations" sub="Connections to the other systems Crewdesk works with." />
      <h2 style={{ fontSize: 16, margin: "4px 0 8px" }}>Accounting (Bigcapital)</h2>
      <p className="muted" style={{ marginTop: 0 }}>Your books are kept in Bigcapital. Crewdesk sends it customers, invoices and payments as they happen, plus approved payroll and repair order costs.</p>
      {can("admin", "payroll") ? <AccountingCard /> : <p className="muted">Only payroll admins can see accounting.</p>}
      <h2 style={{ fontSize: 16, margin: "20px 0 8px" }}>Online Payments (Stripe)</h2>
      {can("admin", "customers") ? <StripeCard /> : <p className="muted">Only Customers &amp; billing admins can see payment settings.</p>}
      <h2 style={{ fontSize: 16, margin: "20px 0 8px" }}>Texting (Talkroute)</h2>
      {can("manager", "customers") || me?.access?.texting ? <TextingCard /> : <p className="muted">Only Customers &amp; billing managers can see texting.</p>}
      <h2 style={{ fontSize: 16, margin: "20px 0 8px" }}>Email replies (Postmark)</h2>
      {can("manager", "customers") ? <EmailRepliesCard /> : <p className="muted">Only Customers &amp; billing managers can see email replies.</p>}
    </>
  );
}
