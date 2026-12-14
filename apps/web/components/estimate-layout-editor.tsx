"use client";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ESTIMATE_BLOCK_HELP, ESTIMATE_BLOCK_LABELS, ESTIMATE_HIDDEN_BLOCKS, ESTIMATE_PAGE_BOXES, ESTIMATE_WORDS, followUpWords, TEMPLATE_TAGS, brandHeaderRow, estimateLayoutTags, estimateStarters, newEstimateBlock,
  type DocBlockType, type EmailDesign, type SavedRow,
} from "@crewdesk/shared";
import { api, apiBlob } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { ErrorBox } from "@/components/ui";
import { EmailBuilder, type BuilderKit, type Field } from "@/components/email-builder";
import { useFieldTags } from "@/components/custom-fields";
import { SampleBlock, acceptBlockOf, estimateFlow, previewScreens, sampleEstimateData, stepOfWord, type FlowStep, type PreviewScreen } from "@/components/estimate-doc";
import type { PortalCompany } from "@/components/portal";

export type SavedLayout = { id: string; name: string; design: EmailDesign; isDefault: boolean; isTextDefault: boolean; isOfferDefault: boolean; isOfferTextDefault: boolean; updatedAt: string; uses: number };
type RowsInfo = { rows: (SavedRow & { usedIn?: number })[]; brandColor: string | null; companyName: string; logoUrl: string | null };

/* ───────────── The estimate's blocks in the builder ───────────── */

const PAD: Field[] = [{ t: "section", label: "BLOCK OPTIONS" }, { t: "padding", prefix: "pad", label: "Padding" }, { t: "hide", k: "hideOn", label: "Hide on" }];
const HEAD: Field[] = [
  { t: "section", label: "HEADING" }, { t: "rich", k: "heading", label: "Heading", single: true, placeholder: "No heading", hint: "Bold, colors, links and merge tags such as {{CUSTOMER_FIRST_NAME}} are on the toolbar while you type." },
  { t: "color", k: "headingColor", label: "Heading color" }, { t: "num", k: "headingSize", label: "Heading size", min: 10, max: 40 },
];
/** The lines' colors (Program and Add-ons): the services' names and their prices. Blank: the page's own. */
const LINE_COLORS: Field[] = [{ t: "section", label: "COLORS" }, { t: "color", k: "color", label: "Text color", hint: "The services' names." }, { t: "color", k: "priceColor", label: "Price color" }];
const PRICES: Field[] = [
  { t: "section", label: "PRICES" }, { t: "toggle", k: "roundPrices", label: "Each application's price" }, { t: "toggle", k: "seasonTotal", label: "A package's season total" },
  { t: "toggle", k: "lineDetails", label: "The small line under each service" },
  { t: "toggle", k: "roundTiming", label: "Roughly when each application is (months)" },
];
/** A block's fixed words, from the shared list: blank keeps the standard words, shown greyed in the box. */
const WHERE = { page: "On the page only.", pdf: "On the PDF only.", both: "" } as const;
/** The groups of words edited in the Accept Buttons' steps (each on the screen it shows on), not with their block. */
const STEP_GROUPS = ["ONCE IT'S ANSWERED", "AFTER A BUTTON IS PRESSED", "CARD ON FILE STEP", "THANK-YOU PAGE", "MESSAGE SENT PAGE", "DECLINED PAGE", "THE PAGES AFTER AN ANSWER"];
const words = (type: DocBlockType, title = "WORDING"): Field[] => {
  const out: Field[] = [];
  let group = "";
  for (const w of ESTIMATE_WORDS[type]) {
    if (w.group && STEP_GROUPS.includes(w.group)) continue;
    const g = w.group ?? title;
    if (g !== group) { out.push({ t: "section", label: g }); group = g; }
    out.push({ t: "text", k: w.k, label: w.label, tags: true, placeholder: w.std, hint: WHERE[w.on] || undefined });
  }
  return out;
};
const ALIGN: Field = { t: "align3", k: "align", label: "Align" };
/** The words under Notes or Terms: each estimate's own, or typed here for every estimate with the layout. */
const bodyText = (what: "notes" | "terms", tag: string): Field[] => [
  { t: "section", label: "TEXT" },
  { t: "rich", k: "body", label: "Text", placeholder: `Each estimate's own ${what}`,
    hint: `Blank: each estimate's own ${what} (typed on the estimate or its template). Typed here, every estimate with this layout shows these words instead; add ${tag} from Merge tags to keep the estimate's own ${what} in them. Bold, colors, links and merge tags are on the toolbar while you type.` },
];

