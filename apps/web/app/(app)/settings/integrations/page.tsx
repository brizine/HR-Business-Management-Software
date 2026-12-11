"use client";
import { useIntegrationSections } from "@/lib/integration-sections";
import { useKeepHashInView } from "@/lib/keep-hash";
import { PageHead } from "@/components/ui";
import { SettingsTabs } from "@/components/settings-tabs";
import { AccountingCard } from "@/components/accounting";
import { StripeCard } from "@/components/stripe-settings";
import { TextingCard } from "@/components/texting";
import { EmailRepliesCard } from "@/components/email-replies";
import { ClaudeSettings } from "@/components/claude-settings";
import { ApiSettings } from "@/components/api-settings";

/**
 * Integrations: connections to other systems: Bigcapital (accounting), Stripe (online payments), Talkroute (texting),
 * the mail service (customers' email replies), Claude, and the API for other software. Each section shows to those
 * who can use it.
 */
export default function Integrations() {
  const show = useIntegrationSections();
  useKeepHashInView();
  const h2 = (id: string, title: string, first = false) => <h2 id={id} style={{ fontSize: 16, margin: first ? "4px 0 8px" : "20px 0 8px", scrollMarginTop: 72 }}>{title}</h2>;
  const firstShown = (["accounting", "stripe", "texting", "emailReplies", "claude", "api"] as const).find((k) => show[k]);
  return (
    <>
      <PageHead title="Integrations" sub="Connections to the other systems Crewdesk works with." />
      <SettingsTabs items={[
        { label: "Accounting", target: "accounting" }, { label: "Online Payments", target: "stripe" }, { label: "Texting", target: "texting" },
        { label: "Email Replies", target: "email-replies-section" }, { label: "Claude", target: "claude" }, { label: "API", target: "api" },
      ]} />
      {!firstShown && <p className="muted">Your access doesn&apos;t include any of the connections here.</p>}
      {show.accounting && (
        <>
          {h2("accounting", "Accounting (Bigcapital)", firstShown === "accounting")}
          <p className="muted" style={{ marginTop: 0 }}>Your books are kept in Bigcapital. Crewdesk sends it customers, invoices and payments as they happen, plus approved payroll and repair order costs.</p>
          <AccountingCard />
        </>
      )}
      {show.stripe && <>{h2("stripe", "Online Payments (Stripe)", firstShown === "stripe")}<StripeCard /></>}
      {show.texting && <>{h2("texting", "Texting (Talkroute)", firstShown === "texting")}<TextingCard /></>}
      {show.emailReplies && <>{h2("email-replies-section", "Email replies (Postmark)", firstShown === "emailReplies")}<EmailRepliesCard /></>}
      {show.claude && <>{h2("claude", "Claude", firstShown === "claude")}<ClaudeSettings /></>}
      {show.api && <>{h2("api", "API and Webhooks", firstShown === "api")}<ApiSettings /></>}
    </>
  );
}
