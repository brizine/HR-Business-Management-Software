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
              <li><strong>Paper size: 50 × 30 mm</strong>, Width 50 mm (across the roll) and Height 30 mm (along it), not the other way round.
                <ul style={{ margin: "2px 0", paddingLeft: 18 }}>
                  <li><strong>On a Mac:</strong> click <strong>Print using system dialog</strong> at the bottom of the print box (or press ⌥⌘P). Under <strong>Paper Size</strong> choose <strong>Manage Custom Sizes…</strong>, click <strong>+</strong>, enter Width 50 mm and Height 30 mm, set <strong>Non-Printable Area</strong> to User defined with all four at 0, and click OK. Pick that size, keep <strong>Scale</strong> at 100% and print. The Mac keeps the size for next time.</li>
                  <li><strong>On Windows:</strong> add it in the printer&apos;s <strong>Printing Preferences</strong> and set it as the default, close and reopen Chrome, then pick it under <strong>More settings → Paper size</strong>.</li>
                </ul>
              </li>
              <li><strong>Layout: Portrait</strong>, <strong>Margins: None</strong>, <strong>Scale: Default</strong> (100%).</li>
              <li>Comes out sideways or across two labels? Switch <strong>Layout</strong> (Orientation on a Mac) to <strong>Landscape</strong>.</li>
              <li>Comes out small and off to one side, with a blank label after it? The paper size is the wrong way round (30 mm across, 50 mm long): make it Width 50 mm, Height 30 mm.</li>
              <li>Feeds extra blank labels? The paper size is longer than one label: check it&apos;s 50 × 30 mm. Still blank ones? Press the printer&apos;s feed button once with the roll in, so it finds the gap between labels.</li>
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
