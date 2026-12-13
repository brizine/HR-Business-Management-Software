"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { api } from "@/lib/api";
import { useAction, useApi } from "@/lib/hooks";
import { ErrorBox } from "./ui";
import { MeasurePicture, type Measurement } from "./property-image";

/**
 * The office's check of a website instant estimate: the customer shaded their own lawn, and nothing goes on the
 * waiting list until someone here looks it over. Sign off their shading as it is, or re-measure (a copy of their
 * shading opens in Property Measure to correct) and verify with that. The difference shows in square feet and percent;
 * the accepted price doesn't change by itself, so Edit prices is right there when the shading was wrong.
 */

type Sizes = { lawnSqFt: number; frontSqFt: number | null; backSqFt: number | null; otherSqFt: number | null };
type Difference = { diff: number; percent: number | null; words: string };
type Shown = Measurement & { drawnBy: string; sizes: Sizes };
type Check = {
  estimateId: string; status: string; propertyId: string | null; address: string | null; startedAt: string | null; propertyPackageId: string | null;
  shading: Shown | null; shadedSqFt: number | null;
  office: (Shown & { difference: Difference | null }) | null;
  verified: { at: string; by: string | null; sqFt: number | null; difference: Difference | null } | null;
  started?: string | null; startError?: string | null;
};

const n = (v: number | null | undefined) => (v == null ? "—" : `${Math.round(v).toLocaleString("en-US")} sq ft`);

function SizeList({ s }: { s: Sizes }) {
  return (
    <dl className="facts" style={{ marginTop: 6 }}>
      {s.frontSqFt != null && <><dt>Front</dt><dd>{n(s.frontSqFt)}</dd></>}
      {s.backSqFt != null && <><dt>Back</dt><dd>{n(s.backSqFt)}</dd></>}
      {s.otherSqFt != null && <><dt>Other</dt><dd>{n(s.otherSqFt)}</dd></>}
      <dt><strong>Total</strong></dt><dd><strong>{n(s.lawnSqFt)}</strong></dd>
    </dl>
  );
}

/** Where the office changes the price: the property's package once it's started, else the estimate while it can still be edited. */
function EditPrices({ e, onEdit }: { e: any; onEdit: () => void }) {
  if (e.startedAt && e.propertyId) {
    return <><Link href={`/properties/${e.propertyId}`} data-edit-prices>Edit prices</Link> <span className="muted">(on the property&apos;s package)</span></>;
  }
  if (e.status !== "accepted" && e.status !== "declined") {
    return <><button type="button" className="linkbtn" data-edit-prices onClick={onEdit}>Edit prices</button> <span className="muted">(on this estimate, then send it again)</span></>;
  }
  return <span className="muted" data-edit-prices>To change the price, start the package, then use Edit prices on the property&apos;s package.</span>;
}

