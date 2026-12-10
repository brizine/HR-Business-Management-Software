"use client";
import { useState } from "react";
import Link from "next/link";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useAction, useApi } from "@/lib/hooks";
import { ErrorBox, PageHead } from "@/components/ui";
import { SettingsTabs } from "@/components/settings-tabs";
import { AutoSendCard, EstimateDepositCard, EstimateSettingsCard, LateFeesCard } from "@/components/billing-rules";
import { CardOnFileCard, TwoTechCard } from "@/components/waitlist";

/** Customers & billing settings (admins in Customers & billing): billing, late fees, auto-send, estimates, card on file, two techs, sample customers. */
export default function CustomerSettings() {
  const { can } = useAuth();
  return (
    <>
      <SettingsTabs />
      <PageHead title="Customers & Billing" sub="Invoice numbering and terms, late fees, auto-sending, estimate deposits and reminders, card on file, two techs on one stop and sample customers. Tags and reasons for going inactive are under Lists & Fields." />
      {can("admin", "customers") ? <><BillingCard /><LateFeesCard /><AutoSendCard /><EstimateDepositCard /><EstimateSettingsCard /><CardRule /><TwoTechCard /><SampleCustomersCard /></> : <p className="muted">Only admins in Customers &amp; billing can change these.</p>}
    </>
  );
}

function CardRule() {
  const settings = useApi<{ requireCardOnFile?: boolean }>("/invoices/settings");
  if (!settings.data) return null;
  return <CardOnFileCard value={!!settings.data.requireCardOnFile} onSaved={(v) => settings.setData({ ...settings.data, requireCardOnFile: v })} />;
}

/** Invoice numbering and terms. (The footer and "payable to" are part of the invoice layout.) */
function BillingCard() {
  const saved = useApi<{ nextInvoiceNumber: number; termsDays: number; footer: string; payableTo: string; autoApplyCredits: boolean; taxEnabled: boolean; taxName: string; defaultTaxRate: number }>("/invoices/settings");
  const { busy, error, run } = useAction();
  const [done, setDone] = useState(false);
  const [taxOn, setTaxOn] = useState<boolean | null>(null);
  if (!saved.data) return null;
  const s = saved.data;
  const tax = taxOn ?? s.taxEnabled;
  return (
    <form className="card stack" onChange={() => setDone(false)} onSubmit={(e) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      const body = {
        nextInvoiceNumber: Number(f.get("next")), termsDays: Number(f.get("terms")), footer: s.footer, payableTo: s.payableTo, autoApplyCredits: f.get("autoCredits") === "on",
        taxEnabled: f.get("taxOn") === "on", taxName: String(f.get("taxName") ?? "").trim() || "Sales tax", defaultTaxRate: Number(f.get("taxRate") ?? 0) || 0,
      };
      run(async () => { saved.setData(await api("/invoices/settings", { method: "PUT", body })); setDone(true); });
    }}>
      <h2 style={{ fontSize: 16, margin: 0 }}>Invoices</h2>
      <div className="formgrid">
        <label>Next invoice number<input name="next" type="number" min={1} defaultValue={s.nextInvoiceNumber} /><span className="muted" style={{ fontSize: 12 }}>At switch-over, set this to follow Service Autopilot's last number.</span></label>
        <label>Usual terms
          <select name="terms" defaultValue={String(s.termsDays)}>
            {[0, 7, 10, 15, 30].map((d) => <option key={d} value={d}>{d === 0 ? "Due on receipt" : `Net ${d} (due in ${d} days)`}</option>)}
          </select>
        </label>
      </div>
      <p className="muted" style={{ margin: 0 }}>The footer, who checks are payable to, and everything else about how the invoice looks are set in <Link href="/invoice-layout">Invoice Layout</Link> (Resources → Templates).</p>
      <label className="check"><input type="checkbox" name="autoCredits" defaultChecked={s.autoApplyCredits !== false} /> Use a customer&apos;s credit on their invoices automatically when the invoices are sent</label>
      <fieldset className="cf-box">
        <legend>Sales tax</legend>
        <label className="check"><input type="checkbox" name="taxOn" checked={tax} onChange={(e) => setTaxOn(e.target.checked)} /> Charge sales tax</label>
        {tax ? (
          <>
            <div className="formgrid">
              <label>Call it<input name="taxName" maxLength={40} defaultValue={s.taxName || "Sales tax"} placeholder="Sales tax" /></label>
              <label>Default tax rate (%)<input name="taxRate" inputMode="decimal" defaultValue={s.defaultTaxRate || ""} placeholder="8.625" /></label>
            </div>
            <p className="muted" style={{ margin: 0, fontSize: 13 }}>
              Lines for items marked <strong>This is taxable</strong> on the price list get this rate, unless the property or the customer has its own rate.
              Tax-exempt customers pay none. Each line&apos;s rate can be changed on the work order or invoice. For Bigcapital, turn on Sales Tax there too.
            </p>
          </>
        ) : (
          <>
            <input type="hidden" name="taxName" value={s.taxName || "Sales tax"} />
            <input type="hidden" name="taxRate" value={s.defaultTaxRate || 0} />
            <p className="muted" style={{ margin: 0, fontSize: 13 }}>Off: no tax on any work order or invoice. You can still mark price-list items taxable and customers exempt, ready for when it&apos;s on.</p>
          </>
        )}
      </fieldset>
      <ErrorBox error={error} />
      <div className="row"><button className="btn primary" disabled={busy}>Save</button>{done && <span className="muted">Saved.</span>}</div>
    </form>
  );
}

/** Admins: load or remove the 10 made-up sample customers used for trying things out (the test company has its own). */
function SampleCustomersCard() {
  const samples = useApi<{ count: number }>("/crm/sample-customers");
  const { busy, error, run } = useAction();
  if (!samples.data) return null;
  const count = samples.data.count;
  return (
    <div className="card row" style={{ justifyContent: "space-between" }}>
      <div>
        <h2 style={{ fontSize: 16, margin: 0 }}>Sample Customers</h2>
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
