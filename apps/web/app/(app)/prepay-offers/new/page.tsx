"use client";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth";
import { useLeave } from "@/lib/back";
import { PageHead } from "@/components/ui";
import { OfferForm } from "@/components/prepay-offers";

/** A new prepay offer; once saved, its page picks who gets it. */
export default function NewPrepayOfferPage() {
  const { can } = useAuth();
  const router = useRouter();
  const leave = useLeave();
  if (!can("manager", "customers")) return <><PageHead title="New Prepay Offer" /><p className="muted">Prepay offers need Customers &amp; billing access.</p></>;
  return (
    <>
      <PageHead title="New Prepay Offer" sub="Set it up here. On the next page you'll pick who gets it (by tag or package) and see each one's price before it goes." />
      <OfferForm offer={null} onDone={(o) => router.replace(`/prepay-offers/${o.id}`)} onCancel={() => leave("/prepay-offers")} />
    </>
  );
}