const FIELDS: Record<DocBlockType, Field[]> = {
  est_header: [
    { t: "rich", k: "title", label: "Title", single: true, placeholder: "Each estimate's own title",
      hint: "Blank: each estimate's own title (or \"Estimate\" and its number). Typed here, every estimate with this layout shows these words; add {{ESTIMATE_TITLE}} from Merge tags to keep the estimate's own title in them. Bold, colors and merge tags are on the toolbar while you type." },
    { t: "toggle", k: "number", label: "Estimate number and customer" }, { t: "toggle", k: "dates", label: "Date and good-until date" }, { t: "toggle", k: "address", label: "Service address" },
    { t: "toggle", k: "company", label: "Your name and address (PDF)" },
    { t: "select", k: "amount", label: "Beside the title", options: [["total", "The total"], ["none", "Nothing"]] }, ALIGN,
    { t: "section", label: "TEXT" }, { t: "num", k: "titleSize", label: "Title size", min: 14, max: 48 }, { t: "color", k: "titleColor", label: "Title color" }, { t: "color", k: "color", label: "Text color" },
    { t: "color", k: "amountColor", label: "Total's color", hint: "The total beside the title." },
    ...words("est_header"),
    { t: "section", label: "ONCE IT'S ANSWERED" },
    { t: "note", text: "The lines under the header when an answered estimate is opened again, or once it has run out, are changed in the Accept Buttons' steps, each on its own screen: click one of those lines on the page, or the Accept Buttons and pick the step. So are the pages a customer goes to once they've answered (the card page, the thank-you page, message sent and declined)." },
    ...PAD,
  ],
  est_offer: [
    { t: "rich", k: "heading", label: "First line", single: true, placeholder: "Prepay by (the deadline) and save (the discount).", hint: "Blank: the standard line. Bold, colors and merge tags are on the toolbar while you type." },
    ALIGN, { t: "color", k: "bg", label: "Background", hint: "" }, { t: "color", k: "color", label: "Text color" }, { t: "num", k: "radius", label: "Rounded corners", min: 0, max: 30 },
    ...words("est_offer"), ...PAD,
  ],
  est_program: [...HEAD, ALIGN, ...PRICES, ...LINE_COLORS, ...words("est_program"), ...PAD],
  est_addons: [...HEAD, { t: "rich", k: "sub", label: "Line under the heading", single: true, placeholder: "No line" }, ALIGN, ...PRICES, ...LINE_COLORS, ...words("est_addons"), ...PAD],
  est_totals: [
    { t: "section", label: "SHOW" },
    { t: "toggle", k: "subtotal", label: "Subtotal line", hint: "Off: the Total shows alone (when there's no sales tax, the subtotal only repeats it). A discount still shows on its own line." },
    { t: "select", k: "align", label: "Where the totals sit", options: [["full", "Across the block"], ["left", "Left"], ["center", "Center"], ["right", "Right"]] },
    { t: "section", label: "COLORS" }, { t: "color", k: "color", label: "Text color", hint: "The rows' names and amounts." }, { t: "color", k: "totalColor", label: "Total's color", hint: "The Total (and If you prepay) line." },
    ...words("est_totals"), ...PAD,
  ],
  est_notes: [...HEAD, ...bodyText("notes", "{{ESTIMATE_NOTES}}"), ALIGN, { t: "color", k: "color", label: "Text color" }, ...PAD],
  est_terms: [...HEAD, ...bodyText("terms", "{{ESTIMATE_TERMS}}"), ALIGN, { t: "color", k: "color", label: "Text color" }, ...PAD],
  est_accept: [
    { t: "section", label: "BUTTONS" },
    { t: "toggle", k: "showChanges", label: "Ask for changes button", def: true },
    { t: "toggle", k: "showDecline", label: "Decline button", def: true },
    { t: "toggle", k: "showPayg", label: "Pay As We Go button (prepay offers)", def: true },
    { t: "align3", k: "align", label: "Align", hint: "" },
    { t: "section", label: "BUTTON WORDS" }, { t: "text", k: "acceptText", label: "Accept", tags: true, placeholder: "Accept", hint: "On regular estimates." },
    { t: "text", k: "prepayText", label: "Pre Pay", tags: true, placeholder: "Pre Pay", hint: "On prepay offers: the prepay choice and its button." },
    { t: "text", k: "paygText", label: "Pay As We Go", tags: true, placeholder: "Pay As We Go", hint: "On prepay offers." },
    { t: "text", k: "changesText", label: "Ask for changes", tags: true, placeholder: "Ask for changes" }, { t: "text", k: "declineText", label: "Decline", tags: true, placeholder: "Decline", hint: "Ask for changes and Decline show on regular estimates only." },
    { t: "section", label: "BUTTON COLORS" }, { t: "color", k: "bg", label: "Accept and Pre Pay button", hint: "Blank: the accent color (Settings)." }, { t: "color", k: "color", label: "Accept and Pre Pay button words" },
    { t: "color", k: "otherBg", label: "Other buttons" }, { t: "color", k: "otherColor", label: "Other buttons' words" }, { t: "num", k: "radius", label: "Rounded corners", min: 0, max: 30 },
    { t: "section", label: "ON A PREPAY OFFER" }, { t: "toggle", k: "choices", label: "Both choices with their prices, above the buttons" },
    { t: "rich", k: "acceptSub", label: "Under Pre Pay", single: true, placeholder: "Prepay now and save (the dollar saving for what they've ticked).", hint: "Blank: the standard line, with the live saving." },
    { t: "rich", k: "paygSub", label: "Under Pay As We Go", single: true, placeholder: "Billed as each service is done." },
    { t: "rich", k: "note", label: "Line under the buttons", placeholder: "Your service renews automatically each year. To make changes or cancel, please call or email us (with your phone and email).", hint: "Bold, colors, links and merge tags such as {{COMPANY_PHONE}} are on the toolbar while you type." },
    ...words("est_accept"), ...PAD,
  ],
};
/* ───────────── The buttons' steps ───────────── */