export function MeasurementCheck({ e, onChange, onEditPrices }: { e: any; onChange: (msg?: string) => void; onEditPrices: () => void }) {
  const router = useRouter();
  const check = useApi<Check>(`/estimates/${e.id}/measurement-check`);
  const action = useAction();
  const c = check.data;
  // From the request card's "Check the measurement" (…#check): there once it has loaded.
  const loaded = !!c;
  useEffect(() => {
    if (loaded && window.location.hash === "#check") document.getElementById("check")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [loaded]);
  if (check.error) return <div className="card" id="check"><ErrorBox error={check.error} /></div>;
  if (!c) return <div className="card" id="check"><p className="muted" style={{ margin: 0 }}>Loading the measurement…</p></div>;

  const verify = (use: "shading" | "office", question: string) => {
    if (!confirm(question)) return;
    action.run(async () => {
      const r = await api<Check>(`/estimates/${e.id}/verify`, { body: { use } });
      check.reload();
      const after = r.started ? ` Started: ${r.started}.` : r.startError ? ` It couldn't start the package: ${r.startError}` : e.status === "accepted" && !e.startedAt ? " Its work can be scheduled now." : "";
      onChange(`Measurement verified.${after}`);
    });
  };
  const remeasure = () => action.run(async () => {
    const r = await api<{ measurementId: string }>(`/estimates/${e.id}/remeasure`, { method: "POST" });
    router.push(`/measure?open=${r.measurementId}`);
  });

  const diff = c.verified?.difference ?? c.office?.difference ?? null;
  const pictures = (
    <div className="grid cols-2" style={{ marginTop: 10 }}>
      <div data-check-shading>
        <h3 style={{ fontSize: 14, margin: "0 0 6px" }}>The customer&apos;s shading</h3>
        {c.shading ? <><MeasurePicture m={c.shading} /><SizeList s={c.shading.sizes} /></> : <p className="muted">Their shading isn&apos;t there any more.{c.shadedSqFt != null ? ` They shaded ${n(c.shadedSqFt)}.` : ""}</p>}
      </div>
      <div data-check-office>
        <h3 style={{ fontSize: 14, margin: "0 0 6px" }}>Your measurement</h3>
        {c.office ? (
          <>
            <MeasurePicture m={c.office} />
            <SizeList s={c.office.sizes} />
            {c.office.difference && <p style={{ margin: "4px 0 0" }} data-check-difference>From their shading: <strong>{c.office.difference.words}</strong></p>}
            <p style={{ margin: "4px 0 0" }}><Link href={`/measure?open=${c.office.id}`}>Open in Property Measure</Link></p>
          </>
        ) : <p className="muted" style={{ margin: 0 }}>Not re-measured. Re-measure opens a copy of their shading in Property Measure to correct; theirs stays as they drew it.</p>}
      </div>
    </div>
  );

  return (
    <div className="card" id="check" data-measurement-check>
      <div className="box-head"><h2 style={{ fontSize: 16, marginTop: 0 }}>Check the measurement</h2></div>
      <ErrorBox error={action.error} />
      {c.verified ? (
        <p style={{ margin: 0 }} data-measurement-verified>
          <span className="badge ok">Verified</span> Measurement verified{c.verified.by ? ` by ${c.verified.by}` : ""} on {new Date(c.verified.at).toLocaleDateString()}:
          shaded {n(c.shadedSqFt)}, checked {n(c.verified.sqFt)}, {c.verified.difference?.words ?? "no difference"}.
        </p>
      ) : (
        <p style={{ margin: 0 }} data-measurement-unverified>
          <span className="badge warn">Measurement not verified</span> The customer shaded their lawn on the website&apos;s instant estimate, and it&apos;s priced from that.
          {e.status === "accepted" ? " Its work goes on the waiting list once it's verified." : " All measurements are verified before any service is scheduled."}
          {" "}Look over their shading and sign it off, or re-measure the lawn and verify with yours.
        </p>
      )}
      {diff && diff.diff !== 0 && (
        <p style={{ margin: "6px 0 0" }} data-check-prices>
          The price stays as {e.status === "accepted" ? "accepted" : "quoted"} unless you change it. <EditPrices e={e} onEdit={onEditPrices} />
        </p>
      )}
      {c.verified ? <details style={{ marginTop: 8 }}><summary>The measurements</summary>{pictures}</details> : pictures}
      {!c.verified && (
        <div className="row" style={{ marginTop: 10, gap: 8, flexWrap: "wrap" }}>
          {c.shading && (
            <button type="button" className="btn primary" disabled={action.busy} data-sign-off
              onClick={() => verify("shading", `Sign off their shading (${n(c.shading!.sizes.lawnSqFt)})? It becomes the property's measurement${e.status === "accepted" ? ", and its work can be scheduled" : ""}.`)}>
              Sign off their shading
            </button>
          )}
          {c.office && (
            <button type="button" className="btn primary" disabled={action.busy} data-verify-office
              onClick={() => verify("office", `Verify with your measurement (${n(c.office!.sizes.lawnSqFt)}${c.office!.difference ? `, ${c.office!.difference.words}` : ""})? It becomes the property's measurement. The price doesn't change by itself.`)}>
              Verify with my measurement
            </button>
          )}
          {!c.office && (
            <button type="button" className="btn" disabled={action.busy} data-remeasure onClick={remeasure}
              title="Open a copy of their shading in Property Measure to correct. Come back here to verify with it">
              Re-measure in Property Measure
            </button>
          )}
        </div>
      )}
    </div>
  );
}
