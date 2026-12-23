"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { useAction } from "@/lib/hooks";
import { Needs } from "@/components/needs";
import { ErrorBox, PageHead } from "@/components/ui";
import { InvoiceFields, invoiceBody, invoiceFormValue } from "@/components/invoices";

export default function NewInvoicePage() {
  return <Needs area="customers" title="New Invoice"><NewInvoice /></Needs>;
}

/** A new invoice; from a customer's page it starts with that customer (?customerId=…). */
function NewInvoice() {
  const router = useRouter();
  const [value, setValue] = useState(invoiceFormValue());
  const { busy, error, run, setError } = useAction();
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const id = q.get("customerId");
    // From a property's page: that property already picked.
    const propertyId = q.get("propertyId") ?? "";
    if (id) api<any>(`/customers/${id}`).then((c) => setValue((v) => ({ ...v, customer: { id: c.id, name: c.name }, propertyId: propertyId || v.propertyId })), () => {});
  }, []);
  const save = (thenSend: boolean) => {
    const { body, error: problem } = invoiceBody(value);
    if (!body) return setError(problem ?? "Check the invoice");
    run(async () => {
      const inv = await api<{ id: string }>("/invoices", { body });
      router.replace(`/invoices/${inv.id}${thenSend ? "?send=1" : ""}`);
    });
  };
  return (
    <>
      <PageHead title="New Invoice" back="/invoices" />
      <form className="card stack" onSubmit={(e) => { e.preventDefault(); save(true); }}>
        <InvoiceFields value={value} onChange={setValue} fresh />
        <ErrorBox error={error} />
        <div className="row">
          <button className="btn primary" disabled={busy}>Save and send…</button>
          <button type="button" className="btn" disabled={busy} onClick={() => save(false)}>Save as draft</button>
          <Link className="btn" href="/invoices">Cancel</Link>
        </div>
      </form>
    </>
  );
}