/** Words shown on more than one box: changing them changes every box. */
const SHARED_WORDS: Record<string, string> = {
  backText: "On every box a button opens.", nameLabel: "On every box that asks for a name.", noteLabel: "On every box that asks for a name.",
  acceptText: "The Accept button on the page says this too.", declineText: "The Decline button on the page says this too.",
  prepayText: "The Pre Pay button on the page says this too.", paygText: "The Pay As We Go button on the page says this too.",
  cardPending: "In place of the thanks, until a card or bank account is on file.",
  viewEstimateText: "On every page after an answer: it shows the estimate again.",
  cardThanks: "Above the thank-you page's heading, once a card or bank account was just saved.",
};
/** A word's box on a step: its label, what it says when left blank, and where else it shows. */
function wordField(type: "est_accept" | "est_header", k: string, follow: Record<string, string>): Field {
  // A page's box of formatted words (bold, colors, links, lists, merge tags).
  const box = ESTIMATE_PAGE_BOXES.find((x) => x.k === k);
  if (box) {
    return { t: "rich", k, label: box.label, placeholder: box.std.replace(/<[^>]*>/g, ""),
      hint: k === "cardBox" ? "Above the secure card form. Blank: these standard words (or the older one-line words, if this layout had them). Bold, colors, links and merge tags are on the toolbar while you type."
        : "Blank: these standard words. Bold, colors, links and merge tags such as {{COMPANY_PHONE}} are on the toolbar while you type." };
  }
  const w = ESTIMATE_WORDS[type].find((x) => x.k === k);
  const std = follow[k] ?? w?.std ?? "";
  const label = k === "acceptText" ? "Accept button" : k === "declineText" ? "Decline button" : k === "prepayText" ? "Pre Pay heading and button" : k === "paygText" ? "Pay As We Go heading and button"
    : w?.label ?? k;
  const hint = SHARED_WORDS[k] ?? (k in follow && k !== "acceptText" ? "Blank: these words, which follow the button's own words once it's renamed." : undefined);
  return { t: "text", k, label, tags: true, placeholder: std, hint };
}
/** The keys the buttons' own step holds (clicking one of these on the first screen stays there). */
const BUTTON_KEYS = new Set(["acceptText", "prepayText", "paygText", "changesText", "declineText", "acceptSub", "paygSub", "note", "acceptOnline", "scanText", "acceptedBy", "signDate"]);

/**
 * The steps as a flow chart: the buttons, then each button's box and what follows it, in a line, and the screen once
 * it has run out. The open step is marked; clicking another opens its screen and its words.
 */
