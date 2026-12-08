"use client";
import Link from "next/link";
import { use, useEffect, useState } from "react";
import type { ServiceSummary } from "@crewdesk/shared";
import { ApiError, API_URL, api } from "@/lib/api";
import { PortalFrame, SignOut, StaffBanner, type PortalCompany } from "@/components/portal";
import { PortalNav } from "@/components/portal-services";
import { ServiceSummaryView } from "@/components/service-summary";

type Service = { company: PortalCompany; viewer: { email: string; phone?: string | null; staff: boolean; servicesOnly: boolean }; summary: ServiceSummary };

/** One finished service in the portal: what was done, what was applied and its photos. Opened from the Services page. */
export default function PortalServicePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [data, setData] = useState<Service | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<Service>(`/portal/services/${id}`).then(setData, (e) => {
      if (e instanceof ApiError && e.status === 401) window.location.href = "/portal";
      else setError((e as Error).message);
    });
  }, [id]);
  const back = <Link href="/portal/services" className="pt-link">← All services</Link>;
  if (error) return <PortalFrame company={null}>{back}<div className="pt-card"><p className="pt-note bad">{error}</p></div></PortalFrame>;
  if (!data) return <PortalFrame company={null}><p className="pt-muted">Loading…</p></PortalFrame>;
  const staff = data.viewer.staff;
  return (
    <PortalFrame company={data.company} question="Questions about a service?" nav={<PortalNav here="services" billing={!data.viewer.servicesOnly} />}
      right={<div className="pt-who">{!staff && <span className="pt-muted">{data.viewer.email || data.viewer.phone}</span>}<SignOut staff={staff} /></div>}>
      {staff && <StaffBanner name="this customer" />}
      {back}
      <ServiceSummaryView data={data.summary} heading="Service Details" photoSrc={(photoId) => `${API_URL}/portal/services/${id}/photos/${photoId}`} />
    </PortalFrame>
  );
}
