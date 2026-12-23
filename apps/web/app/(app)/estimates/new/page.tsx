"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { YARDS, customerName, type Yard } from "@crewdesk/shared";
import { api } from "@/lib/api";
import { Needs } from "@/components/needs";
import { PageHead } from "@/components/ui";
import { EstimateForm } from "@/components/estimates";

export default function NewEstimatePage() {
  return <Needs area="customers" title="New Estimate"><NewEstimate /></Needs>;
}

/** A new estimate; from a customer's page it starts with them (from a property's page, with that property too). */
function NewEstimate() {
  const router = useRouter();
  const [preset, setPreset] = useState<{ customer?: { id: string; name: string }; propertyId?: string; internalNotes?: string; yard?: Yard; requestedAt?: string } | null>(null);
  useEffect(() => {
    const url = new URL(window.location.href);
    const id = url.searchParams.get("customerId");
    // Started from a text: what was said goes in the internal notes.
    const internalNotes = url.searchParams.get("notes")?.slice(0, 2000) || undefined;
    // From a property's page: that property already picked.
    const propertyId = url.searchParams.get("propertyId") ?? undefined;
    // From a website request that asked for the front yard only: the estimate starts front yard only.
    const y = url.searchParams.get("yard");
    const yard = (YARDS as readonly string[]).includes(y ?? "") ? (y as Yard) : undefined;
    // From a website request or a text: when they asked (the form starts "When they asked for it" there; else now).
    const r = url.searchParams.get("requested");
    const requestedAt = r && !Number.isNaN(Date.parse(r)) ? r : undefined;
    if (id) api<any>(`/customers/${id}`).then((c) => setPreset({ customer: { id: c.id, name: customerName(c) }, propertyId, internalNotes, yard, requestedAt }), () => setPreset({ internalNotes, yard, requestedAt }));
    else setPreset({ internalNotes, yard, requestedAt });
  }, []);
  return (
    <>
      <PageHead title="New Estimate" back="/estimates" />
      {preset && <EstimateForm preset={preset} onCancel={() => router.back()} onSaved={(e) => router.replace(`/estimates/${e.id}`)} />}
    </>
  );
}