function FlowNav({ flow, open, onOpen }: { flow: FlowStep[]; open: PreviewScreen; onOpen: (k: PreviewScreen) => void }) {
  const byKey = new Map(flow.map((x) => [x.key, x]));
  const chain = (k: PreviewScreen, seen = new Set<PreviewScreen>()): FlowStep[] => {
    const x = byKey.get(k);
    if (!x || seen.has(k)) return [];
    seen.add(k);
    return [x, ...(x.next[0] ? chain(x.next[0], seen) : [])];
  };
  const start = byKey.get("start")!;
  const node = (x: FlowStep, i: number) => (
    <button key={`${x.key}-${i}`} type="button" className={`ef-node${x.key === open ? " on" : ""}`} data-flow-step={x.key} aria-current={x.key === open ? "step" : undefined} title={x.label} onClick={() => onOpen(x.key)}>{x.short}</button>
  );
  const loose = flow.filter((x) => !x.from && x.key !== "start");
  return (
    <div className="ef-flow" data-estimate-flow>
      <div className="eb-section">STEPS A CUSTOMER GOES THROUGH</div>
      <div className="ef-row">{node(start, 0)}</div>
      {start.next.map((k) => (
        <div key={k} className="ef-row ef-branch">
          <span className="ef-arrow" aria-hidden="true">↳</span>
          {chain(k).map((x, i) => <span key={`${x.key}-${i}`} className="ef-step">{i > 0 && <span className="ef-arrow" aria-hidden="true">→</span>}{node(x, i)}</span>)}
        </div>
      ))}
      {loose.map((x, i) => <div key={x.key} className="ef-row ef-loose">{node(x, i)}</div>)}
    </div>
  );
}
/** Under a step's words: the step before it and the steps it leads to. */
function FlowNext({ flow, step, onOpen }: { flow: FlowStep[]; step: FlowStep; onOpen: (k: PreviewScreen) => void }) {
  const label = (k: PreviewScreen) => flow.find((x) => x.key === k)?.label ?? k;
  const next = step.next.filter((k) => flow.some((x) => x.key === k));
  return (
    <div className="ef-next">
      {next.map((k) => <button key={k} type="button" className="eb-primary" data-flow-next={k} onClick={() => onOpen(k)}>Next: {label(k)} →</button>)}
      {step.from && <button type="button" className="eb-plain" data-flow-back={step.from} onClick={() => onOpen(step.from!)}>← {label(step.from)}</button>}
      {!next.length && <small>The last step after this button.</small>}
    </div>
  );
}

const ICONS: Record<DocBlockType, string> = {
  est_header: "M4 4h16v6H4zM4 14h10M4 18h7",
  est_offer: "M12 2l2.5 2.5H18v3.5l2.5 2.5L18 13v3.5h-3.5L12 19l-2.5-2.5H6V13l-2.5-2.5L6 8V4.5h3.5zM9 13l6-6M9.5 7.5h.01M14.5 12.5h.01",
  est_program: "M3 6l2 2 3-3M10 7h11M3 13l2 2 3-3M10 14h11M10 20h11",
  est_addons: "M4 4h6v6H4zM14 7h7M4 14h6v6H4zM14 17h7",
  est_totals: "M5 3h14v18H5zM8 7h8M8 11h8M8 15h4M14 15h2M8 18h8",
  est_notes: "M6 3h9l4 4v14H6zM9 10h7M9 14h7M9 18h4",
  est_terms: "M6 3h12v18H6zM9 7h6M9 11h6M9 15h3M13 17l2 2 3-4",
  est_accept: "M3 8h18v8H3zM8 12l2 2 4-4",
};
const SETTINGS: Field[] = [
  { t: "section", label: "DESIGN SETTINGS" }, { t: "num", k: "width", label: "Content area width", min: 480, max: 900, step: 10, unit: "px" },
  { t: "select", k: "align", label: "Content area alignment", options: [["left", "LEFT"], ["center", "CENTER"]] }, { t: "color", k: "bg", label: "Background color" },
  { t: "color", k: "contentBg", label: "Content area background color" }, { t: "font", k: "font", label: "Default font" }, { t: "color", k: "linkColor", label: "Link color" },
  { t: "color", k: "accent", label: "Accent color", hint: "Buttons, checkboxes and the offer box." },
];

