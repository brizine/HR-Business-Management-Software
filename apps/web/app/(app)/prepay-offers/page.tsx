"use client";
import Link from "next/link";
import { formatMoney } from "@crewdesk/shared";
import { useAuth } from "@/lib/auth";
import { useApi } from "@/lib/hooks";
import { Empty, ErrorBox, PageHead } from "@/components/ui";
import { day } from "@/components/level-billing";
import type { Offer } from "@/components/prepay-offers";

type Row = Omit<Offer, "estimates" | "counts" | "money" | "expired" | "today" | "savings" | "sending"> & { estimates: number; prepaid: number };

/** Billing → Prepay Offers: next season's program sent to many customers at once, with a discount for prepaying. */
export default function PrepayOffersPage() {
  const { can } = useAuth();
  const list = useApi<Row[]>(can("manager", "customers") ? "/prepay-offers" : null);
  if (!can("manager", "customers")) return <><PageHead title="Prepay Offers" /><p className="muted">Prepay offers need Customers &amp; billing access.</p></>;
  const today = new Date().toISOString().slice(0, 10);
  return (
    <>
      <PageHead title="Prepay Offers" sub="Next season's program, priced for each lawn and sent to many customers at once. They choose Accept (prepay now with the discount) or Pay As We Go. Prepaying adds the offer's tag.">
        <Link className="btn primary" href="/prepay-offers/new">New Offer</Link>
      </PageHead>
      <ErrorBox error={list.error} />
      <div className="card">
        {list.data?.length ? (
          <div className="tablewrap">
            <table>
              <thead><tr><th>Offer</th><th>Season</th><th>Discount</th><th>Deadline</th><th>Sent</th><th>Prepaid</th><th>Tag</th><th>Status</th></tr></thead>
              <tbody>{list.data.map((o) => {
                const ended = o.deadline < today;
                return (
                  <tr key={o.id}>
                    <td><Link href={`/prepay-offers/${o.id}`}><strong>{o.name}</strong></Link></td>
                    <td>{o.seasonYear}</td>
                    <td>{o.discountKind === "percent" ? `${o.discountValue}%` : formatMoney(o.discountValue)}</td>
                    <td>{day(o.deadline)}</td>
                    <td>{o.estimates}</td>
                    <td>{o.prepaid}</td>
                    <td><span className="badge">{o.tagName}</span></td>
                    <td>{o.sendingAt && !o.sentDoneAt ? <span className="badge warn">Sending</span> : ended ? <span className="badge">Ended</span> : o.estimates ? <span className="badge ok">Open</span> : <span className="badge warn">Not sent</span>}</td>
                  </tr>
                );
              })}</tbody>
            </table>
          </div>
        ) : list.data ? <Empty>No prepay offers yet. Make an estimate template with next season&apos;s package and the add-ons first, then a New Offer.</Empty> : null}
      </div>
    </>
  );
}
