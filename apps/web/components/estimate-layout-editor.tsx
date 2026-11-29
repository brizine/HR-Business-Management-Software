"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  ADDONS_SUB, DEFAULT_ESTIMATE_LAYOUT, ESTIMATE_FONTS, ESTIMATE_FONT_LABELS, ESTIMATE_LAYOUT_FILL_INS, ESTIMATE_LOGO_SIZES, ESTIMATE_LOGO_SIZE_LABELS, ESTIMATE_SECTION_HEADINGS,
  ESTIMATE_SECTION_HELP, ESTIMATE_SECTION_NAMES, LOGO_ALIGNS, LOGO_ALIGN_LABELS, MAX_LAYOUT_TEXT_BLOCKS, OFFER_LINE, TOP_AMOUNTS, TOP_AMOUNT_LABELS, cleanEstimateLayout,
  type EstimateLayout, type EstimateLayoutSectionRow,
} from "@crewdesk/shared";
import { apiBlob } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { ErrorBox } from "@/components/ui";

export type SavedLayout = { id: string; name: string; layout: EstimateLayout; isDefault: boolean; isTextDefault: boolean; updatedAt: string; uses: number };

function Section({ title, hint, open = true, children }: { title: string; hint?: string; open?: boolean; children: ReactNode }) {
  return (
    <details className="card inv-sec" open={open}>
      <summary>{title}{hint && <span className="muted"> {hint}</span>}</summary>
      <div className="stack">{children}</div>
    </details>
  );
}
const Check = ({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) => (
  <label className="check"><input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} /> {label}</label>
);

/**
 * The estimate layout editor: the settings on the left, the sample estimate on the right as the customer would see
 * it on a phone or a computer, or as its PDF. `onSave` gets the name and layout.
 */