/** The PDF of the sample estimate in the design as it stands, redrawn a moment after the last change. */
function PdfPreview({ design, offer }: { design: EmailDesign; offer: boolean }) {
  const [pdf, setPdf] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);
  useEffect(() => {
    const mine = ++seq.current;
    const t = setTimeout(async () => {
      try {
        const { blob } = await apiBlob("/estimate-layouts/preview-pdf", { design, offer });
        if (mine !== seq.current) return;
        setPdf((old) => { if (old) URL.revokeObjectURL(old); return URL.createObjectURL(blob); });
        setError(null);
      } catch (e) { if (mine === seq.current) setError((e as Error).message); }
    }, 450);
    return () => clearTimeout(t);
  }, [design, offer]);
  return (
    <div className="el-pdf">
      <ErrorBox error={error} />
      {pdf ? <><iframe className="inv-frame" title="Estimate PDF preview" src={`${pdf}#toolbar=0&navpanes=0&view=FitH`} /><a className="btn" href={pdf} target="_blank" rel="noreferrer">Open the PDF in a new tab</a></> : <p className="muted">Drawing the PDF…</p>}
    </div>
  );
}

/**
 * The estimate layout editor: the email template builder, with the estimate's blocks on its Content tab (drag them
 * anywhere, in columns, beside pictures and text), its settings on the left and the page on the right: on a
 * computer, on a phone, or as the PDF. The stage shows a made-up estimate (a prepay offer, or a regular one).
 */
