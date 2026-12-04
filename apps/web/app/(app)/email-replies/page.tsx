"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { PageHead } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { EmailRepliesList } from "@/components/email-replies";

/**
 * Emails from customers that Crewdesk couldn't put on a timeline by itself (nobody, or more than one customer, has
 * the sender's address): the office picks the customer or sets the email aside. Other tabs show everything received.
 */
export default function EmailReplies() {
  const params = useSearchParams();
  const { can } = useAuth();
  return (
    <>
      <PageHead title="Emails from customers" sub={<>Replies to the emails Crewdesk sends land on the customer&apos;s timeline. The ones here need a customer picked first. Set up under <Link href="/settings/integrations#email-replies">Settings → Integrations</Link>.</>} />
      {can("manager", "customers") ? <EmailRepliesList open={params.get("open")} /> : <p className="muted">Only Customers &amp; billing managers can see customers&apos; emails.</p>}
    </>
  );
}
