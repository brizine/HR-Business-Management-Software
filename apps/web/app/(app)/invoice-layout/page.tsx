"use client";
import Link from "next/link";
import { useAuth } from "@/lib/auth";
import { InvoiceBuilder } from "@/components/invoice-builder";
import { TemplatesTabs } from "@/components/templates-tabs";
import { PageHead } from "@/components/ui";

/** Resources → Templates → Invoice Layout (admins in Customers & billing): what the invoice shows, what it's called and how it looks. */
export default function InvoiceLayoutPage() {
  const { can } = useAuth();
  return (
    <>
      <PageHead title="Invoice Layout" sub="Click any part of the invoice to change it, drag the middle parts into order, and check the real PDF. Emailed, mailed and downloaded invoices all use it; nothing changes on them until you publish.">
        <Link className="btn" href="/invoices" title="Back to the invoices">Invoices</Link>
      </PageHead>
      <TemplatesTabs current="invoice" />
      {can("admin", "customers") ? <InvoiceBuilder /> : <p className="muted">Only admins in Customers &amp; billing can change the invoice layout.</p>}
    </>
  );
}