export function EstimateLayoutEditor({ initial, name: initialName, busy, error, onSave, onCancel }: {
  initial: EmailDesign; name: string; busy: boolean; error: string | null; onSave: (name: string, design: EmailDesign) => void; onCancel: () => void;
}) {
  const [design, setDesign] = useState<EmailDesign>(initial);
  const [name, setName] = useState(initialName);
  const [offer, setOffer] = useState(true);
  const company = useApi<{ id: string; name: string; phone: string | null; email: string | null; website: string | null; hasLogo: boolean }>("/company");
  const rows = useApi<RowsInfo>("/templates/rows");
  const portalCompany: PortalCompany = { id: company.data?.id ?? "", name: company.data?.name ?? "", phone: company.data?.phone ?? null, email: company.data?.email ?? null, website: company.data?.website ?? null, hasLogo: !!company.data?.hasLogo, isTest: false };
  // Which screen the stage shows: before an answer, a box a button opens, or the page once it's answered.
  const [screen, setScreen] = useState<PreviewScreen>("start");
  const acceptP = acceptBlockOf(design)?.p ?? {};
  const screens = previewScreens(acceptP, offer);
  const shownScreen = screens.some((x) => x.key === screen) ? screen : "start";
  const flow = estimateFlow(acceptP, offer);
  const step = flow.find((x) => x.key === shownScreen) ?? flow[0];
  const sample = useMemo(() => sampleEstimateData(portalCompany, offer, shownScreen), [offer, company.data, shownScreen]); // eslint-disable-line react-hooks/exhaustive-deps
  // The headings of the boxes the buttons open follow the buttons' words: their boxes say so.
  const follow = followUpWords(acceptP) as unknown as Record<string, string>;
  const fieldsFor = (type: DocBlockType): Field[] => FIELDS[type].map((f) => {
    if (f.t !== "text") return f;
    if (f.k === "acceptHeading" || f.k === "changesHeading" || f.k === "declineHeading") return { ...f, placeholder: follow[f.k], hint: "Blank: the button's own words once you've changed them, else the standard heading." } as Field;
    if (f.k === "changesLead") return { ...f, placeholder: follow.changesLead, hint: "Then their message, in quotes." };
    if (f.k === "changesPrompt" || f.k === "changesNote") return { ...f, placeholder: follow[f.k], hint: "Blank: these standard words, which change to suit once the Ask for changes button is renamed." };
    return f;
  });
  const starters = useMemo(() => estimateStarters({ logoUrl: rows.data?.logoUrl ?? null, name: company.data?.name ?? rows.data?.companyName ?? "", phone: company.data?.phone ?? null, email: company.data?.email ?? null, color: rows.data?.brandColor }), [rows.data, company.data]);
  // Only the merge tags an estimate fills in (no invoice, work order or payment ones), named as the emails name them.
  const fieldTags = useFieldTags();
  const tags = useMemo(() => estimateLayoutTags([...TEMPLATE_TAGS, ...fieldTags]).map((t) => ({ tag: t.tag, label: t.tag.replace(/_/g, " ") })), [fieldTags]);
  const kit: BuilderKit = {
    title: "Estimate",
    tags,
    blocks: (Object.keys(FIELDS) as DocBlockType[]).map((type) => ({ type, label: ESTIMATE_BLOCK_LABELS[type], help: ESTIMATE_BLOCK_HELP[type], icon: ICONS[type], fields: fieldsFor(type), make: () => newEstimateBlock(type), once: true })),
    render: (b, d) => <SampleBlock b={b} design={d} data={sample} screen={shownScreen} />,
    hide: ESTIMATE_HIDDEN_BLOCKS,
    settings: SETTINGS,
    // The Accept Buttons are edited a step at a time, each on its own screen: the buttons, the box each one opens, and
    // the lines under the header once it's answered (those are the Estimate Header's words, shown on that step).
    steps: (b, d) => {
      if (b.type !== "est_accept") return null;
      const hasHeader = d.rows.some((r) => r.columns.some((c) => c.blocks.some((x) => x.type === "est_header")));
      const groups = step.words === "buttons"
        ? [{ fields: fieldsFor("est_accept") }]
        : step.words.map((g) => (g.type === "est_header" && !hasHeader
          ? { fields: [{ t: "note", text: "These words are under the Estimate Header: add that block to the page to change them." } as Field] }
          : { type: g.type, fields: g.keys.map((k) => wordField(g.type, k, follow)) }));
      return {
        title: step.label.toUpperCase(),
        nav: <FlowNav flow={flow} open={step.key} onOpen={setScreen} />,
        groups: [...groups, { fields: [{ t: "note", text: <FlowNext flow={flow} step={step} onOpen={setScreen} /> } as Field] }],
      };
    },
    // A word clicked on the page opens the step it's on (and, for the lines under the header once answered, the
    // Accept Buttons' panel, where those steps are).
    onWord: (b, word, d) => {
      const accept = d.rows.flatMap((r) => r.columns.flatMap((c) => c.blocks)).find((x) => x.type === "est_accept");
      if (b.type === "est_accept" && step.key === "start" && BUTTON_KEYS.has(word)) return;
      const at = stepOfWord(flow, word, step.key);
      if (!at) return;
      setScreen(at);
      return b.type === "est_header" && accept ? accept.id : undefined;
    },
    // The Mobile view changes phones only, and the PDF view the PDF only: each starts from the Desktop view.
    views: [{ key: "pdf", title: "PDF", icon: "", render: (d) => <PdfPreview design={d} offer={offer} />, edits: "pdf" }],
  };
  return (
    <div className="stack">
      <div className="card el-bar">
        <label>Layout name *<input required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} placeholder="Prepay offer, for texts" /></label>
        <label>Start from
          <select value="" onChange={(e) => { const s = starters.find((x) => x.key === e.target.value); if (s && confirm(`Start again from ${s.name}? What's on the page now is replaced.`)) setDesign(s.design); }}>
            <option value="">A finished design…</option>
            {starters.map((s) => <option key={s.key} value={s.key}>{s.name}: {s.description}</option>)}
          </select>
        </label>
        <div className="el-sample">
          <span className="todo-label">Show it as</span>
          <div className="tabs" role="tablist" aria-label="Sample estimate">
            <button type="button" role="tab" aria-selected={offer} onClick={() => setOffer(true)}>A prepay offer</button>
            <button type="button" role="tab" aria-selected={!offer} onClick={() => setOffer(false)}>A regular estimate</button>
          </div>
        </div>
        <label className="el-screen">Screen
          <select data-estimate-screen value={shownScreen} onChange={(e) => setScreen(e.target.value as PreviewScreen)}>
            {screens.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
          </select>
          <span className="muted field-hint">Each step a customer goes through: pick one to see it, then click any words on it to change them.</span>
        </label>
        <div className="row" style={{ alignSelf: "end" }}>
          <button className="btn primary" disabled={busy || !name.trim()} onClick={() => onSave(name.trim(), design)}>{busy ? "Saving…" : "Save Layout"}</button>
          <button className="btn" onClick={onCancel}>Cancel</button>
        </div>
        <ErrorBox error={error} />
      </div>
      <EmailBuilder value={design} onChange={setDesign} kit={kit}
        saved={{
          rows: rows.data?.rows ?? [], brandColor: rows.data?.brandColor ?? null,
          onSave: async (row, rowName) => { const sr = await api<SavedRow>("/templates/rows", { body: { name: rowName, row } }); rows.reload(); return sr; },
          onEdit: () => window.open("/templates", "_blank"),
          onDelete: () => window.open("/templates", "_blank"),
          onHeader: () => setDesign((d) => ({ ...d, rows: [brandHeaderRow({ color: rows.data?.brandColor ?? "#ffffff", logoUrl: rows.data?.logoUrl ?? null, companyName: rows.data?.companyName ?? company.data?.name ?? "" }), ...d.rows] })),
        }} />
      <p className="muted" style={{ margin: 0, fontSize: 13 }}>
        The estimate&apos;s own blocks (header, offer box, program, add-ons, totals, notes, terms, Accept buttons) show a made-up estimate here and the real one for each customer.
        Saved rows are shared with your email templates; change or delete them in <Link href="/templates">Templates</Link>.
      </p>
    </div>
  );
}

