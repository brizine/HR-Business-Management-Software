"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import type { KpiColumn, KpiDetail } from "@crewdesk/shared";
import { money } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { ErrorBox } from "./ui";

/**
 * The list behind a KPI Cockpit number: what was clicked (the same filters as the page), its dates,
 * what the rows add up to, and each row linking to its estimate, invoice, work order, customer or person.
 */

const one = (n: number, places = 1) => n.toLocaleString("en-US", { maximumFractionDigits: places });
const dayText = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

export function kpiCell(kind: KpiColumn["kind"], v: string | number | null | undefined) {
  if (v == null || v === "") return "—";
  if (typeof v === "string") return kind === "date" ? dayText(v) : v;
  switch (kind) {
    case "money": return money(v);
    case "days": return one(v);
    case "hours": return one(v, 2);
    case "pct": return `${one(v)}%`;
    case "miles": return one(v);
    default: return v.toLocaleString("en-US");
  }
}
const numeric = (k: KpiColumn["kind"]) => k !== "text" && k !== "date";

export function KpiDetailPanel({ query, onClose }: { query: string; onClose: () => void }) {
  const { data, error, loading } = useApi<KpiDetail>(`/kpi/detail?${query}`);
  const router = useRouter();
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="cal-modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="cal-modal card stack kpi-detail" role="dialog" aria-modal="true" aria-label={data?.title ?? "The list behind this number"}>
        <div className="row kpi-detail-head">
          <div>
            <h2 style={{ margin: 0 }}>{data?.title ?? "Loading…"}</h2>
            {data?.sub && <div className="muted">{data.sub}</div>}
          </div>
          <button ref={closeRef} type="button" className="btn" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <ErrorBox error={error} />
        {loading && !data && <p className="muted">Finding the records…</p>}
        {data && (
          <>
            {data.summary && <p className="kpi-detail-summary">{data.summary}</p>}
            {data.rows.length > 0 ? (
              <div className="kpi-detail-scroll">
                <table className="kpi-detail-table">
                  <thead>
                    <tr>{data.columns.map((c) => <th key={c.key} className={numeric(c.kind) ? "num" : undefined}>{c.label}</th>)}</tr>
                  </thead>
                  <tbody>
                    {data.rows.map((r, i) => (
                      <tr key={i} className={r.href ? "go" : undefined} onClick={() => { if (r.href) router.push(r.href); }}>
                        {data.columns.map((c, j) => (
                          <td key={c.key} className={numeric(c.kind) ? "num" : undefined}>
                            {j === 0 && r.href
                              ? <Link href={r.href} onClick={(e) => e.stopPropagation()}>{kpiCell(c.kind, r.cells[c.key])}</Link>
                              : kpiCell(c.kind, r.cells[c.key])}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : data.columns.length > 0 && <p className="muted">Nothing to list.</p>}
            {data.more > 0 && <p className="muted" style={{ margin: 0 }}>And {data.more.toLocaleString("en-US")} more not shown. Narrow the dates or filters to see them.</p>}
            {data.link && <div><Link className="btn" href={data.link.href}>{data.link.label}</Link></div>}
          </>
        )}
      </div>
    </div>
  );
}
