"use client";
import Link from "next/link";
import { useState } from "react";
import { formatMoney, upcomingBilling, visitNumber, type PrepaymentForRow } from "@crewdesk/shared";
import { fmtDate } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useApi } from "@/lib/hooks";
import { Empty } from "@/components/ui";
import { BringBackPicker, useBringBack } from "@/components/bring-back";
import { BillingBadge, VisitStatus, crewNames, visitWhen, type Visit } from "@/components/visits";
import { PackageRows, usePackagesOn } from "@/components/packages";
import { SeriesBadge, type SeriesInfo } from "@/components/visit-series";
import { BoxTools, useBoxTab } from "@/components/box-tools";
import { Icon } from "@/components/icons";

const WO_TABS = ["all", "upcoming", "repeating", "packages", "history", "cancelled"] as const;
type WoTab = (typeof WO_TABS)[number];

/**
 * The Work Orders box, the same on a customer's page and a property's: All, One time, Recurring, Packages, History
 * and Cancelled, every work order as a card (WO-1001, what it is, when, crew and price, its status or billing), and
 * each package as a card with Edit package, Pause and Cancel. On a customer's page with more than one property, each
 * card says which property it's for.
 */
export function WorkOrdersBox({ customerId, propertyId, billToId, inactive, onBroughtBack }: {
  /** A customer's page: everything of theirs. */
  customerId?: string;
  /** A property's page: everything done there, whoever it's for. */
  propertyId?: string;
  /** On a property's page: its bill-to, whose prepayments say which work orders they pay for. */
  billToId?: string | null;
  /** Made inactive: what was cancelled is shown, and comes back once they're reactivated. */
  inactive?: boolean;
  onBroughtBack?: (message: string) => void;
}) {
  const { can } = useAuth();
  const scope = customerId ? { customerId } : { propertyId: propertyId! };
  const q = customerId ? `customerId=${customerId}` : `propertyId=${propertyId}`;
  const [tab, setTab] = useBoxTab<WoTab>(customerId ? "customer-work-orders" : "property-work-orders", customerId ? "upcoming" : "all", WO_TABS);
  // What was cancelled with them (or at the property, or with a package) and can be brought back.
  const kept = useBringBack(scope);
  const cancelled = kept.data?.items.length ?? 0;
  const packages = usePackagesOn(scope);
  // Recurring series (running, paused or ending), each with what's next.
  const seriesList = useApi<{ series: SeriesInfo[] }>(`/visits/series?${q}`);
  const recurring = seriesList.data?.series ?? [];
  const open = useApi<{ items: Visit[] }>(`/visits?${q}&status=active`);
  // Done and skipped, newest first; Show more reads further back.
  const [historyLimit, setHistoryLimit] = useState(40);
  const past = useApi<{ items: Visit[]; more: boolean }>(`/visits?${q}&status=done&order=recent&limit=${historyLimit}`);
  // Prepayments with money left: the work orders coming up that one will pay for say so.
  const payer = customerId ?? billToId ?? null;
  const prepaid = useApi<{ prepayments: PrepaymentForRow[] }>(payer ? `/prepayments?customerId=${payer}` : null).data?.prepayments ?? [];
  if (propertyId && !can("manager", "customers")) return null;
  const coming = open.data?.items ?? [];
  const history = past.data?.items ?? [];
  const more = !!past.data?.more;
  const upcoming = coming.filter((v) => !v.seriesId && !v.propertyPackageId);
  const fromPackages = coming.filter((v) => !!v.propertyPackageId);
  // Which package each work order is from, by its name.
  const pkgName = new Map([...packages.current, ...packages.past].map((e) => [e.id, e.packageName]));
  // A customer with more than one property: each card names its property.
  const places = new Set([...coming, ...history].map((v) => v.propertyId).filter(Boolean));
  const showProperty = !!customerId && (places.size > 1 || new Set([...packages.current, ...packages.past].map((e) => e.propertyId)).size > 1);
  const reloadWork = () => { open.reload(); past.reload(); seriesList.reload(); kept.reload(); };
  const card = (v: Visit) => {
    const done = v.status === "completed" || v.status === "skipped";
    const billing = done ? null : upcomingBilling(v, prepaid);
    const from = v.propertyPackageId ? pkgName.get(v.propertyPackageId) : null;
    return (
      <li key={v.id} className="visit-row" style={{ borderLeftColor: v.color }} data-wo-card>
        <div style={{ minWidth: 0 }}>
          <Link href={`/visits/${v.id}`}><strong>{visitNumber(v.number)}</strong> {v.title}</Link>
          <div className="muted" style={{ fontSize: 13 }}>
            {[showProperty ? v.property?.address : null, from, v.seriesId ? v.repeatLabel : null, done && v.date ? fmtDate(v.date) : visitWhen(v), crewNames(v) || "No truck", v.totalCents != null ? formatMoney(v.totalCents) : null].filter(Boolean).join(" · ")}
          </div>
        </div>
        <span className="wo-card-badges">
          {done ? <BillingBadge v={v} /> : <VisitStatus v={v} />}
          {billing && <span className={`badge ${billing.tone}`} data-upcoming-billing>{billing.text}</span>}
        </span>
      </li>
    );
  };
  const seriesCard = (s: SeriesInfo) => (
    <li key={s.id} className="visit-row" style={{ borderLeftColor: "#0e7490" }} data-series-card>
      <div style={{ minWidth: 0 }}>
        {s.next ? <Link href={`/visits/${s.next.id}`}><strong>{visitNumber(s.next.number)}</strong> {s.title}</Link> : <strong>{s.title}</strong>}
        <div className="muted" style={{ fontSize: 13 }}>
          {[s.label, s.next ? `next ${fmtDate(s.next.date)}` : null, s.paused ? `paused from ${fmtDate(s.paused.from)}` : `${s.left} to go`, s.end === "no end date" ? "no end date" : `ends ${s.lastDate ? fmtDate(s.lastDate) : s.end}`].filter(Boolean).join(" · ")}
        </div>
      </div>
      <SeriesBadge s={s} />
    </li>
  );
  const showMore = more && (
    <li><button type="button" className="linkbtn" onClick={() => setHistoryLimit(historyLimit + 40)}>{past.loading ? "Loading…" : "Show older work orders"}</button></li>
  );
  const pkgs = (currentOnly: boolean) => <PackageRows on={packages} showProperty={!!customerId} currentOnly={currentOnly} onChanged={reloadWork} />;
  const heading = (text: string) => <div className="wo-heading">{text}</div>;
  const tabs = [
    ["all", "All", coming.length + history.length, more],
    ["upcoming", "One time", upcoming.length, false], ["repeating", "Recurring", recurring.length, false],
    // Only for those who can see packages (Customers & billing managers).
    ...(packages.manager ? [["packages", "Packages", packages.current.length, false] as const] : []),
    ["history", "History", history.length, more],
    ...(cancelled ? [["cancelled", "Cancelled", cancelled, false] as const] : []),
  ] as const;
  const shown: WoTab = tabs.some(([k]) => k === tab) ? tab : "all";
  const addHref = `/visits/new?${[customerId ? `customerId=${customerId}` : billToId ? `customerId=${billToId}` : null, propertyId ? `propertyId=${propertyId}` : null].filter(Boolean).join("&")}`;
  return (
    <div className="card" data-lheight-default="medium" data-work-orders-box>
      <div className="row box-head">
        <h2 className="cp-h">Work Orders</h2>{coming.length ? <span className="box-count"> · {coming.length} open</span> : null}
        <Link className="btn" href={addHref} title="Asks what type to add: Waiting List, Package, One Time or Recurring"><Icon name="plus" size={14} /> Add work order</Link>
        <BoxTools name="Work Orders" />
      </div>
      <div className="cl-stats" role="tablist" aria-label="Work orders" style={{ marginTop: 8 }}>
        {tabs.map(([k, l, n, plus]) => (
          <button key={k} type="button" role="tab" aria-selected={shown === k} className={shown === k ? "on" : ""} onClick={() => setTab(k)}>{l} <b>{n}{plus ? "+" : ""}</b></button>
        ))}
      </div>
      {shown === "cancelled" && (
        <div style={{ marginTop: 10 }}>
          <BringBackPicker bare scope={scope} readOnly={inactive}
            note={inactive
              ? "Kept from when they were made inactive, with the prices and notes. To bring any of it back, reactivate them (the power button at the top → Reactivate): the same list is offered there."
              : `Cancelled work, kept with its prices and notes. Tick what should come back: packages restart with the rounds still to come, work orders go back on the waiting list.${propertyId ? " An inactive property is made active again." : ""} A package service skipped here comes back by ticking it again in Edit package.`}
            onDone={(m) => { reloadWork(); packages.reload(); if (m) onBroughtBack?.(m); }} />
        </div>
      )}
      {shown === "packages" && (
        packages.current.length + packages.past.length > 0 || !packages.loaded ? (
          <>
            {pkgs(false)}
            {fromPackages.length > 0 && <>{heading(`Their work orders coming up (${fromPackages.length})`)}<ul className="visit-list">{fromPackages.map(card)}</ul></>}
          </>
        ) : <Empty>No packages. To put one on {propertyId ? "this property" : "a property"}, click Add work order, then Package Work Order.</Empty>
      )}
      {shown === "all" && (
        coming.length + history.length + packages.current.length ? (
          <>
            {packages.manager && packages.current.length > 0 && <>{heading(`Packages (${packages.current.length})`)}{pkgs(true)}</>}
            {coming.length > 0 && <>{heading(`Coming up (${coming.length})`)}<ul className="visit-list">{coming.map(card)}</ul></>}
            {history.length > 0 && <>{heading("Done")}<ul className="visit-list">{history.map(card)}{showMore}</ul></>}
          </>
        ) : open.data && past.data ? <Empty>No work orders yet.</Empty> : null
      )}
      {shown === "upcoming" && (upcoming.length ? <ul className="visit-list">{upcoming.map(card)}</ul> : <Empty>No one time work orders coming up.</Empty>)}
      {shown === "repeating" && (recurring.length ? <ul className="visit-list">{recurring.map(seriesCard)}</ul> : <Empty>No recurring work orders.</Empty>)}
      {shown === "history" && (history.length ? <ul className="visit-list">{history.map(card)}{showMore}</ul> : <Empty>Nothing done yet.</Empty>)}
    </div>
  );
}
