"use client";
import { useEffect, useState } from "react";
import { ApiError, api } from "@/lib/api";
import { PortalFrame, SignOut, StaffBanner, type PortalCompany } from "@/components/portal";
import { PortalNav, PropertyServices, RequestService, type PortalProperty, type PortalRequestInfo } from "@/components/portal-services";

type Services = { company: PortalCompany; viewer: { email: string; phone?: string | null; staff: boolean; servicesOnly: boolean }; today: string; properties: PortalProperty[]; request?: PortalRequestInfo };

/** The portal's Services page: what's coming, the program and its rounds, and what's been done, property by property. */
export default function PortalServicesPage() {
  const [data, setData] = useState<Services | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = () => api<Services>("/portal/services").then(setData, (e) => {
    if (e instanceof ApiError && e.status === 401) window.location.href = "/portal";
    else setError((e as Error).message);
  });
  useEffect(() => { void load(); }, []);
  // A link to "Request a service" (#request) lands on it once the page has loaded.
  const ready = !!data;
  useEffect(() => { if (ready && window.location.hash) document.getElementById(window.location.hash.slice(1))?.scrollIntoView(); }, [ready]);
  if (error) return <PortalFrame company={null}><div className="pt-card"><p className="pt-note bad">{error}</p></div></PortalFrame>;
  if (!data) return <PortalFrame company={null}><p className="pt-muted">Loading…</p></PortalFrame>;
  const staff = data.viewer.staff;
  return (
    <PortalFrame company={data.company} question="Questions about a service?" nav={<PortalNav here="services" billing={!data.viewer.servicesOnly} />}
      right={<div className="pt-who">{!staff && <span className="pt-muted">{data.viewer.email || data.viewer.phone}</span>}<SignOut staff={staff} /></div>}>
      {staff && <StaffBanner name="this customer" />}
      <h1 className="pt-h1">Your Services</h1>
      {data.properties.length
        ? data.properties.map((p) => <PropertyServices key={p.id} p={p} only={data.properties.length === 1} />)
        : <div className="pt-card"><p className="pt-muted" style={{ margin: 0 }}>There&apos;s no service address on your account right now. Call us if that isn&apos;t right.</p></div>}
      {data.request && <RequestService info={data.request} staff={staff} today={data.today} onSent={() => void load()} />}
    </PortalFrame>
  );
}
