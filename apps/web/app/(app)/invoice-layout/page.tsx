"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { useAuth } from "@/lib/auth";
import { InvoiceBuilder } from "@/components/invoice-builder";
import { SettingsTabs } from "@/components/settings-tabs";
import { TemplatesTabs } from "@/components/templates-tabs";
import { PageHead } from "@/components/ui";

/**
 * The invoice layout builder (admins in Customers & billing): what the invoice shows, what it's called and how it looks.
 * It's a tab of Settings and of Resources → Templates; opened from Templates, it shows Templates' tabs.
 */
function InvoiceLayout() {
  const { can } = useAuth();
  const fromTemplates = useSearchParams().get("from") === "templates";
  return (
    <>
      <PageHead title="Invoice Layout" sub="Click any part of the invoice to change it, drag the middle parts into order, and check the real PDF. Emailed, mailed and downloaded invoices all use it; nothing changes on them until you publish.">
        <Link className="btn" href="/invoices" title="Back to the invoices">Invoices</Link>
      </PageHead>
      {fromTemplates ? <TemplatesTabs current="invoice" /> : <SettingsTabs />}
      {can("admin", "customers") ? <InvoiceBuilder /> : <p className="muted">Only admins in Customers &amp; billing can change the invoice layout.</p>}
    </>
  );
}

export default function InvoiceLayoutPage() {
  return <Suspense><InvoiceLayout /></Suspense>;
}
