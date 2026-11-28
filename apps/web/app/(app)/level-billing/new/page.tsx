"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { customerName } from "@crewdesk/shared";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { PageHead } from "@/components/ui";
import { AgreementForm, type AgreementPreset, type ServiceRow } from "@/components/level-billing";

/** Merges lines by service: how many visits each, and the price for all of them. */
function byService(items: { serviceTypeId: string | null; description: string; cents: number; visits: number }[]): ServiceRow[] {
  const out: ServiceRow[] = [];
  for (const i of items) {
    if (!i.serviceTypeId) continue;
    const had = out.find((x) => x.serviceTypeId === i.serviceTypeId);
    if (had) { had.visits += i.visits; had.totalCents += i.cents; } else out.push({ serviceTypeId: i.serviceTypeId, description: i.description, visits: i.visits, totalCents: i.cents });
  }
  return out;
}

/**
 * A new level billing agreement. From a customer (`customerId`), a package on a property (`propertyPackageId` and
 * `propertyId`: its rounds fill in the services and price) or a recurring work order (`seriesId`).
 */
export default function NewAgreement() {
  const router = useRouter();
  const { can } = useAuth();
  const [preset, setPreset] = useState<AgreementPreset | null>(null);
  const [today, setToday] = useState<string>("");
  useEffect(() => {
    const url = new URL(window.location.href);
    const q = (k: string) => url.searchParams.get(k) ?? undefined;
    const year = new Date().getFullYear();
    (async () => {
      setToday((await api<{ today: string }>("/my-day").catch(() => ({ today: new Date().toISOString().slice(0, 10) }))).today);
      const pkgId = q("propertyPackageId"), seriesId = q("seriesId"), customerId = q("customerId");
      if (pkgId && q("propertyId")) {
        const list = await api<{ items: any[] }>(`/packages/enrollments?propertyId=${q("propertyId")}`).catch(() => ({ items: [] }));
        const e = list.items.find((x) => x.id === pkgId);
        if (e) {
          const rounds = e.rounds.filter((r: any) => r.included && r.amountCents > 0);
          return setPreset({
            customer: e.customer, propertyId: e.property.id, name: `${year + (new Date().getMonth() >= 9 ? 1 : 0)} ${e.packageName}`, propertyPackageId: e.id,
            services: byService(rounds.map((r: any) => ({ serviceTypeId: r.serviceTypeId, description: r.service ?? r.name, cents: r.amountCents, visits: 1 }))),
            from: `From the package ${e.packageName} at ${e.property.address}: its rounds' work orders (and the ones made when it renews) go on this agreement.`,
          });
        }
      }
      if (seriesId) {
        const s = await api<any>(`/visits/series/${seriesId}`).catch(() => null);
        if (s?.customer) {
          const visits = Math.max(1, s.left || 1);
          return setPreset({
            customer: s.customer, propertyId: s.propertyId ?? undefined, name: s.title, seriesId,
            services: byService(s.lines.map((l: any) => ({ serviceTypeId: l.serviceTypeId, description: l.description, cents: Math.round(l.quantity * l.unitPriceCents) * visits, visits }))),
            from: `From the recurring work order ${s.title} (${s.label.charAt(0).toLowerCase()}${s.label.slice(1)}): its open work orders, and the ones it makes later, go on this agreement. ${visits} are planned from today; change the visits and price to fit the term.`,
          });
        }
      }
      if (customerId) {
        const c = await api<any>(`/customers/${customerId}`).catch(() => null);
        if (c) return setPreset({ customer: { id: c.id, name: customerName(c) }, propertyId: q("propertyId") });
      }
      setPreset({});
    })();
  }, []);
  if (!can("manager", "customers")) return <><PageHead title="New Level Billing Agreement" /><p className="muted">Level billing needs Customers &amp; billing access.</p></>;
  return (
    <>
      <PageHead title="New Level Billing Agreement" before={<Link className="btn" href="/level-billing" aria-label="Back to level billing">←</Link>}
        sub="Bills the same amount every month for the services it covers, however many visits happen." />
      {preset && today && <AgreementForm preset={preset} today={today} onCancel={() => router.back()} onSaved={(a) => router.push(`/level-billing/${a.id}`)} />}
    </>
  );
}