/** Picking a new layout's starting design: the finished ones, or a blank page. */
export function StarterPicker({ onPick }: { onPick: (d: EmailDesign, name: string) => void }) {
  const company = useApi<{ name: string; phone: string | null; email: string | null }>("/company");
  const rows = useApi<RowsInfo>("/templates/rows");
  if (!company.data || !rows.data) return <p className="muted">Loading…</p>;
  const starters = estimateStarters({ logoUrl: rows.data.logoUrl, name: company.data.name, phone: company.data.phone, email: company.data.email, color: rows.data.brandColor });
  return (
    <div className="el-starters">
      {starters.map((s) => (
        <button key={s.key} type="button" className="card el-starter" onClick={() => onPick(s.design, s.name)}>
          <strong>{s.name}</strong><span className="muted">{s.description}</span>
        </button>
      ))}
      <button type="button" className="card el-starter" onClick={() => onPick({ v: 1, p: { width: 680, align: "center", bg: "#f2f4f7", contentBg: "#ffffff", font: "Helvetica", linkColor: "#1f7a3a", accent: "#1f7a3a" }, rows: [] }, "")}>
        <strong>Blank</strong><span className="muted">An empty page: drag in the estimate&apos;s blocks and your own.</span>
      </button>
    </div>
  );
}

/**
 * Picking an estimate's look (Resources → Templates → Estimate Layouts): one for when it's opened from an email (and its PDF),
 * one for when it's opened from a text. Blank: the company's default (for a prepay offer, the defaults for offers first).
 */
export function LayoutPicks({ layoutId, textLayoutId, onChange, offer = false }: { layoutId: string; textLayoutId: string; onChange: (v: { layoutId: string; textLayoutId: string }) => void; offer?: boolean }) {
  const list = useApi<SavedLayout[]>("/estimate-layouts");
  const rows = list.data ?? [];
  // The same order the server picks in (see designFor).
  const offerEmail = offer ? rows.find((l) => l.isOfferDefault)?.name : undefined;
  const emailDefault = offerEmail ?? rows.find((l) => l.isDefault)?.name;
  const textDefault = (offer ? rows.find((l) => l.isOfferTextDefault)?.name ?? (layoutId ? "the email one" : offerEmail) : undefined)
    ?? rows.find((l) => l.isTextDefault)?.name ?? (layoutId ? "the email one" : emailDefault);
  return (
    <>
      <label>Layout from an email
        <select value={layoutId} onChange={(e) => onChange({ layoutId: e.target.value, textLayoutId })}>
          <option value="">{offer ? "Default for offers" : "Company default"}{emailDefault ? ` (${emailDefault})` : " (Crewdesk's standard)"}</option>
          {rows.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select>
        <span className="muted field-hint">The page the email&apos;s link opens, and the PDF. <Link href="/estimate-layouts">Estimate Layouts</Link></span>
      </label>
      <label>Layout from a text
        <select value={textLayoutId} onChange={(e) => onChange({ layoutId, textLayoutId: e.target.value })}>
          <option value="">{offer ? "Default for offers" : "Company default"}{textDefault ? ` (${textDefault})` : " (Crewdesk's standard)"}</option>
          {rows.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select>
        <span className="muted field-hint">The page a text&apos;s link opens, on a phone.</span>
      </label>
    </>
  );
}
