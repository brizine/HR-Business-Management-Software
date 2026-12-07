"use client";
import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { api } from "@/lib/api";
import { COLORS, MeasurePicture, ZONES, type ImagerySources, type Measurement } from "@/components/property-image";

type Lawn = {
  company: string; address: string;
  sizes: { front: number | null; back: number | null; other: number | null; total: number | null };
  measurement: Measurement; sources: ImagerySources;
};
const n = (v: number) => Math.round(v).toLocaleString("en-US");

/**
 * The lawn picture a tech opens from a stop in the phone app: the property's measurement drawn over the aerial photo,
 * with its sizes. It opens from a link that works for a few minutes, with no sign-in, and can be pinched and dragged.
 * The office sees the same picture on the property's page.
 */
function LawnPicture() {
  const t = useSearchParams().get("t") ?? "";
  const [data, setData] = useState<Lawn | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!t) { setError("Open the lawn picture from the stop in Crewdesk."); return; }
    api<Lawn>(`/public/lawn?t=${encodeURIComponent(t)}`).then(setData, (e) => setError((e as Error).message));
  }, [t]);
  useEffect(() => { if (data) document.title = `Lawn picture: ${data.address}`; }, [data]);
  if (error) return <main className="lawn-page" role="alert"><h1>This picture isn&apos;t available</h1><p className="muted" style={{ margin: 0 }}>{error}</p></main>;
  if (!data) return <main className="lawn-page"><p className="muted">Loading…</p></main>;
  const shapes = data.measurement.shapes ?? [];
  const has = (test: (s: (typeof shapes)[number]) => boolean) => shapes.some(test);
  const sizes: [string, number | null][] = [["Front", data.sizes.front], ["Back", data.sizes.back], ["Other", data.sizes.other], ["Total", data.sizes.total]];
  return (
    <main className="lawn-page" data-lawn-picture>
      <div>
        <h1>{data.address}</h1>
        <p className="muted" style={{ margin: "2px 0 0", fontSize: 13 }}>{data.company} · measured {new Date(data.measurement.updatedAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}</p>
      </div>
      <dl className="lawn-sizes" data-lawn-sizes>
        {/* "Other" of a square foot or two is only the rounding between front, back and total. */}
        {sizes.filter(([k, v]) => v != null && (k !== "Other" || v >= 5)).map(([k, v]) => <div key={k}><dt>{k}</dt>{" "}<dd>{n(v!)} sq ft</dd></div>)}
      </dl>
      <MeasurePicture m={data.measurement} sources={data.sources} moves height="min(70vh, 640px)" />
      <ul className="lawn-key" aria-label="What the colors mean">
        {has((s) => s.kind === "turf" && s.zone === "front") && <li><i style={{ background: ZONES.front }} />Front lawn</li>}
        {has((s) => s.kind === "turf" && s.zone === "back") && <li><i style={{ background: ZONES.back }} />Back lawn</li>}
        {has((s) => s.kind === "turf" && !s.zone) && <li><i style={{ background: COLORS.turf }} />Treated area</li>}
        {has((s) => s.kind === "cut") && <li><i style={{ background: COLORS.cut }} />Left out (beds, the house, a pool)</li>}
        {has((s) => s.kind === "line") && <li><i style={{ background: COLORS.line }} />A measured line</li>}
      </ul>
      <p className="muted" style={{ margin: 0, fontSize: 12 }}>Pinch to zoom, drag to move. This link stops working after a few minutes; open it again from the stop.</p>
    </main>
  );
}

export default function LawnPicturePage() {
  return <Suspense fallback={<main className="lawn-page"><p className="muted">Loading…</p></main>}><LawnPicture /></Suspense>;
}