export function EstimateLayoutEditor({ initial, name: initialName, busy, error, onSave, onCancel }: {
  initial: EstimateLayout; name: string; busy: boolean; error: string | null; onSave: (name: string, layout: EstimateLayout) => void; onCancel: () => void;
}) {
  const [l, setL] = useState<EstimateLayout>(() => cleanEstimateLayout(initial));
  const [name, setName] = useState(initialName);
  const company = useApi<{ id: string; name: string; phone: string | null; email: string | null; website: string | null; hasLogo: boolean }>("/company");
  const [view, setView] = useState<"phone" | "computer" | "pdf">("phone");
  const [offer, setOffer] = useState(true);
  const set = (patch: Partial<EstimateLayout>) => setL((x) => ({ ...x, ...patch }));
  const setSection = (i: number, patch: Partial<EstimateLayoutSectionRow>) => setL((x) => ({ ...x, sections: x.sections.map((s, k) => (k === i ? { ...s, ...patch } : s)) }));
  const move = (i: number, d: -1 | 1) => setL((x) => {
    const j = i + d;
    if (j < 0 || j >= x.sections.length) return x;
    const s = [...x.sections];
    [s[i], s[j]] = [s[j], s[i]];
    return { ...x, sections: s };
  });
  const blocks = l.sections.filter((s) => s.key === "text").length;

  // The page preview: a frame showing the sample estimate, sent the layout as it changes.
  const frame = useRef<HTMLIFrameElement>(null);
  const post = useCallback(() => {
    if (!company.data) return;
    frame.current?.contentWindow?.postMessage({ type: "estimate-layout-preview", layout: l, offer, company: { ...company.data, isTest: false } }, window.location.origin);
  }, [l, offer, company.data]);
  useEffect(() => { post(); }, [post]);
  useEffect(() => {
    const on = (ev: MessageEvent) => { if (ev.origin === window.location.origin && ev.data?.type === "estimate-layout-preview-ready") post(); };
    window.addEventListener("message", on);
    return () => window.removeEventListener("message", on);
  }, [post]);

  // The PDF preview, redrawn a moment after the last change.
  const [pdf, setPdf] = useState<string | null>(null);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const seq = useRef(0);
  useEffect(() => {
    if (view !== "pdf") return;
    const mine = ++seq.current;
    const t = setTimeout(async () => {
      try {
        const { blob } = await apiBlob("/estimate-layouts/preview-pdf", { layout: l, offer });
        if (mine !== seq.current) return;
        setPdf((old) => { if (old) URL.revokeObjectURL(old); return URL.createObjectURL(blob); });
        setPdfError(null);
      } catch (e) { if (mine === seq.current) setPdfError((e as Error).message); }
    }, 450);
    return () => clearTimeout(t);
  }, [l, offer, view]);

  return (
    <div className="inv-editor" data-lkeep>
      <div className="inv-settings stack">
        <div className="card stack">
          <label>Layout name *<input required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} placeholder="Prepay offer, for texts" /></label>
          <ErrorBox error={error} />
          <div className="row">
            <button className="btn primary" disabled={busy || !name.trim()} onClick={() => onSave(name.trim(), l)}>{busy ? "Saving…" : "Save Layout"}</button>
            <button className="btn" onClick={onCancel}>Cancel</button>
            <button className="btn" title="Start again from Crewdesk's standard layout" onClick={() => confirm("Put this layout back to Crewdesk's standard? Your text blocks are taken off.") && setL(DEFAULT_ESTIMATE_LAYOUT)}>Standard Layout</button>
          </div>
        </div>

        <Section title="Logo">
          <Check label="Show the logo on the estimate" checked={l.logo.show} onChange={(show) => set({ logo: { ...l.logo, show } })} />
          {company.data && !company.data.hasLogo && <p className="muted" style={{ margin: 0, fontSize: 13 }}>There&apos;s no logo yet: the owner adds it in <Link href="/settings/company-info">Settings → Company Info</Link>.</p>}
          {l.logo.show && (
            <div className="formgrid">
              <label>Where<select value={l.logo.place} onChange={(e) => set({ logo: { ...l.logo, place: e.target.value as EstimateLayout["logo"]["place"] } })}>{LOGO_ALIGNS.map((p) => <option key={p} value={p}>{LOGO_ALIGN_LABELS[p]}</option>)}</select></label>
              <label>Size<select value={l.logo.size} onChange={(e) => set({ logo: { ...l.logo, size: e.target.value as EstimateLayout["logo"]["size"] } })}>{ESTIMATE_LOGO_SIZES.map((p) => <option key={p} value={p}>{ESTIMATE_LOGO_SIZE_LABELS[p]}</option>)}</select></label>
            </div>
          )}
        </Section>

        <Section title="Look">
          <div className="formgrid">
            <label>Color
              <span className="row" style={{ gap: 6, flexWrap: "nowrap" }}>
                <input type="color" value={l.accent} onChange={(e) => set({ accent: e.target.value })} aria-label="Color" style={{ width: 48, padding: 2 }} />
                <input value={l.accent} maxLength={7} onChange={(e) => /^#[0-9a-f]{6}$/i.test(e.target.value) && set({ accent: e.target.value })} aria-label="Color code" style={{ maxWidth: 110 }} />
              </span>
              <span className="muted field-hint">The buttons, checkboxes, the offer box and the PDF&apos;s headings.</span>
            </label>
            <label>Font<select value={l.font} onChange={(e) => set({ font: e.target.value as EstimateLayout["font"] })}>{ESTIMATE_FONTS.map((f) => <option key={f} value={f}>{ESTIMATE_FONT_LABELS[f]}</option>)}</select></label>
          </div>
        </Section>

        <Section title="Top of the Page">
          <Check label={'"Estimate 1001 for …" above the title (and the numbers on the PDF)'} checked={l.header.number} onChange={(number) => set({ header: { ...l.header, number } })} />
          <Check label="The date and good-until date" checked={l.header.dates} onChange={(dates) => set({ header: { ...l.header, dates } })} />
          <Check label="The service address" checked={l.header.address} onChange={(address) => set({ header: { ...l.header, address } })} />
          <label>Beside the title<select value={l.header.amount} onChange={(e) => set({ header: { ...l.header, amount: e.target.value as EstimateLayout["header"]["amount"] } })}>{TOP_AMOUNTS.map((a) => <option key={a} value={a}>{TOP_AMOUNT_LABELS[a]}</option>)}</select></label>
        </Section>

        <Section title="Sections" hint="top to bottom; the Accept buttons always come last">
          <ul className="plain-list stack" style={{ gap: 10, margin: 0 }}>
            {l.sections.map((s, i) => (
              <li key={s.key === "text" ? s.id : s.key} className="stack el-section" style={{ gap: 6 }}>
                <div className="inv-row">
                  <button type="button" className="btn sm" aria-label={`Move ${ESTIMATE_SECTION_NAMES[s.key]} up`} disabled={i === 0} onClick={() => move(i, -1)}>↑</button>
                  <button type="button" className="btn sm" aria-label={`Move ${ESTIMATE_SECTION_NAMES[s.key]} down`} disabled={i === l.sections.length - 1} onClick={() => move(i, 1)}>↓</button>
                  <input type="checkbox" checked={s.show} onChange={(e) => setSection(i, { show: e.target.checked })} aria-label={`Show ${ESTIMATE_SECTION_NAMES[s.key]}`} />
                  <span className="inv-name wide" title={ESTIMATE_SECTION_HELP[s.key]}>{s.key === "text" ? (s.heading.trim() || "Your text") : ESTIMATE_SECTION_NAMES[s.key]}</span>
                  {s.key === "text" && <button type="button" className="btn sm" aria-label="Take off this text block" onClick={() => setL((x) => ({ ...x, sections: x.sections.filter((_, k) => k !== i) }))}>×</button>}
                </div>
                {s.show && (
                  <div className="stack" style={{ gap: 6, paddingLeft: 30 }}>
                    {s.key === "offer"
                      ? <input value={s.heading} maxLength={160} onChange={(e) => setSection(i, { heading: e.target.value })} placeholder={OFFER_LINE.replace("{{ESTIMATE_VALID_UNTIL}}", "the deadline").replace("{{PREPAY_SAVINGS}}", "5%")} aria-label="The offer box's first line" />
                      : <input value={s.heading} maxLength={160} onChange={(e) => setSection(i, { heading: e.target.value })} placeholder={s.key === "text" ? "Heading" : ESTIMATE_SECTION_HEADINGS[s.key] ? `Heading: ${ESTIMATE_SECTION_HEADINGS[s.key]}` : "Heading (none)"} aria-label={`${ESTIMATE_SECTION_NAMES[s.key]} heading`} />}
                    {s.key === "addons" && <input value={s.body} maxLength={300} onChange={(e) => setSection(i, { body: e.target.value })} placeholder={ADDONS_SUB} aria-label="The line under the add-ons heading" />}
                    {s.key === "text" && <textarea rows={3} maxLength={3000} value={s.body} onChange={(e) => setSection(i, { body: e.target.value })} placeholder="Why prepay? Lock in this year's prices and skip the bills: every application is paid for." aria-label="The text" />}
                  </div>
                )}
              </li>
            ))}
          </ul>
          {blocks < MAX_LAYOUT_TEXT_BLOCKS && <div><button type="button" className="btn" onClick={() => setL((x) => ({ ...x, sections: [...x.sections, { key: "text", id: `t${Date.now().toString(36)}`, show: true, heading: "", body: "" }] }))}>Add a text block</button></div>}
          <p className="muted" style={{ margin: 0, fontSize: 13 }}>Fill-ins for headings and text: {ESTIMATE_LAYOUT_FILL_INS.map((f) => `{{${f}}}`).join(", ")}. A blank heading uses the standard one.</p>
        </Section>

        <Section title="Prices and Totals">
          <Check label={'Each application\'s price ("$52.00 per application")'} checked={l.program.roundPrices} onChange={(roundPrices) => set({ program: { ...l.program, roundPrices } })} />
          <Check label="A package's total for the season" checked={l.program.seasonTotal} onChange={(seasonTotal) => set({ program: { ...l.program, seasonTotal } })} />
          <Check label="The small line under each service (quantity × price, visits, tax)" checked={l.program.lineDetails} onChange={(lineDetails) => set({ program: { ...l.program, lineDetails } })} />
          <Check label="The subtotal" checked={l.totals.subtotal} onChange={(subtotal) => set({ totals: { ...l.totals, subtotal } })} />
        </Section>
      </div>

      <div className="inv-preview card el-preview">
        <div className="row" style={{ justifyContent: "space-between" }}>
          <div className="tabs" role="tablist" aria-label="Preview">
            {(["phone", "computer", "pdf"] as const).map((v) => <button key={v} type="button" role="tab" aria-selected={view === v} onClick={() => setView(v)}>{v === "phone" ? "Phone" : v === "computer" ? "Computer" : "PDF"}</button>)}
          </div>
          <label className="check"><input type="checkbox" checked={offer} onChange={(e) => setOffer(e.target.checked)} /> A prepay offer</label>
        </div>
        {view === "pdf" ? (
          <>
            <ErrorBox error={pdfError} />
            {pdf ? <iframe className="inv-frame" title="Estimate PDF preview" src={`${pdf}#toolbar=0&navpanes=0&view=FitH`} /> : <p className="muted">Drawing the preview…</p>}
          </>
        ) : (
          <div className={`el-frame-wrap ${view}`}>
            <iframe ref={frame} className="el-frame" title="Estimate page preview" src="/estimate/preview" onLoad={post} />
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * Picking an estimate's look (Resources → Estimate Layouts): one for when it's opened from an email (and its PDF),
 * one for when it's opened from a text. Blank: the company's default.
 */
export function LayoutPicks({ layoutId, textLayoutId, onChange }: { layoutId: string; textLayoutId: string; onChange: (v: { layoutId: string; textLayoutId: string }) => void }) {
  const list = useApi<SavedLayout[]>("/estimate-layouts");
  const rows = list.data ?? [];
  const emailDefault = rows.find((l) => l.isDefault)?.name;
  const textDefault = rows.find((l) => l.isTextDefault)?.name ?? (layoutId ? "the email one" : emailDefault);
  return (
    <>
      <label>Layout from an email
        <select value={layoutId} onChange={(e) => onChange({ layoutId: e.target.value, textLayoutId })}>
          <option value="">Company default{emailDefault ? ` (${emailDefault})` : " (Crewdesk's standard)"}</option>
          {rows.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select>
        <span className="muted field-hint">The page the email&apos;s link opens, and the PDF. <Link href="/estimate-layouts">Estimate Layouts</Link></span>
      </label>
      <label>Layout from a text
        <select value={textLayoutId} onChange={(e) => onChange({ layoutId, textLayoutId: e.target.value })}>
          <option value="">Company default{textDefault ? ` (${textDefault})` : " (Crewdesk's standard)"}</option>
          {rows.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select>
        <span className="muted field-hint">The page a text&apos;s link opens, on a phone.</span>
      </label>
    </>
  );
}
