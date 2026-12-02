"use client";
import Link from "next/link";
import { useState } from "react";
import { SIGNAL_WORD_LABELS } from "@crewdesk/shared";
import { API_URL, api, fmtDate } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useAction, useApi } from "@/lib/hooks";
import { Empty, ErrorBox, PageHead } from "@/components/ui";

type Row = {
  productId: string; name: string; manufacturer: string | null; epaRegNo: string | null; signalWord: string; reiHours: number | null; restrictedUse: boolean;
  label: { id: string; fileName: string; contentType: string; sizeBytes: number; uploadedAt: string };
};

/**
 * Field → Product Labels: every active product's current label, for everyone who applies them (the same list techs
 * have in the phone app). Labels are uploaded in Chemical Tracking → Products.
 */
export default function ProductLabels() {
  const { can } = useAuth();
  const list = useApi<Row[]>("/product-labels");
  const act = useAction();
  const [q, setQ] = useState("");
  // The window opens at the click (so it isn't blocked), then goes to the label's 5-minute link.
  const open = (r: Row) => {
    const w = window.open("", "_blank");
    void act.run(async () => {
      try {
        const { path } = await api<{ path: string }>(`/product-labels/${r.label.id}/link`, { method: "POST" });
        if (w) w.location.href = API_URL + path; else window.location.href = API_URL + path;
      } catch (e) { w?.close(); throw e; }
    });
  };
  const term = q.trim().toLowerCase();
  const rows = (list.data ?? []).filter((r) => !term || [r.name, r.manufacturer, r.epaRegNo].some((x) => x?.toLowerCase().includes(term)));
  return (
    <>
      <PageHead title="Product Labels" sub="The label for each product you apply: open it before mixing or applying. Techs have the same list in the phone app, and a Label link on each product when they record what they applied." />
      <div className="row" style={{ marginBottom: 12 }}>
        <input type="search" placeholder="Search name, maker or EPA #" value={q} onChange={(e) => setQ(e.target.value)} style={{ maxWidth: 320 }} aria-label="Search labels" />
        {can("admin") && <Link href="/chemical-tracking/products" className="muted" style={{ fontSize: 13 }}>Upload labels in Chemical Tracking → Products</Link>}
      </div>
      <ErrorBox error={list.error ?? act.error} />
      <div className="card">
        {list.data && (rows.length ? (
          <div className="tablewrap">
            <table>
              <thead><tr><th>Product</th><th>EPA Reg. No.</th><th>Signal word</th><th>Re-entry</th><th>Label</th></tr></thead>
              <tbody>{rows.map((r) => (
                <tr key={r.productId}>
                  <td><strong>{r.name}</strong>{r.restrictedUse && <> <span className="badge bad">RUP</span></>}{r.manufacturer && <div className="muted">{r.manufacturer}</div>}</td>
                  <td>{r.epaRegNo ?? <span className="muted">—</span>}</td>
                  <td>{SIGNAL_WORD_LABELS[r.signalWord as keyof typeof SIGNAL_WORD_LABELS] ?? r.signalWord}</td>
                  <td>{r.reiHours != null ? `${r.reiHours} hours` : <span className="muted">—</span>}</td>
                  <td>
                    <button type="button" className="btn" disabled={act.busy} onClick={() => open(r)}>Open label</button>
                    <div className="muted" style={{ fontSize: 12 }}>{r.label.contentType === "application/pdf" ? "PDF" : "Photo"} · uploaded {fmtDate(r.label.uploadedAt)}</div>
                  </td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        ) : <Empty>{term ? "No label matches that." : "No product labels yet. Upload them in Chemical Tracking → Products (each product's Edit)."}</Empty>)}
      </div>
    </>
  );
}
