"use client";
import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useAuth } from "@/lib/auth";
import { useApi } from "@/lib/hooks";
import { AssetLabel, type LabelSize } from "@/components/qr";
import { Empty, PageHead } from "@/components/ui";

const SIZES: [LabelSize, string][] = [["large", "Large (4″ × 2″)"], ["small", "Small (2.6″ × 1″)"], ["thermal", "Thermal printer (50 × 30 mm)"]];
const SIZE_KEY = "crewdesk.qrLabelSize";
/**
 * A thermal label printer feeds one label at a time, so each label is a page of its own, 50 × 30 mm (2″ × 1.18″).
 * The page size isn't set here: the printer's own 50 × 30 mm paper size is picked in the print box. A size set here
 * that is wider than tall makes Chrome send the page as landscape and lock its Layout choice, and label printers
 * (the Nelko PM220) then turn it sideways across two labels. Without it, Layout stays the office's choice.
 * The page is narrow, which brings in the phone layout's padding: that is taken off too, or the first label would
 * start 16px down and spill onto a blank second page.
 */
const THERMAL_PAGE = "@media print { @page { margin: 0 !important; }"
  + " html, body, .app, .shell, .main, .layout-page { margin: 0 !important; padding: 0 !important; gap: 0 !important; } }";

/**
 * Print sheet of QR labels: on plain paper or adhesive label sheets (large or small), or one label per page on a
 * 50 × 30 mm (2″ × 1.18″) thermal label printer. The size chosen is remembered on this computer, so the one by the label printer
 * opens on Thermal.
 */
function Labels() {
  const { me } = useAuth();
  const ids = useSearchParams().get("ids")?.split(",");
  const { data } = useApi<any[]>("/assets");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [size, setSize] = useState<LabelSize>("large");
  useEffect(() => {
    try { const kept = localStorage.getItem(SIZE_KEY); if (SIZES.some(([k]) => k === kept)) setSize(kept as LabelSize); } catch { /* no storage: start on Large */ }
  }, []);
  const pick = (s: LabelSize) => { setSize(s); try { localStorage.setItem(SIZE_KEY, s); } catch { /* not remembered */ } };

  useEffect(() => {
    if (data) setSelected(new Set(data.filter((a) => (ids ? ids.includes(a.id) : a.status !== "retired")).map((a) => a.id)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  const toggle = (id: string) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelected(next);
  };
  const chosen = (data ?? []).filter((a) => selected.has(a.id));

  return (
    <>
      <div className="noprint">
        <PageHead title="QR Labels" sub="Stick one on each vehicle or piece of equipment. Anyone can scan it with a phone camera.">
          <select value={size} onChange={(e) => pick(e.target.value as LabelSize)} style={{ width: 230 }} aria-label="Label size" data-label-size>
            {SIZES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
          <button className="btn primary" disabled={!chosen.length} onClick={() => window.print()}>Print {chosen.length} label{chosen.length === 1 ? "" : "s"}</button>
        </PageHead>
        <div className="card row">
          {data?.map((a) => (
            <label key={a.id} className="check" style={{ marginRight: 12 }}>
              <input type="checkbox" checked={selected.has(a.id)} onChange={() => toggle(a.id)} /> {a.name}
            </label>
          ))}
        </div>
        {size === "thermal" ? (
          <div className="notice" data-thermal-note>
            <strong>Thermal printer:</strong> each label prints as a page of its own, 50 × 30 mm (2″ × 1.18″). In the print box:
            <ol style={{ margin: "6px 0 0", paddingLeft: 20 }}>
              <li><strong>Destination:</strong> the label printer (for example the PM220).</li>
              <li><strong>More settings → Paper size:</strong> the 50 × 30 mm label. If it isn&apos;t listed, add it in the printer&apos;s <strong>Printing Preferences</strong> in Windows with <strong>Width 50 mm</strong> (across the roll) and <strong>Height 30 mm</strong> (along the roll), not the other way round, then close and reopen Chrome.</li>
              <li><strong>Layout: Portrait</strong>, <strong>Margins: None</strong>, <strong>Scale: Default</strong>.</li>
              <li>If a label comes out sideways or across two labels, switch <strong>Layout</strong> to <strong>Landscape</strong>. Chrome remembers these for the printer.</li>
              <li>If the label prints small and off to one side, and feeds a blank label after it, the paper size is the wrong way round (30 mm across, 50 mm long): in Printing Preferences make it Width 50 mm, Height 30 mm, set it as the default, and reopen Chrome.</li>
              <li>If each print feeds extra blank labels, the paper size is longer than one label: check step 2 shows 50 × 30 mm, and set the same size as the default in the printer&apos;s Printing Preferences. Still blank ones after that? Press the printer&apos;s feed button once with the roll in, so it finds the gap between labels.</li>
            </ol>
          </div>
        ) : <p className="muted">Tip: use weatherproof vinyl labels for vehicles and outdoor equipment.</p>}
      </div>
      {size === "thermal" && <style>{THERMAL_PAGE}</style>}
      {chosen.length ? (
        <div className={`labelsheet labelsheet-${size}`}>
          {chosen.map((a) => <AssetLabel key={a.id} asset={a} company={me?.company.name ?? ""} size={size} />)}
        </div>
      ) : <Empty>Select equipment to print labels for.</Empty>}
    </>
  );
}

export default function Page() {
  return <Suspense><Labels /></Suspense>;
}
