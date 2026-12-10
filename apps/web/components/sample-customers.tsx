"use client";
import { api } from "@/lib/api";
import { useAction, useApi } from "@/lib/hooks";
import { ErrorBox } from "@/components/ui";

/** Company Info → Tools (admins in Customers & billing): load or remove the made-up sample customers used for trying things out. */
export function SampleCustomersTool() {
  const samples = useApi<{ count: number }>("/crm/sample-customers");
  const { busy, error, run } = useAction();
  if (!samples.data) return <ErrorBox error={samples.error} />;
  const count = samples.data.count;
  return (
    <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-start" }} data-sample-customers>
      <div style={{ flex: "1 1 320px" }}>
        <strong>Sample Customers</strong>
        <div className="muted">
          {count ? `${count} sample customers are loaded (tagged Sample). Remove them before real customers move over.`
            : "Load 10 made-up accounts (plus 2 tenants) that cover the tricky cases: paper invoices, a landlord with tenants, a property manager, a PO-number account, an HOA and more. The test company has its own."}
        </div>
        <ErrorBox error={error} />
      </div>
      {count ? (
        <button className="btn danger" disabled={busy} onClick={() => confirm("Remove all sample customers and their properties?") && run(async () => { await api("/crm/sample-customers", { method: "DELETE" }); samples.reload(); })}>Remove sample customers</button>
      ) : (
        <button className="btn" disabled={busy} onClick={() => run(async () => { await api("/crm/sample-customers", { method: "POST" }); samples.reload(); })}>Load sample customers</button>
      )}
    </div>
  );
}
