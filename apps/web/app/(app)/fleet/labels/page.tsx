"use client";
import { Suspense, useEffect, useRef, useState, type CSSProperties } from "react";
import { useSearchParams } from "next/navigation";
import { useAuth } from "@/lib/auth";
import { useApi } from "@/lib/hooks";
import { AssetLabel, type LabelSize } from "@/components/qr";
import { Empty, PageHead } from "@/components/ui";

const SIZES: [LabelSize, string][] = [["large", "Large (4″ × 2″)"], ["small", "Small (2.6″ × 1″)"], ["thermal", "Thermal printer (50 × 30 mm)"]];
const SIZE_KEY = "crewdesk.qrLabelSize";
const NUDGE_KEY = "crewdesk.thermalNudge";
const NUDGE_MAX = 6;
/** A typed nudge in mm: a number, kept to ±6 mm in half millimetres; anything else is 0. */
const toMm = (t: string) => { const n = Number(t.replace(",", ".").replace(/[\u2212\u2013]/g, "-").replace(/[^0-9.\-]/g, "")); return Number.isFinite(n) ? Math.max(-NUDGE_MAX, Math.min(NUDGE_MAX, Math.round(n * 2) / 2)) : 0; };
/**
 * Where a thermal printer starts each label isn't always where the label starts (the office's PM220 starts about 3 mm
 * early, so the print sat high with the QR's top cut off). Moving the QR and words down or across is the office's
 * nudge for that printer, kept on the computer it prints from. The print area inside each label is 47 mm across and
 * 28 mm top to bottom (printed); a move that would take the block past it shrinks the block just enough to stay inside.
 */
const nudgeScale = (x: number, y: number, bodyW: number, bodyH: number) =>
  Math.max(0.5, Math.min(1, (47 - 2 * Math.abs(x)) / bodyW, (28 - 2 * Math.abs(y)) / bodyH));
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
  // Typed text for the two nudges (so a minus sign or "3." can be typed), the mm used from it, and the label block's size.
  const [nudge, setNudge] = useState({ x: "0", y: "0" });
  const [body, setBody] = useState({ w: 47, h: 26 });
  const sheet = useRef<HTMLDivElement>(null);
  useEffect(() => {
    try { const kept = localStorage.getItem(SIZE_KEY); if (SIZES.some(([k]) => k === kept)) setSize(kept as LabelSize); } catch { /* no storage: start on Large */ }
    try {
      const kept = JSON.parse(localStorage.getItem(NUDGE_KEY) ?? "null");
      if (kept && typeof kept === "object") setNudge({ x: String(toMm(String(kept.x ?? 0))), y: String(toMm(String(kept.y ?? 0))) });
    } catch { /* no storage or nothing kept: no nudge */ }
  }, []);
  const pick = (s: LabelSize) => { setSize(s); try { localStorage.setItem(SIZE_KEY, s); } catch { /* not remembered */ } };
  const move = (axis: "x" | "y", text: string) => {
    const next = { ...nudge, [axis]: text };
    setNudge(next);
    try { localStorage.setItem(NUDGE_KEY, JSON.stringify({ x: toMm(next.x), y: toMm(next.y) })); } catch { /* not remembered */ }
  };
  const nx = toMm(nudge.x), ny = toMm(nudge.y);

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
  // The largest label block, in mm (moves and shrinks don't change these, so they're read once the labels are drawn).
  useEffect(() => {
    if (size !== "thermal" || !sheet.current) return;
    const els = [...sheet.current.querySelectorAll<HTMLElement>(".label-body")];
    if (!els.length) return;
    const mm = 25.4 / 96;
    setBody({ w: Math.max(...els.map((e) => e.offsetWidth)) * mm, h: Math.max(...els.map((e) => e.offsetHeight)) * mm });
  }, [size, chosen.length, data]);
  const k = nudgeScale(nx, ny, body.w, body.h);
  const sheetStyle = size === "thermal" ? { "--label-x": `${nx}mm`, "--label-y": `${ny}mm`, "--label-k": k.toFixed(3) } as CSSProperties : undefined;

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
              <li>Printed off centre, or the top of the QR cut off? Move it below, print one, and adjust by half a millimetre at a time.</li>
            </ol>
            <div className="row" style={{ marginTop: 8, gap: 8, alignItems: "center", flexWrap: "wrap" }} data-thermal-nudge>
              <strong>Position on the label</strong>
              <label className="row" style={{ gap: 4, alignItems: "center" }}>Move down
                <input type="text" inputMode="decimal" value={nudge.y} onChange={(e) => move("y", e.target.value)} onBlur={() => move("y", String(ny))} style={{ width: 56 }} aria-label="Move down (mm)" data-nudge-y /> mm
              </label>
              <label className="row" style={{ gap: 4, alignItems: "center" }}>Move right
                <input type="text" inputMode="decimal" value={nudge.x} onChange={(e) => move("x", e.target.value)} onBlur={() => move("x", String(nx))} style={{ width: 56 }} aria-label="Move right (mm)" data-nudge-x /> mm
              </label>
              {(nx !== 0 || ny !== 0) && <button type="button" className="btn sm" onClick={() => { setNudge({ x: "0", y: "0" }); try { localStorage.setItem(NUDGE_KEY, JSON.stringify({ x: 0, y: 0 })); } catch { /* not remembered */ } }}>Reset</button>}
              <span className="muted" style={{ flexBasis: "100%" }}>
                Printing high? Move it down. Low or to the right? Use a minus number (−1 moves it up or left). Up to {NUDGE_MAX} mm, kept on this computer, and the labels below move to match.
                {k < 0.995 ? ` To stay on the label it prints at ${Math.round(k * 100)}% size.` : ""}
              </span>
            </div>
          </div>
        ) : <p className="muted">Tip: use weatherproof vinyl labels for vehicles and outdoor equipment.</p>}
      </div>
      {size === "thermal" && <style>{THERMAL_PAGE}</style>}
      {chosen.length ? (
        <div className={`labelsheet labelsheet-${size}`} ref={sheet} style={sheetStyle}>
          {chosen.map((a) => <AssetLabel key={a.id} asset={a} company={me?.company.name ?? ""} size={size} />)}
        </div>
      ) : <Empty>Select equipment to print labels for.</Empty>}
    </>
  );
}

export default function Page() {
  return <Suspense><Labels /></Suspense>;
}
