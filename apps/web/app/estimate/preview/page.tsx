"use client";
import { useEffect, useState } from "react";
import { DEFAULT_ESTIMATE_LAYOUT, fillLayoutText, type EstimateLayout } from "@crewdesk/shared";
import { PortalFrame, type PortalCompany } from "@/components/portal";
import { EstimateDoc, docShowsLogo, type EstimateData, type EstimateLine } from "@/components/estimate-doc";

/** What the layout editor sends: the layout as it stands, the company, and which sample to show. */
type Msg = { type: "estimate-layout-preview"; layout: EstimateLayout; company: PortalCompany; offer: boolean };

/** A made-up estimate: a season program, an add-on package and two add-on services. */
function sample(m: Msg): EstimateData {
  const year = new Date().getFullYear() + 1;
  const line = (id: string, description: string, cents: number, more: Partial<EstimateLine> = {}): EstimateLine => ({
    id, description, quantity: 1, unitPriceCents: cents, visits: 1, taxRate: 0, amountCents: cents, optional: false, selected: true, recommended: false, included: true, address: null, ...more,
  });
  const round = (id: string, d: string) => line(id, d, 5200, { packageId: "p1", packageName: "Eco Lawn Program" });
  const shrub = (id: string, d: string) => line(id, d, 6500, { packageId: "p2", packageName: "Tree & Shrub Program", optional: true, selected: false, recommended: true, included: false });
  const values = { CUSTOMER_FIRST_NAME: "Pat", CUSTOMER_NAME: "Pat Sample", COMPANY_NAME: m.company.name, COMPANY_PHONE: m.company.phone || "(405) 555-0100", ESTIMATE_VALID_UNTIL: `January 31, ${year}`, PREPAY_SAVINGS: "5%" };
  return {
    company: m.company, taxName: "Sales tax", canRespond: true, payments: { enabled: true, publishableKey: "pk_preview", testMode: false },
    layout: { ...m.layout, sections: m.layout.sections.map((s) => ({ ...s, heading: fillLayoutText(s.heading, values), body: fillLayoutText(s.body, values) })) },
    estimate: {
      number: 1001, title: `Your ${year} Lawn Program`, status: "sent", statusLabel: "Sent", issueDate: `${year - 1}-11-30`, validUntil: `${year}-01-31`, expired: false, discountPercent: 0,
      customer: { name: "Pat Sample" }, serviceAddress: "12 Elm St, Norman, OK 73069", terms: "Service renews automatically each year. To make changes or cancel, call or email us.",
      customerNotes: "Thank you for choosing us! Every application is guaranteed.", respondedAt: null, responseName: null, responseComment: null,
      subtotalCents: 20800, discountCents: 0, taxCents: 0, totalCents: 20800, deposit: null,
      lines: [
        round("r1", "Early Spring"), round("r2", "Late Spring"), round("r3", "Summer"), round("r4", "Fall"),
        shrub("s1", "Spring shrubs"), shrub("s2", "Summer shrubs"), shrub("s3", "Fall shrubs"),
        line("g", "Grub control", 8500, { optional: true, selected: false, included: false }), line("a", "Core aeration", 9500, { optional: true, selected: false, included: false }),
      ],
      packages: [{ id: "p1", name: "Eco Lawn Program", rounds: 4, totalCents: 20800 }, { id: "p2", name: "Tree & Shrub Program", rounds: 3, totalCents: 19500 }],
      prepay: m.offer ? { kind: "percent", value: 5, savings: "5%", discountCents: 1040, deadline: `${year}-01-31` } : null,
    },
  };
}

/**
 * The layout editor's preview (shown in a frame at phone or computer width): a sample estimate in the layout the
 * editor sends. Nothing on it does anything.
 */
export default function EstimatePreviewPage() {
  const [msg, setMsg] = useState<Msg | null>(null);
  useEffect(() => {
    const on = (ev: MessageEvent) => { if (ev.origin === window.location.origin && ev.data?.type === "estimate-layout-preview") setMsg(ev.data as Msg); };
    window.addEventListener("message", on);
    window.parent?.postMessage({ type: "estimate-layout-preview-ready" }, window.location.origin);
    return () => window.removeEventListener("message", on);
  }, []);
  if (!msg) return <PortalFrame company={null}><p className="pt-muted">Loading the preview…</p></PortalFrame>;
  const data = sample({ ...msg, layout: msg.layout ?? DEFAULT_ESTIMATE_LAYOUT });
  return (
    <PortalFrame company={msg.company} hideLogo={docShowsLogo(data)} right={<span className="pt-link">PDF</span>}>
      <EstimateDoc key={JSON.stringify(msg.offer)} token="preview" data={data} onData={() => {}} via="email" preview />
    </PortalFrame>
  );
}
