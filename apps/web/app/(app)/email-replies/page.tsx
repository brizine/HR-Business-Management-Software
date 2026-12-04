"use client";
import Link from "next/link";
import { PageHead } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { EmailInbox } from "@/components/email-replies";

/** What's sent and the templates live under Resources → Templates; they're a click away from here, as on Text. */
const TABS = [
  ["inbox", "Inbox", "/email-replies"],
  ["history", "Sent by Crewdesk", "/templates?tab=history"],
  ["templates", "Email Templates", "/templates?tab=email"],
] as const;

/**
 * Resources → Email, laid out like Text: every customer's emails gathered into conversations (theirs and the answers
 * sent from Crewdesk), with unread marks and search. Emails Crewdesk couldn't place wait under Needs a customer.
 */
export default function Emails() {
  const { can } = useAuth();
  return (
    <div className="hw txt" data-lkeep="">
      <PageHead title="Email" />
      <nav className="hw-pills" aria-label="Email">
        {TABS.map(([k, label, href]) => <Link key={k} href={href} className={k === "inbox" ? "active" : ""} aria-current={k === "inbox" ? "page" : undefined}>{label}</Link>)}
      </nav>
      {can("manager", "customers") ? <EmailInbox /> : <p className="muted">Only Customers &amp; billing managers can see customers&apos; emails.</p>}
    </div>
  );
}
