"use client";
import { Fragment, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import {
  EMAIL_FONTS, ESTIMATE_PAGE_BOXES, ESTIMATE_WORD_KEYS, SAMPLE_TEMPLATE_VARS, blockAlign, followUpWords, estimateWord, bundleDiscountLabel, depositCents, designAccent, estimateDiscountLabel, estimateTotals, fillTags, formatMoney, formatTaxRate, isDocBlock, phoneDesign, prepayDiscountCents, standardEstimateDesign, visitsText,
  type Block, type DepositRule, type EmailDesign, type Props,
} from "@crewdesk/shared";
import { api } from "@/lib/api";
import { usePhoneScreen } from "@/lib/hooks";
import { StripePay, longDate, type PortalCompany, type PortalPayments } from "@/components/portal";
import { useStripeSetup } from "@/components/payment-methods";
import { AutopaySwitch } from "@/components/autopay-switch";

export type Deposit = { rule: DepositRule | null; words: string | null; cents: number; status: "paid" | "clearing" | "requested" | "due" | "none"; online: boolean };
export type EstimateLine = {
  id: string; description: string; quantity: number; unitPriceCents: number; visits: number; taxRate: number; amountCents: number; optional: boolean; selected: boolean; recommended: boolean;
  included: boolean; address: string | null; packageId?: string | null; packageName?: string | null;
  /** A package round: roughly when it's done ("Feb to Mar"). */
  timing?: string | null;
  /** "back yard only" / "front yard only". */
  yard?: string | null;
};
/**
 * A block as the server sends it: the email builder's come with their HTML already made and filled in (and, when the
 * layout's Mobile view changed them, their phone HTML too).
 */
export type ShownBlock = Block & { html?: string; htmlPhone?: string };
export type ShownDesign = Omit<EmailDesign, "rows"> & { rows: (Omit<EmailDesign["rows"][number], "columns"> & { columns: (Omit<EmailDesign["rows"][number]["columns"][number], "blocks"> & { blocks: ShownBlock[] })[] })[] };
export type EstimateData = {
  /**
   * needed: a card on file is needed before service starts (the company requires one, neither the customer nor the
   * property is switched to "don't require a card on file", and they have none yet). autopay: where the automatic
   * payments box starts (on for a new customer) and the words they agree to.
   */
  card?: { needed: boolean; onFile: boolean; autopay?: { on: boolean; wording: string } | null };
  /** The website's instant estimate: priced from the lawn they shaded; a copy can be emailed to them. */
  instant?: { verified: boolean; canEmail: boolean; emailed: boolean } | null;
  company: PortalCompany; taxName: string; canRespond: boolean; payments: PortalPayments; accepted?: boolean; status?: string;
  /** How it looks: its layout's design for how it was opened, filled in. */
  design?: ShownDesign;
  estimate: {
    number: number; title: string | null; status: string; statusLabel: string; issueDate: string; validUntil: string | null; expired: boolean; discountPercent: number; discountAmountCents?: number;
    ownDiscountCents?: number; bundleCents?: number; bundle?: { minServices: number; percent: number; services: number; applies: boolean; more: number } | null;
    customer: { name: string }; serviceAddress: string | null; terms: string | null; customerNotes: string | null; respondedAt: string | null; responseName: string | null; responseComment: string | null;
    subtotalCents: number; discountCents: number; taxCents: number; totalCents: number; deposit: Deposit | null;
    lines: EstimateLine[];
    packages?: { id: string; name: string; rounds: number; totalCents: number }[];
    /** A prepay offer: Accept prepays with the discount, or Pay As We Go; there's no Decline. */
    prepay?: { kind: string; value: number; savings: string; discountCents: number; deadline: string | null } | null;
  };
};

const n = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : d);
const s = (v: unknown, d = "") => (typeof v === "string" ? v : d);
const on = (v: unknown, d = true) => (typeof v === "boolean" ? v : d);
const colr = (v: unknown, d: string) => (typeof v === "string" && /^(#[0-9a-f]{3,8}|transparent)$/i.test(v) ? v : d);
/** Whether formatted words have anything to read in them. */
const hasWords = (html: unknown) => s(html).replace(/<[^>]*>/g, "").replace(/&nbsp;/g, " ").trim() !== "";
/** Formatted words from a block's settings (cleaned and filled in by the server; the layout editor's own on its sample). */
const Rich = ({ html, as = "span", style, className, word }: { html: string; as?: "span" | "h1" | "h2" | "p" | "div" | "strong"; style?: CSSProperties; className?: string; word?: string }) => {
  const Tag = as;
  return <Tag className={className} style={style} data-word={word} dangerouslySetInnerHTML={{ __html: html }} />;
};
const padOf = (p: Props) => `${n(p.padTop, 0)}px ${n(p.padRight, 0)}px ${n(p.padBottom, 0)}px ${n(p.padLeft, 0)}px`;
const fontOf = (name: unknown) => EMAIL_FONTS.find(([x]) => x === name)?.[1] ?? EMAIL_FONTS[0][1];
/** Readable words on the accent (dark on a light color, white on a dark one). */
function inkOn(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.4 ? "#111111" : "#ffffff";
}
/** The day of a time stamp where the customer is (not in UTC, which runs ahead in the evening). */
export function localDay(iso: string) {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
/** Whether the design starts with a picture (its logo): then the page's top bar leaves its own logo off. */
export const docShowsLogo = (d: EstimateData) => !!d.design?.rows[0]?.columns.some((c) => c.blocks.some((b) => b.type === "image"));

/** The colors and font a design gives the estimate's own blocks. */
export function designStyle(d: { p: Props }): CSSProperties {
  const accent = designAccent(d as EmailDesign);
  return { fontFamily: fontOf(d.p.font), ["--pt-accent" as never]: accent, ["--pt-accent-ink" as never]: inkOn(accent) };
}

/* ───────────── Everything the estimate's blocks share ───────────── */

type Ctx = ReturnType<typeof useEstimate>;
/** The customer's choices and answers, and what they come to. `preview`: the layout editor's sample (nothing is sent). */
export function useEstimate(data: EstimateData, o: {
  token: string; via: "email" | "text"; preview?: boolean; onData: (d: EstimateData) => void;
  /** The layout editor: which box is open (the one a button opens). */
  startMode?: AnswerMode;
  /** The Accept Buttons block's settings: the words after a button is pressed follow its button's words. */
  acceptP?: Props;
}) {
  const [chosen, setChosen] = useState<Set<string>>(() => new Set(data.estimate.lines.filter((l) => l.optional && l.included).map((l) => l.id)));
  useEffect(() => { setChosen(new Set(data.estimate.lines.filter((l) => l.optional && l.included).map((l) => l.id))); }, [data]);
  const [mode, setMode] = useState<AnswerMode>(o.startMode ?? null);
  useEffect(() => { if (o.preview) setMode(o.startMode ?? null); }, [o.preview, o.startMode]);
  const [name, setName] = useState("");
  // What they type is kept per box: words typed for Ask for changes don't turn up in Decline's box (or Accept's note).
  const [typed, setTyped] = useState<Record<string, string>>({});
  const comment = typed[mode ?? ""] ?? "";
  const setComment = (v: string) => setTyped((t) => ({ ...t, [mode ?? ""]: v }));
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [paidNote, setPaidNote] = useState<string | null>(null);
  // The page they're taken to once they've answered, at the top of the screen (on a long estimate the top is out of
  // sight): the card page, the thank-you page, message sent, or declined. Opening the link again while a card is
  // still needed starts on the card page.
  const [page, setPage] = useState<AnswerPage>(() => (!o.preview && cardWaiting(data) ? "card" : null));
  const [pageNote, setPageNote] = useState<string | null>(null);
  const go = (to: AnswerPage, note: string | null = null) => { blurTyping(); setPageNote(note); setPage(to); };
  /** Accepted (or prepaid): the card page when one is asked for, else the thank-you page. */
  const afterAccept = (d: EstimateData, note: string | null = null) => go(d.estimate.status === "accepted" && askForCard(d) ? "card" : "thanks", note);
  const q = o.via === "text" ? "?v=t" : "";
  const e = data.estimate;
  const live = data.canRespond;
  // As they tick add-ons the totals follow, the bundle discount with them.
  const t = live
    ? estimateTotals(e.lines.map((l) => ({ ...l, selected: chosen.has(l.id) })), { percent: e.discountPercent, amountCents: e.discountAmountCents ?? 0, bundle: e.bundle ? { minServices: e.bundle.minServices, percent: e.bundle.percent } : null })
    : { ...e, ownDiscountCents: e.ownDiscountCents ?? e.discountCents, bundleCents: e.bundleCents ?? 0, bundle: e.bundle ?? null };
  const dep = e.deposit;
  const depNow = !dep ? 0 : live && (dep.status === "due" || dep.status === "requested" || dep.status === "none") ? depositCents(dep.rule, t.totalCents) : dep.cents;
  const offer = e.prepay ?? null;
  const prepayOff = offer ? prepayDiscountCents(offer.kind, offer.value, t.subtotalCents - t.discountCents) : 0;
  const respond = async (action: "accept" | "decline" | "changes") => {
    if (o.preview) { setFormError("This is a preview: nothing is sent."); return; }
    setBusy(true); setFormError(null);
    try {
      const d = await api<EstimateData>(`/public/estimates/${o.token}/respond${q}`, { body: { action, selectedLineIds: [...chosen], name: name || undefined, comment: comment || undefined } });
      o.onData(d); setMode(null);
      if (action === "accept") afterAccept(d); else go(action === "changes" ? "changes" : "declined");
    } catch (err) { setFormError((err as Error).message); } finally { setBusy(false); }
  };
  const toggle = (ids: string[], add: boolean) => { const next = new Set(chosen); for (const id of ids) { if (add) next.add(id); else next.delete(id); } setChosen(next); };
  /** A deposit or prepayment went through (or is clearing): on to the card or thank-you page. */
  const paid = (d: EstimateData) => {
    o.onData(d); setMode(null);
    const note = d.estimate.status === "accepted" ? null : d.estimate.prepay ? "We're processing your payment; the offer is accepted once it goes through." : "We're processing your deposit; the estimate is accepted once it goes through.";
    setPaidNote(note ? `Thank you! ${note}` : null);
    afterAccept(d, note);
  };
  return {
    data, e, live, t, dep, depNow, offer, prepayOff, chosen, toggle, q, token: o.token, preview: !!o.preview, onData: o.onData,
    taxed: e.lines.some((l) => l.taxRate > 0), payDeposit: live && depNow > 0 && !!dep?.online && data.payments.enabled,
    prepayCents: t.totalCents - prepayOff, prepaid: offer && dep && (dep.status === "paid" || dep.status === "clearing") ? dep : null,
    canPrepay: live && !!offer && data.payments.enabled, co: data.company,
    mode, setMode, name, setName, comment, setComment, busy, formError, respond, paidNote, setPaidNote, paid,
    page, go, pageNote,
    follow: followUpWords(o.acceptP),
  };
}
type AnswerMode = null | "accept" | "decline" | "changes" | "payg";
/** The pages after an answer (null: the estimate itself). */
type AnswerPage = null | "card" | "thanks" | "changes" | "declined";

/**
 * Whether the card page follows accepting: a card on file is required (Settings → Company Defaults → Cards & Autopay,
 * unless the customer's or property's "don't require a card on file" switch is on) and none is on file yet. Otherwise
 * straight to the thank-you page.
 */
const askForCard = (d: EstimateData) => d.payments.enabled && !!d.card?.needed;
/**
 * Lets go of the box or button they were typing in or pressed, so no blinking cursor is left behind (on a phone, at
 * the spot where the box was) once the page changes under it.
 */
function blurTyping() {
  if (typeof document === "undefined") return;
  const el = document.activeElement as HTMLElement | null;
  if (el && el !== document.body) el.blur?.();
}

/* ───────────── The estimate's blocks ───────────── */

/** One of the estimate's own blocks, live. */
export function EstBlock({ b, c }: { b: Block; c: Ctx }) {
  const p = b.p;
  const w = (k: string, std: string) => estimateWord(p, k, std);
  const textAlign = blockAlign(p);
  const head = (text: unknown) => (hasWords(text) ? <Rich as="h2" className="est-doc-h" word="heading" style={{ color: colr(p.headingColor, "#1d2230"), fontSize: n(p.headingSize, 18), textAlign }} html={s(text)} /> : null);
  const { e, live, t, offer } = c;
  switch (b.type) {
    case "est_header": {
      const facts = [on(p.dates) ? `${longDate(e.issueDate)}${e.validUntil ? ` · ${w("goodUntil", "good until")} ${longDate(e.validUntil)}` : ""}` : "", on(p.address) ? e.serviceAddress ?? "" : ""].filter(Boolean).join(" · ");
      const showAmount = s(p.amount, "total") === "total" && !(offer && live);
      const align = s(p.align, "left") as CSSProperties["textAlign"];
      return (
        <div className="est-hdr">
          <div className="est-hdr-row" style={{ textAlign: align, flexDirection: align === "center" ? "column" : "row", alignItems: align === "center" ? "center" : "flex-start" }}>
            <div>
              {on(p.number) && <div className="est-hdr-label" data-word="numberLine" style={{ color: colr(p.color, "#667085") }}>{w("numberLine", `Estimate ${e.number} for ${e.customer.name}`)}</div>}
              {hasWords(p.title)
                ? <Rich as="h1" className="est-hdr-title" word="title" style={{ color: colr(p.titleColor, "#1d2230"), fontSize: n(p.titleSize, 26) }} html={s(p.title)} />
                : <h1 className="est-hdr-title" data-word="title" style={{ color: colr(p.titleColor, "#1d2230"), fontSize: n(p.titleSize, 26) }}>{e.title || `Estimate ${e.number}`}</h1>}
              {facts && <div style={{ color: colr(p.color, "#667085") }}>{facts}</div>}
            </div>
            {showAmount && <div className="pt-amount est-hdr-amount" style={colr(p.amountColor, "") ? { color: colr(p.amountColor, "") } : undefined}>{formatMoney(c.prepaid ? c.prepaid.cents : t.totalCents)}</div>}
          </div>
          <Notes c={c} p={p} />
        </div>
      );
    }
    case "est_offer": {
      if (!offer || !live) return c.preview ? <p className="est-doc-placeholder">The prepay offer box shows here on a prepay offer.</p> : null;
      const fg = colr(p.color, "") || "var(--pt-accent)";
      const bg = colr(p.bg, "") || "color-mix(in srgb, var(--pt-accent) 12%, transparent)";
      return (
        <div className="est-pt-offer" style={{ background: bg, color: fg, borderRadius: n(p.radius, 10), textAlign }}>
          <div data-word="heading">{hasWords(p.heading) ? <Rich as="strong" html={s(p.heading)} /> : <strong>{`Prepay by ${offer.deadline ? longDate(offer.deadline) : "the deadline"} and save ${offer.savings}${offer.kind === "percent" ? ", add-ons included" : ""}.`}</strong>}</div>
          {c.data.payments.enabled && <div className="est-pt-offer-row"><span data-word="prepayRow">{w("prepayRow", "Prepay now")}</span><strong>{formatMoney(c.prepayCents)}</strong></div>}
          <div className="est-pt-offer-row"><span data-word="paygRow">{w("paygRow", "Pay as we go")}</span><strong>{formatMoney(t.totalCents)}</strong></div>
        </div>
      );
    }
    case "est_program": case "est_addons": {
      const add = b.type === "est_addons";
      const lines = e.lines.filter((l) => (add ? l.optional : !l.optional));
      if (!lines.length) return c.preview ? <p className="est-doc-placeholder">{add ? "Nothing to add on this estimate." : "Nothing always included on this estimate."}</p> : null;
      return (
        <>
          {head(p.heading)}
          {add && live && hasWords(p.sub) && <Rich as="p" className="pt-muted" word="sub" style={{ margin: "-4px 0 8px", textAlign }} html={s(p.sub)} />}
          {/* The services' names and prices in the block's own colors (blank: the page's). */}
          <div className="est-lines" style={{ ...(colr(p.color, "") ? { color: colr(p.color, "") } : {}), ...(colr(p.priceColor, "") ? { ["--est-price" as never]: colr(p.priceColor, "") } : {}) }}>
            <LineList lines={lines} c={c} opts={{
              roundPrices: on(p.roundPrices), seasonTotal: on(p.seasonTotal), lineDetails: on(p.lineDetails), roundTiming: on(p.roundTiming),
              words: { season: w("seasonText", "for the season"), perApp: w("perAppText", "per application"), recommended: w("recommendedText", "Recommended"), optional: w("optionalText", "optional") },
            }} />
          </div>
        </>
      );
    }
    case "est_totals":
      return (
        <>
          <dl className="pt-facts est-pt-totals" style={{ ...totalsBox(p), ...(colr(p.color, "") ? { color: colr(p.color, ""), ["--muted" as never]: colr(p.color, "") } : {}), ...(colr(p.totalColor, "") ? { ["--est-total" as never]: colr(p.totalColor, "") } : {}) }}>
            {on(p.subtotal) && <><dt data-word="subtotalLabel">{w("subtotalLabel", "Subtotal")}</dt><dd>{formatMoney(t.subtotalCents)}</dd></>}
            {t.ownDiscountCents > 0 && <><dt>{estimateDiscountLabel({ percent: e.discountPercent })}</dt><dd>-{formatMoney(t.ownDiscountCents)}</dd></>}
            {t.bundleCents > 0 && t.bundle && <><dt data-bundle-row>{bundleDiscountLabel(t.bundle)}</dt><dd>-{formatMoney(t.bundleCents)}</dd></>}
            {(c.taxed || t.taxCents > 0) && <><dt>{c.data.taxName || "Sales tax"}</dt><dd>{formatMoney(t.taxCents)}</dd></>}
            <dt data-word="totalLabel"><strong>{w("totalLabel", "Total")}</strong></dt><dd><strong>{formatMoney(t.totalCents)}</strong></dd>
            {offer && !c.prepaid && live && <><dt data-word="prepayDiscountLabel">{w("prepayDiscountLabel", "Prepay discount")} ({offer.savings})</dt><dd>-{formatMoney(c.prepayOff)}</dd><dt data-word="ifPrepayLabel"><strong>{w("ifPrepayLabel", "If you prepay")}</strong></dt><dd><strong>{formatMoney(c.prepayCents)}</strong></dd></>}
            {c.prepaid && <><dt>{w("prepayDiscountLabel", "Prepay discount")} ({offer!.savings})</dt><dd>-{formatMoney(t.totalCents - c.prepaid.cents)}</dd><dt><strong>{w("prepaidLabel", "Prepaid")}{c.prepaid.status === "clearing" ? " (clearing)" : ""}</strong></dt><dd><strong>{formatMoney(c.prepaid.cents)}</strong></dd></>}
            {!offer && c.depNow > 0 && <><dt>{c.dep!.status === "paid" ? "Deposit paid" : c.dep!.status === "clearing" ? "Deposit (clearing)" : w("depositLabel", "Deposit to accept")}</dt><dd>{formatMoney(c.depNow)}</dd></>}
          </dl>
          {live && t.bundle && !t.bundle.applies && t.bundle.more > 0 && <p className="pt-muted small" data-bundle-nudge><strong>Add {t.bundle.more} more service{t.bundle.more === 1 ? "" : "s"} and save {Number(t.bundle.percent.toFixed(2))}% on everything.</strong></p>}
          {!offer && live && c.depNow > 0 && <p className="pt-muted small">{c.payDeposit ? `A ${formatMoney(c.depNow)} deposit is paid when you accept. It goes toward your invoices for this work.` : `A ${formatMoney(c.depNow)} deposit is due before we start. We'll contact you about it after you accept.`}</p>}
        </>
      );
    case "est_notes": case "est_terms": {
      // Words typed in the layout (merge tags filled in), else the estimate's own notes or terms.
      const look: CSSProperties = { color: colr(p.color, "#1d2230"), margin: 0, textAlign };
      if (hasWords(p.body)) return <>{head(p.heading)}<Rich as="div" className="est-rich-note" word="body" style={look} html={s(p.body)} /></>;
      const text = b.type === "est_notes" ? e.customerNotes : e.terms;
      if (!text) return c.preview ? <p className="est-doc-placeholder" data-word="body">{b.type === "est_notes" ? "The estimate's notes show here." : "The estimate's terms show here."}</p> : null;
      return <>{head(p.heading)}<p data-word="body" style={{ whiteSpace: "pre-wrap", ...look }}>{text}</p></>;
    }
    case "est_accept":
      return <Accept c={c} p={p} />;
    default:
      return null;
  }
}

/** Where the totals sit: across the block (standard), or a narrower box to the left, middle or right. */
const totalsBox = (p: Props): CSSProperties => {
  const a = s(p.align, "full");
  return a === "left" ? { maxWidth: 360, marginRight: "auto" } : a === "center" ? { maxWidth: 360, marginLeft: "auto", marginRight: "auto" } : a === "right" ? { maxWidth: 360, marginLeft: "auto" } : {};
};

/** How it was answered (accepted, prepaid, declined, ended), under the header. */
function Notes({ c, p = {} }: { c: Ctx; p?: Props }) {
  const { e, offer, prepaid, dep } = c;
  // The facts (who, when, how much) lead in; the layout's words follow (blank: the standard ones).
  const w = (k: string, std: string) => estimateWord(p, k, std);
  // Accepted, but a card or bank account still has to go on file before it can be scheduled: said in place of the thanks.
  // (In the layout editor's sample, whenever the sample says a card is needed.)
  const pending = (c.preview ? e.status === "accepted" && !!c.data.card?.needed : cardWaiting(c.data, c.preview)) ? <span data-word="cardPending">{w("cardPending", CARD_PENDING)}</span> : null;
  // The words after the facts, as their own pieces so the layout editor can open each one's box when clicked.
  const word = (k: string, std: string) => <span data-word={k}>{w(k, std)}</span>;
  const when = e.respondedAt ? longDate(localDay(e.respondedAt)) : "";
  return (
    <>
      {e.status === "accepted" && offer && <p className="pt-note ok" role="status">{prepaid
        ? <>{`Prepaid ${formatMoney(prepaid.cents)}${prepaid.status === "clearing" ? " from your bank (clearing)" : ""} on ${when}${e.responseName ? ` by ${e.responseName}` : ""}. `}{word("prepaidThanks", "Thank you!")}</>
        : <>{`Accepted${e.responseName ? ` by ${e.responseName}` : ""} on ${when}: `}{word("paygAccepted", "pay as we go, billed as each service is done. Thank you!")}</>}{pending ? <> {pending}</> : null}</p>}
      {e.status === "accepted" && !offer && <p className="pt-note ok" role="status">Accepted{e.responseName ? ` by ${e.responseName}` : ""} on {when}{dep?.status === "paid" ? `, with a ${formatMoney(dep.cents)} deposit` : dep?.status === "clearing" ? `, with a ${formatMoney(dep.cents)} deposit from your bank (clearing)` : ""}. {pending ?? word("acceptedThanks", "Thank you! We'll be in touch to schedule.")}</p>}
      {c.paidNote && <p className="pt-note ok" role="status">{c.paidNote}</p>}
      {e.status === "declined" && <p className="pt-note warn" role="status">{word("declinedNote", "You declined this estimate. Changed your mind? Call or email us.")}</p>}
      {/* Led by the layout's words for it, which follow the Ask for changes button's own words ("Your message" once it's renamed). */}
      {e.status === "changes" && <p className="pt-note warn" role="status">{word("changesLead", c.follow.changesLead)}{e.responseComment ? `: "${e.responseComment}"` : ""}. {word("changesNote", c.follow.changesNote)}</p>}
      {e.expired && <p className="pt-note warn">{offer ? <>{`This offer ended on ${longDate(offer.deadline ?? e.validUntil!)}. `}{word("offerEndedNote", "Call or email us.")}</> : word("expiredNote", "This estimate has expired. Call or email us for an updated one.")}</p>}
    </>
  );
}

/**
 * Lines (the program, or the add-ons): each package under its name, ticked whole when it's an add-on; services one
 * by one. The block says whether each round's price, the season total and the small detail line show.
 */
type ListWords = { season: string; perApp: string; recommended: string; optional: string };
const STD_LIST_WORDS: ListWords = { season: "for the season", perApp: "per application", recommended: "Recommended", optional: "optional" };
function LineList({ lines, c, opts }: { lines: EstimateLine[]; c: Ctx; opts: { roundPrices: boolean; seasonTotal: boolean; lineDetails: boolean; roundTiming: boolean; words?: ListWords } }) {
  const { e, live, chosen, toggle } = c;
  const words = opts.words ?? STD_LIST_WORDS;
  const rec = <span className="pt-pill ok" data-word="recommendedText" style={{ marginLeft: 6 }}>{words.recommended}</span>;
  return (
    <ul className="pt-list" style={{ marginTop: 4 }}>
      {lines.map((l, k) => {
        const inNow = live ? !l.optional || chosen.has(l.id) : l.included;
        const prev = lines[k - 1];
        const pkgStart = !!l.packageId && (!prev || prev.packageId !== l.packageId);
        const pkg = pkgStart ? (e.packages ?? []).find((x) => x.id === l.packageId) : null;
        const pkgIds = pkg ? e.lines.filter((x) => x.packageId === pkg.id).map((x) => x.id) : [];
        const pkgIn = live ? pkgIds.every((id) => chosen.has(id)) : l.included;
        return (
          <Fragment key={l.id}>
            {pkg && (
              <li className={`pt-row static est-pt-group${l.optional && !pkgIn ? " out" : ""}`}>
                <span>
                  {live && l.optional ? (
                    <label className="pt-check" style={{ marginTop: 0 }}>
                      <input type="checkbox" checked={pkgIn} onChange={(ev) => toggle(pkgIds, ev.target.checked)} />
                      <span><strong>{pkg.name}</strong>{l.recommended && rec} <span className="pt-muted">({words.optional})</span></span>
                    </label>
                  ) : <><strong>{pkg.name}</strong>{l.recommended && rec}{l.optional && <span className="pt-muted"> ({words.optional}{pkgIn ? "" : ", not included"})</span>}</>}
                  <span className="pt-muted block">{pkg.rounds} application{pkg.rounds === 1 ? "" : "s"}{opts.roundPrices ? ", priced per application below" : ""}</span>
                </span>
                {(opts.seasonTotal || !opts.roundPrices) && <span className="pt-right"><strong>{formatMoney(pkg.totalCents)}</strong><span className="pt-muted block" data-word="seasonText">{words.season}</span></span>}
              </li>
            )}
            <li className={`pt-row static est-pt-line${inNow ? "" : " out"}${l.packageId ? " in-pkg" : ""}`}>
              <span>
                {live && l.optional && !l.packageId ? (
                  <label className="pt-check" style={{ marginTop: 0 }}>
                    <input type="checkbox" checked={chosen.has(l.id)} onChange={(ev) => toggle([l.id], ev.target.checked)} />
                    <span><strong>{l.description}</strong>{l.yard && <span className="pt-muted" data-yard-note> ({l.yard})</span>}{l.recommended && rec} <span className="pt-muted">({words.optional})</span></span>
                  </label>
                ) : <><strong>{l.description}</strong>{opts.roundTiming && l.timing && <span className="pt-muted" data-round-timing>, {l.timing}</span>}{l.yard && <span className="pt-muted" data-yard-note> ({l.yard})</span>}{!l.packageId && l.recommended && rec}{l.optional && !l.packageId && <span className="pt-muted"> ({words.optional}{inNow ? "" : ", not included"})</span>}</>}
                {opts.lineDetails && !(l.packageId && l.quantity === 1 && l.visits <= 1 && !l.taxRate && !l.address) && <span className="pt-muted block">{l.visits > 1 ? `${l.quantity !== 1 ? `${l.quantity} × ${formatMoney(l.unitPriceCents)} each visit · ` : ""}${visitsText(l)}` : l.quantity !== 1 ? `${l.quantity} × ${formatMoney(l.unitPriceCents)}` : formatMoney(l.unitPriceCents)}{l.taxRate ? ` · tax ${formatTaxRate(l.taxRate)}` : ""}{l.address ? ` · ${l.address}` : ""}</span>}
              </span>
              {(!l.packageId || opts.roundPrices) && <span className="pt-right"><strong>{formatMoney(l.amountCents)}</strong>{l.packageId && <span className="pt-muted block" data-word="perAppText">{words.perApp}</span>}</span>}
            </li>
          </Fragment>
        );
      })}
    </ul>
  );
}

/**
 * The answer buttons (Accept / Pay As We Go, or Accept / Ask for changes / Decline) and their forms, in the block's
 * words and colors (blank: the standard words, and the design's accent).
 */
function Accept({ c, p = {} }: { c: Ctx; p?: Props }) {
  const { e, live, offer, data, mode, setMode, name, setName, comment, setComment, busy, formError, respond, t, co } = c;
  // Once it's answered (or has run out) the buttons are gone; the line under the header says how it went.
  if (!live) return c.preview ? <p className="est-doc-placeholder">Once it&apos;s answered, the buttons are gone: the line under the header says how it was answered.</p> : null;
  const word = (k: string, d: string) => estimateWord(p, k, d);
  // A word with its key, so the layout editor opens its box when it's clicked.
  const said = (k: string, d: string) => <span data-word={k}>{word(k, d)}</span>;
  // The headings of the boxes a button opens: the layout's words for them, else the button's own words once it's renamed.
  const fu = followUpWords(p);
  const lines = (k: string, d: ReactNode) => (hasWords(p[k]) ? <Rich html={s(p[k])} /> : d);
  const textAlign = blockAlign(p);
  const row: CSSProperties = { flexWrap: "wrap", justifyContent: textAlign === "center" ? "center" : textAlign === "right" ? "flex-end" : "flex-start" };
  // Which of the other buttons show (Accept, or Pre Pay, always does; Pay As We Go always does when there's no paying online).
  const showChanges = on(p.showChanges), showDecline = on(p.showDecline), showPayg = on(p.showPayg) || !data.payments.enabled;

  const radius = n(p.radius, 8);
  const bg = colr(p.bg, ""), fg = colr(p.color, "");
  const primary: CSSProperties = { borderRadius: radius, ...(bg && bg !== "transparent" ? { background: bg, borderColor: bg, color: fg || (/^#[0-9a-f]{6}$/i.test(bg) ? inkOn(bg) : undefined) } : fg ? { color: fg } : {}) };
  const other: CSSProperties = { borderRadius: radius, background: colr(p.otherBg, "#ffffff"), color: colr(p.otherColor, "#1d2230") };
  const back = <button type="button" className="pt-btn" style={other} data-word="backText" onClick={() => setMode(null)}>{word("backText", "Back")}</button>;
  const nameField = <label className="pt-field"><span data-word="nameLabel">{word("nameLabel", "Your name")}</span><input required autoComplete="name" value={name} onChange={(ev) => setName(ev.target.value)} autoFocus={!c.preview} /></label>;
  const noteField = <label className="pt-field"><span data-word="noteLabel">{word("noteLabel", "Anything we should know? (optional)")}</span><textarea rows={2} value={comment} onChange={(ev) => setComment(ev.target.value)} /></label>;
  const nameFirst = <p className="pt-muted small" data-word="nameFirst">{word("nameFirst", "Type your name to continue to the payment.")}</p>;
  const what = e.title ? `"${e.title}"` : `estimate ${e.number}`;
  // The prepay choice: its own words, else Accept's if they were changed, else "Pre Pay".
  const accepted = s(p.acceptText).trim();
  const prepayWord = s(p.prepayText).trim() || (accepted && accepted !== "Accept" ? accepted : "Pre Pay");
  if (offer) return (
    <div className="est-accept pt-pay" style={{ textAlign }}>
      {mode === null && (
        <>
          {on(p.choices) && (
            <ul className="pt-list prepay-choices">
              {data.payments.enabled && <li className="pt-row static"><span><strong data-word="prepayText">{prepayWord}</strong><span className="pt-muted block" data-word="acceptSub">{lines("acceptSub", `Prepay now and save ${formatMoney(c.prepayOff)}.`)}</span></span><span className="pt-right"><strong>{formatMoney(c.prepayCents)}</strong></span></li>}
              {showPayg && <li className="pt-row static"><span><strong data-word="paygText">{word("paygText", "Pay As We Go")}</strong><span className="pt-muted block" data-word="paygSub">{lines("paygSub", "Billed as each service is done.")}</span></span><span className="pt-right"><strong>{formatMoney(t.totalCents)}</strong></span></li>}
            </ul>
          )}
          <div className="pt-actions" style={row}>
            {data.payments.enabled && <button className="pt-btn primary big" style={primary} data-word="prepayText" onClick={() => setMode("accept")}>{prepayWord}</button>}
            {showPayg && <button className={`pt-btn big${data.payments.enabled ? "" : " primary"}`} style={data.payments.enabled ? other : primary} data-word="paygText" onClick={() => setMode("payg")}>{word("paygText", "Pay As We Go")}</button>}
          </div>
          {!data.payments.enabled && <p className="pt-muted small">To prepay and save {offer.savings}, call or email us.</p>}
        </>
      )}
      {mode === "accept" && (
        <div>
          <h2 className="pt-h2" data-word="prepayText">{prepayWord}</h2>
          <p className="pt-muted" data-word="prepayIntro">{word("prepayIntro", `Type your name to accept ${what}${e.terms ? " and its terms" : ""}, then pay ${formatMoney(c.prepayCents)} (you save ${formatMoney(c.prepayOff)}). It goes toward your invoices as each service is done, and it's accepted once the payment goes through.`)}</p>
          {nameField}{noteField}
          {(!name.trim() || c.preview) && nameFirst}
          {c.preview && <p className="pt-muted small">(In the layout editor: once a name is typed, the card or bank form shows here.)</p>}
          <div className="pt-actions" style={row}>{back}</div>
        </div>
      )}
      {mode === "payg" && (
        <form onSubmit={(ev) => { ev.preventDefault(); respond("accept"); }}>
          <h2 className="pt-h2" data-word="paygText">{word("paygText", "Pay As We Go")}</h2>
          <p className="pt-muted" data-word="paygIntro">{word("paygIntro", `Type your name to accept ${what} for ${formatMoney(t.totalCents)}${e.terms ? " and its terms" : ""}, billed as each service is done.`)}</p>
          {nameField}{noteField}
          <div className="pt-actions" style={row}><button className="pt-btn primary" style={primary} data-word="paygText" disabled={busy || (!name.trim() && !c.preview)}>{busy ? "Saving…" : word("paygText", "Pay As We Go")}</button>{back}</div>
        </form>
      )}
      {formError && <p className="pt-note bad" role="alert">{formError}</p>}
      {hasWords(p.note) ? <Rich as="p" className="pt-muted small est-rich-note" word="note" style={{ marginBottom: 0 }} html={s(p.note)} /> : <p className="pt-muted small" data-word="note" style={{ marginBottom: 0 }}>Your service renews automatically each year. To make changes or cancel, please {co.phone ? <>call us at <a className="pt-link" href={`tel:${co.phone}`}>{co.phone}</a></> : "call"}{co.email ? <> or email <a className="pt-link" href={`mailto:${co.email}`}>{co.email}</a></> : " or email us"}.</p>}
      {!c.preview && c.canPrepay && mode === "accept" && name.trim() && (
        <StripePay payable dueCents={c.prepayCents} payments={data.payments}
          start={() => api<any>(`/public/estimates/${c.token}/prepay${c.q}`, { body: { name, comment: comment || undefined, selectedLineIds: [...c.chosen] } })}
          confirm={(paymentIntentId) => api<EstimateData>(`/public/estimates/${c.token}/deposit/confirm${c.q}`, { body: { paymentIntentId } })}
          onConfirmed={(r) => { if (r?.estimate) c.paid(r); }} />
      )}
    </div>
  );
  return (
    <div className="est-accept pt-pay" style={{ textAlign }}>
      {mode === null && (
        <div className="pt-actions" style={row}>
          <button className="pt-btn primary big" style={primary} data-word="acceptText" onClick={() => setMode("accept")}>{word("acceptText", "Accept")}</button>
          {showChanges && <button className="pt-btn" style={other} data-word="changesText" onClick={() => setMode("changes")}>{word("changesText", "Ask for changes")}</button>}
          {showDecline && <button className="pt-btn" style={other} data-word="declineText" onClick={() => setMode("decline")}>{word("declineText", "Decline")}</button>}
        </div>
      )}
      {mode === "accept" && c.payDeposit && (
        <div>
          <h2 className="pt-h2" data-word="acceptHeading">{word("acceptHeading", fu.acceptHeading)}</h2>
          <p className="pt-muted" data-word="depositIntro">{word("depositIntro", `Type your name to accept ${what} for ${formatMoney(t.totalCents)}${e.terms ? " and its terms" : ""}, then pay the ${formatMoney(c.depNow)} deposit. It's accepted once the deposit goes through.`)}</p>
          {nameField}{noteField}
          {(!name.trim() || c.preview) && nameFirst}
          <div className="pt-actions" style={row}>{back}</div>
        </div>
      )}
      {mode === "accept" && !c.payDeposit && (
        <form onSubmit={(ev) => { ev.preventDefault(); respond("accept"); }}>
          <h2 className="pt-h2" data-word="acceptHeading">{word("acceptHeading", fu.acceptHeading)}</h2>
          <p className="pt-muted" data-word="acceptIntro">{word("acceptIntro", `Type your name to accept ${what} for ${formatMoney(t.totalCents)}${e.terms ? " and its terms" : ""}.`)}</p>
          {nameField}{noteField}
          <div className="pt-actions" style={row}><button className="pt-btn primary" style={primary} data-word="acceptText" disabled={busy || (!name.trim() && !c.preview)}>{busy ? "Saving…" : word("acceptText", "Accept")}</button>{back}</div>
        </form>
      )}
      {(mode === "decline" || mode === "changes") && (
        <form onSubmit={(ev) => { ev.preventDefault(); respond(mode); }}>
          <h2 className="pt-h2">{mode === "changes" ? said("changesHeading", fu.changesHeading) : said("declineHeading", fu.declineHeading)}</h2>
          <label className="pt-field">{mode === "changes" ? said("changesPrompt", fu.changesPrompt) : said("declinePrompt", "Mind telling us why? (optional)")}<textarea rows={3} required={mode === "changes"} value={comment} onChange={(ev) => setComment(ev.target.value)} autoFocus={!c.preview} /></label>
          <div className="pt-actions" style={row}><button className="pt-btn primary" style={primary} data-word={mode === "changes" ? "sendText" : "declineText"} disabled={busy}>{busy ? "Sending…" : mode === "changes" ? word("sendText", "Send") : word("declineText", "Decline")}</button>{back}</div>
        </form>
      )}
      {formError && <p className="pt-note bad" role="alert">{formError}</p>}
      {!c.preview && mode === "accept" && c.payDeposit && name.trim() && (
        <StripePay payable dueCents={c.depNow} payments={data.payments}
          start={async () => {
            const r = await api<any>(`/public/estimates/${c.token}/deposit${c.q}`, { body: { name, comment: comment || undefined, selectedLineIds: [...c.chosen] } });
            if (r.accepted) { c.onData(r); setMode(null); throw new Error("Your deposit was already paid, so the estimate is accepted. Thank you!"); }
            return r;
          }}
          confirm={(paymentIntentId) => api<EstimateData>(`/public/estimates/${c.token}/deposit/confirm${c.q}`, { body: { paymentIntentId } })}
          onConfirmed={(r) => { if (r?.estimate) c.paid(r); }} />
      )}
    </div>
  );
}

/* ───────────── The design ───────────── */

/** A block made by the email builder, as it will look, kept apart from this page's own styles in its own shadow tree. */
function ShownHtml({ html }: { html: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const host = ref.current;
    if (!host) return;
    const root = host.shadowRoot ?? host.attachShadow({ mode: "open" });
    root.innerHTML = `<style>.cd-block img{max-width:100%;height:auto}@media (max-width:620px){.cd-hide-m{display:none!important}.cd-full-m{width:100%!important}}@media (min-width:621px){.cd-hide-d{display:none!important}}</style><div style="font-size:14px;line-height:1.2;color:#000000;text-align:left">${html}</div>`;
  }, [html]);
  return <div ref={ref} className="est-shown" />;
}

/**
 * A design drawn as a page: rows (their color the full width) of columns (side by side, one under another on a
 * phone when the row says), holding blocks. `doc` draws the estimate's own blocks.
 */
export function DesignView({ design: own, doc }: { design: ShownDesign; doc: (b: ShownBlock) => ReactNode }) {
  // On a phone, the settings changed on the layout's Mobile view are used (the same breakpoint as the page's styles).
  const phone = usePhoneScreen();
  const design = useMemo(() => (phone ? phoneDesign(own) : own), [phone, own]);
  const width = Math.min(900, Math.max(320, n(design.p.width, 680)));
  const left = design.p.align === "left";
  const hide = (p: Props) => (p.hideOn === "mobile" ? " est-hide-m" : p.hideOn === "desktop" ? " est-hide-d" : "");
  return (
    <div className="est-design" style={{ background: colr(design.p.bg, "#ffffff"), ...designStyle(design) }}>
      {design.rows.map((r) => {
        const bw = n(r.p.borderWidth, 0);
        const own = colr(r.p.contentBg, "transparent");
        return (
          <div key={r.id} className={`est-drow${hide(r.p)}`} style={{ background: colr(r.p.bg, "transparent") }}>
            <div className={`est-drow-box${r.p.stack !== false ? " stack" : ""}`} style={{
              maxWidth: width, margin: left ? "0" : "0 auto", background: own === "transparent" ? colr(design.p.contentBg, "transparent") : own,
              border: bw ? `${bw}px ${s(r.p.borderStyle, "solid")} ${colr(r.p.borderColor, "transparent")}` : undefined, borderRadius: n(r.p.radius, 0),
              alignItems: r.p.valign === "middle" ? "center" : r.p.valign === "bottom" ? "flex-end" : "stretch",
            }}>
              {r.columns.map((c) => {
                const cb = n(c.p.borderWidth, 0);
                return (
                  <div key={c.id} className="est-dcol" style={{ flex: `${c.span} 1 0`, background: colr(c.p.bg, "transparent"), padding: padOf(c.p), border: cb ? `${cb}px ${s(c.p.borderStyle, "solid")} ${colr(c.p.borderColor, "transparent")}` : undefined }}>
                    {c.blocks.map((b) => (isDocBlock(b.type)
                      ? <div key={b.id} className={`est-dblock${hide(b.p)}`} style={{ padding: padOf(b.p) }}>{doc(b)}</div>
                      : b.html ? <ShownHtml key={b.id} html={phone && b.htmlPhone ? b.htmlPhone : b.html} /> : null))}
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** The design to draw: the estimate's, or Crewdesk's standard; the Accept buttons added at the bottom when it has none. */
function withAccept(d: ShownDesign | undefined): ShownDesign {
  const design = d ?? (standardEstimateDesign() as ShownDesign);
  const has = design.rows.some((r) => r.columns.some((c) => c.blocks.some((b) => b.type === "est_accept")));
  if (has) return design;
  const last = design.rows[design.rows.length - 1];
  return { ...design, rows: [...design.rows, { id: "accept", p: { ...(last?.p ?? {}), bg: "transparent", hideOn: "" }, columns: [{ id: "accept-col", span: 12, p: { padTop: 6, padBottom: 12, padLeft: 14, padRight: 14 }, blocks: [{ id: "accept-block", type: "est_accept", p: { padTop: 10, padBottom: 10 } }] }] }] };
}

/**
 * The estimate the customer sees, in its layout's design: the blocks in the design's order, the estimate's own ones
 * live (ticking an add-on changes the totals). Once they answer they're taken to a page of its own at the top of the
 * screen: the card page (when a card on file is required) and then the thank-you page, or the message-sent or declined page,
 * each in the layout's words, with a button back to the estimate. `preview` (the layout editor) shows it all but
 * doesn't answer anything. `onPage`: whether one of those pages is showing (the top bar shows the logo then).
 */
export function EstimateDoc({ token, data, onData, via, preview, onPage }: { token: string; data: EstimateData; onData: (d: EstimateData) => void; via: "email" | "text"; preview?: boolean; onPage?: (on: boolean) => void }) {
  const design = withAccept(data.design);
  const acceptP = acceptBlockOf(design)?.p ?? {};
  const c = useEstimate(data, { token, via, preview, onData, acceptP });
  const hasHeader = design.rows.some((r) => r.columns.some((col) => col.blocks.some((b) => b.type === "est_header")));
  const cw = (k: string, std: string) => estimateWord(acceptP, k, std);
  // A new page starts at the top of the screen, with its heading read out first (and nothing left blinking).
  const head = useRef<HTMLHeadingElement>(null);
  const shown = useRef(c.page);
  useEffect(() => {
    onPage?.(c.page !== null);
    if (shown.current === c.page) return;
    shown.current = c.page;
    window.scrollTo?.(0, 0);
    head.current?.focus({ preventScroll: true });
  }, [c.page]); // eslint-disable-line react-hooks/exhaustive-deps
  const toEstimate = () => c.go(null);
  const style = designStyle(design as unknown as { p: Props });
  if (c.page === "card") {
    return (
      <div className="est-doc est-page-screen" style={style}>
        <CardStep token={token} q={c.q} number={data.estimate.number} autopay={data.card?.autopay ?? null} words={cw} box={pageBox(acceptP, "cardBox")} head={head}
          onSaved={(d, checking) => { onData(d); c.go("thanks", checking ? "Your bank account is being checked, and it goes on file once that's done." : cw("cardThanks", "Your payment method is saved.")); }}
          onLater={toEstimate} />
      </div>
    );
  }
  if (c.page) {
    const kind = c.page;
    const heading = kind === "thanks" ? cw("thanksHeading", "Thank You!") : kind === "changes" ? cw("changesPageHeading", "Thanks, We Got Your Message") : cw("declinedPageHeading", "Thanks for Letting Us Know");
    return (
      <div className="est-doc est-page-screen" style={style}>
        <AnswerPageView kind={kind} head={head} heading={heading} box={pageBox(acceptP, kind === "thanks" ? "thanksBox" : kind === "changes" ? "changesBox" : "declinedBox", data.company)}
          facts={answeredFacts(c)} note={c.pageNote} viewText={cw("viewEstimateText", "View your estimate")} onView={toEstimate} />
      </div>
    );
  }
  return (
    <div className="est-doc">
      {!hasHeader && <div className="pt-card"><Notes c={c} /></div>}
      <DesignView design={design} doc={(b) => <EstBlock b={b} c={c} />} />
    </div>
  );
}

/** A page box's formatted words: the layout's, else (for the card page) its older one-line words, else the standard ones. */
function pageBox(p: Props, k: (typeof ESTIMATE_PAGE_BOXES)[number]["k"], co?: PortalCompany): string {
  if (hasWords(p[k])) return s(p[k]);
  if (k === "cardBox" && typeof p.cardBody === "string" && p.cardBody.trim()) return `<p>${escapeHtml(p.cardBody.trim())}</p>`;
  if (k === "declinedBox" && co && (co.phone || co.email)) {
    return `<p>Changed your mind? ${co.phone ? `Call us at ${escapeHtml(co.phone)}` : "Call"}${co.email ? ` or email ${escapeHtml(co.email)}` : " or email us"} any time.</p>`;
  }
  return ESTIMATE_PAGE_BOXES.find((b) => b.k === k)!.std;
}
const escapeHtml = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** The line at the top of a page after an answer: what was done, by whom and when. */
function answeredFacts(c: Ctx): string {
  const { e, offer, prepaid, dep } = c;
  const when = e.respondedAt ? longDate(localDay(e.respondedAt)) : longDate(localDay(new Date().toISOString()));
  const what = e.title ? e.title : `Estimate ${e.number}`;
  const by = e.responseName ? ` by ${e.responseName}` : "";
  if (e.status === "accepted" && offer) return prepaid ? `${what}: prepaid ${formatMoney(prepaid.cents)}${prepaid.status === "clearing" ? " from your bank (clearing)" : ""}${by} on ${when}.` : `${what}: accepted${by} on ${when}, pay as we go.`;
  if (e.status === "accepted") return `${what}: accepted${by} on ${when}${dep?.status === "paid" ? `, with a ${formatMoney(dep.cents)} deposit` : dep?.status === "clearing" ? `, with a ${formatMoney(dep.cents)} deposit from your bank (clearing)` : ""}.`;
  if (e.status === "changes") return `${what}: sent on ${when}${e.responseComment ? `: "${e.responseComment}"` : ""}.`;
  if (e.status === "declined") return `${what}: declined on ${when}.`;
  return what;
}

/** One of the pages after an answer: what was done, the heading, the layout's box of words, and back to the estimate. */
function AnswerPageView({ kind, head, heading, box, facts, note, noteHint, viewText, onView }: {
  kind: "thanks" | "changes" | "declined" | "sample"; head?: React.Ref<HTMLHeadingElement>; heading: string; box: string; facts: string; note?: string | null;
  /** The layout editor only: when the green line shows (the customer never sees this). */
  noteHint?: string; viewText: string; onView?: () => void;
}) {
  const word = kind === "thanks" ? "thanksHeading" : kind === "changes" ? "changesPageHeading" : "declinedPageHeading";
  const boxWord = kind === "thanks" ? "thanksBox" : kind === "changes" ? "changesBox" : "declinedBox";
  return (
    <div className="pt-card est-page" data-answer-page={kind}>
      <p className="pt-muted small est-page-facts" data-page-facts>{facts}</p>
      {note && <p className="pt-note ok" role="status" data-word={kind === "thanks" ? "cardThanks" : undefined}>{note}</p>}
      {note && noteHint && <p className="pt-muted small est-note-hint" data-note-hint>{noteHint}</p>}
      <h1 className="pt-h1 est-page-head" tabIndex={-1} ref={head} data-word={word}>{heading}</h1>
      <Rich as="div" className="est-rich-note est-page-box" word={boxWord} html={box} />
      <div className="pt-actions"><button type="button" className="pt-btn primary" data-word="viewEstimateText" onClick={onView}>{viewText}</button></div>
    </div>
  );
}

/** What the page says after "Accepted by … on …" while a card or bank account still has to go on file. */
const CARD_PENDING = "One more step: add a card or bank account so we can schedule your service.";
/** Accepted, but a card or bank account has to go on file before its work can be scheduled (and they can add one here). */
const cardWaiting = (data: EstimateData, preview?: boolean) => !preview && data.estimate.status === "accepted" && !!data.card?.needed && data.payments.enabled;

/* ───────────── The layout editor's sample ───────────── */

/** The Accept Buttons block of a design (its words decide the words after a button is pressed). */
export const acceptBlockOf = (d: { rows: { columns: { blocks: { type: string; p: Props }[] }[] }[] } | undefined) =>
  d?.rows.flatMap((r) => r.columns.flatMap((col) => col.blocks)).find((b) => b.type === "est_accept");

/**
 * The steps a customer goes through after the page opens, one screen after another: the buttons, the box each one
 * opens, the page they're taken to once they've answered (the card page and the thank-you page, message sent,
 * declined), and the line under the header when the estimate is opened again later. The layout editor walks through
 * them like a flow chart, showing each step's screen and only its words. `words`: the step's words and the block
 * they're on (the lines under the header are the Estimate Header's); "buttons" is the Accept Buttons block's own settings.
 */
export type PreviewScreen = "start" | "accept" | "payg" | "changes" | "decline" | "card" | "thanks" | "changesPage" | "declinedPage" | "accepted" | "prepaid" | "paygAccepted" | "changesSent" | "declined" | "expired";
export type FlowStep = { key: PreviewScreen; label: string; short: string; from: PreviewScreen | null; next: PreviewScreen[]; words: "buttons" | { type: "est_accept" | "est_header"; keys: string[] }[] };
/** The screens that are pages of their own (the estimate isn't drawn under them). */
export const PAGE_SCREENS: PreviewScreen[] = ["card", "thanks", "changesPage", "declinedPage"];
export function estimateFlow(acceptP: Props = {}, offer: boolean): FlowStep[] {
  const b = (k: string, std: string) => estimateWord(acceptP, k, std).replace(/<[^>]*>/g, "");
  const acceptWord = b("acceptText", "Accept");
  const prepay = b("prepayText", acceptWord !== "Accept" ? acceptWord : "Pre Pay"), payg = b("paygText", "Pay As We Go");
  const changes = on(acceptP.showChanges) && !offer, decline = on(acceptP.showDecline) && !offer, showPayg = offer && on(acceptP.showPayg);
  const accept = (keys: string[]) => ({ type: "est_accept" as const, keys }), header = (keys: string[]) => ({ type: "est_header" as const, keys });
  const steps: FlowStep[] = [];
  const add = (x: FlowStep) => steps.push(x);
  add({ key: "start", label: "The buttons", short: "Buttons", from: null, next: offer ? ["accept", ...(showPayg ? ["payg" as const] : [])] : ["accept", ...(changes ? ["changes" as const] : []), ...(decline ? ["decline" as const] : [])], words: "buttons" });
  if (offer) {
    add({ key: "accept", label: `After pressing "${prepay}"`, short: `"${prepay}" box`, from: "start", next: ["card", "thanks"], words: [accept(["prepayIntro", "nameLabel", "noteLabel", "nameFirst", "prepayText", "backText"])] });
    if (showPayg) add({ key: "payg", label: `After pressing "${payg}"`, short: `"${payg}" box`, from: "start", next: ["card", "thanks"], words: [accept(["paygIntro", "nameLabel", "noteLabel", "paygText", "backText"])] });
  } else {
    add({ key: "accept", label: `After pressing "${acceptWord}"`, short: `"${acceptWord}" box`, from: "start", next: ["card", "thanks"], words: [accept(["acceptHeading", "acceptIntro", "depositIntro", "nameFirst", "nameLabel", "noteLabel", "acceptText", "backText"])] });
  }
  add({ key: "card", label: "The card page (when a card on file is required)", short: "Card page", from: "accept", next: ["thanks"], words: [accept(["cardAccepted", "cardHeading", "cardBox", "cardButton", "cardLater"])] });
  add({ key: "thanks", label: "The thank-you page", short: "Thank you", from: "card", next: offer ? ["prepaid", ...(showPayg ? ["paygAccepted" as const] : [])] : ["accepted"], words: [accept(["thanksHeading", "thanksBox", "cardThanks", "viewEstimateText"])] });
  if (offer) {
    add({ key: "prepaid", label: "The offer opened again once it's prepaid", short: "Prepaid", from: "thanks", next: [], words: [header(["prepaidThanks", "cardPending"])] });
    if (showPayg) add({ key: "paygAccepted", label: `The offer opened again after "${payg}"`, short: "Accepted", from: "thanks", next: [], words: [header(["paygAccepted", "cardPending"])] });
  } else {
    add({ key: "accepted", label: "The estimate opened again once it's accepted", short: "Accepted", from: "thanks", next: [], words: [header(["acceptedThanks", "cardPending"])] });
  }
  if (changes) {
    const c = b("changesText", "Ask for changes");
    add({ key: "changes", label: `After pressing "${c}"`, short: `"${c}" box`, from: "start", next: ["changesPage"], words: [accept(["changesHeading", "changesPrompt", "sendText", "backText"])] });
    add({ key: "changesPage", label: `The page once they've sent "${c}"`, short: "Sent page", from: "changes", next: ["changesSent"], words: [accept(["changesPageHeading", "changesBox", "viewEstimateText"])] });
    add({ key: "changesSent", label: "The estimate opened again after that", short: "Sent", from: "changesPage", next: [], words: [header(["changesLead", "changesNote"])] });
  }
  if (decline) {
    const d = b("declineText", "Decline");
    add({ key: "decline", label: `After pressing "${d}"`, short: `"${d}" box`, from: "start", next: ["declinedPage"], words: [accept(["declineHeading", "declinePrompt", "declineText", "backText"])] });
    add({ key: "declinedPage", label: "The page once it's declined", short: "Declined page", from: "decline", next: ["declined"], words: [accept(["declinedPageHeading", "declinedBox", "viewEstimateText"])] });
    add({ key: "declined", label: "The estimate opened again once it's declined", short: "Declined", from: "declinedPage", next: [], words: [header(["declinedNote"])] });
  }
  add({ key: "expired", label: offer ? "Once the offer has ended" : "Once it has expired", short: offer ? "Ended" : "Expired", from: null, next: [], words: [header([offer ? "offerEndedNote" : "expiredNote"])] });
  return steps;
}
/** The screens for a layout, named with its own button words. */
export const previewScreens = (acceptP: Props = {}, offer: boolean) => estimateFlow(acceptP, offer).map(({ key, label }) => ({ key, label }));
/** The step a word is edited on (the open step first, where it's on more than one). */
export function stepOfWord(flow: FlowStep[], word: string, open: PreviewScreen): PreviewScreen | null {
  const has = (x: FlowStep) => x.words !== "buttons" && x.words.some((g) => g.keys.includes(word));
  const here = flow.find((x) => x.key === open);
  if (here && has(here)) return here.key;
  return flow.find(has)?.key ?? null;
}
const SCREEN_MODE: Partial<Record<PreviewScreen, AnswerMode>> = { accept: "accept", payg: "payg", changes: "changes", decline: "decline" };

/** A made-up estimate for the layout editor: a season program, an add-on package and two add-on services. */
export function sampleEstimateData(company: PortalCompany, offer: boolean, screen: PreviewScreen = "start"): EstimateData {
  const year = new Date().getFullYear() + 1;
  const line = (id: string, description: string, cents: number, more: Partial<EstimateLine> = {}): EstimateLine => ({
    id, description, quantity: 1, unitPriceCents: cents, visits: 1, taxRate: 0, amountCents: cents, optional: false, selected: true, recommended: false, included: true, address: null, ...more,
  });
  const round = (id: string, d: string, timing: string) => line(id, d, 5200, { packageId: "p1", packageName: "Eco Lawn Program", timing });
  const shrub = (id: string, d: string, timing: string) => line(id, d, 6500, { packageId: "p2", packageName: "Tree & Shrub Program", optional: true, selected: false, recommended: true, included: false, timing });
  return {
    company, taxName: "Sales tax", canRespond: true, payments: { enabled: true, publishableKey: "pk_preview", testMode: false },
    estimate: {
      number: 1001, title: `Your ${year} Lawn Program`, status: "sent", statusLabel: "Sent", issueDate: `${year - 1}-11-30`, validUntil: `${year}-01-31`, expired: false, discountPercent: 0,
      customer: { name: "Pat Sample" }, serviceAddress: "12 Elm St, Norman, OK 73069", terms: "Service renews automatically each year. To make changes or cancel, call or email us.",
      customerNotes: "Thank you for choosing us! Every application is guaranteed.", respondedAt: null, responseName: null, responseComment: null,
      subtotalCents: 20800, discountCents: 0, taxCents: 0, totalCents: 20800, deposit: null,
      lines: [
        round("r1", "Early Spring", "Feb to Mar"), round("r2", "Late Spring", "Apr to May"), round("r3", "Summer", "Jun to Jul"), round("r4", "Fall", "Sep to Oct"),
        shrub("s1", "Spring shrubs", "Mar to Apr"), shrub("s2", "Summer shrubs", "Jun to Jul"), shrub("s3", "Fall shrubs", "Sep to Oct"),
        line("g", "Grub control", 8500, { optional: true, selected: false, included: false }), line("a", "Core aeration", 9500, { optional: true, selected: false, included: false }),
      ],
      packages: [{ id: "p1", name: "Eco Lawn Program", rounds: 4, totalCents: 20800 }, { id: "p2", name: "Tree & Shrub Program", rounds: 3, totalCents: 19500 }],
      prepay: offer ? { kind: "percent", value: 5, savings: "5%", discountCents: 1040, deadline: `${year}-01-31` } : null,
      ...answered(screen, year, offer),
    },
    ...(screen === "card" || screen === "thanks" ? { card: { needed: true, onFile: false, autopay: null } } : {}),
    ...(["accepted", "prepaid", "paygAccepted", "card", "thanks", "declined", "declinedPage", "expired"].includes(screen) ? { canRespond: false } : {}),
  };
}
/** How the sample was answered on each screen (Pat accepted it, asked for a change, declined it, or it ran out). */
function answered(screen: PreviewScreen, year: number, offer = false): Partial<EstimateData["estimate"]> {
  const at = `${year - 1}-12-02T15:00:00.000Z`;
  const prepaid = { status: "accepted", statusLabel: "Accepted", respondedAt: at, responseName: "Pat Sample", deposit: { rule: null, words: null, cents: 19760, status: "paid" as const, online: true } };
  if (screen === "prepaid" || (offer && (screen === "card" || screen === "thanks"))) return prepaid;
  if (screen === "accepted" || screen === "paygAccepted" || screen === "card" || screen === "thanks") return { status: "accepted", statusLabel: "Accepted", respondedAt: at, responseName: "Pat Sample" };
  if (screen === "changesSent" || screen === "changesPage") return { status: "changes", statusLabel: "Changes asked for", respondedAt: at, responseComment: "Could you add a fall aeration?" };
  if (screen === "declined" || screen === "declinedPage") return { status: "declined", statusLabel: "Declined", respondedAt: at };
  if (screen === "expired") return { expired: true };
  return {};
}
/** The block's words with their merge tags filled in from the sample estimate, as a customer would see them. */
const SAMPLE_WORDS = ["title", "heading", "sub", "acceptSub", "paygSub", "note", "body", "acceptText", "prepayText", "paygText", "changesText", "declineText", ...ESTIMATE_PAGE_BOXES.map((x) => x.k), ...ESTIMATE_WORD_KEYS];
function sampleWords(b: Block, data: EstimateData): Block {
  const e = data.estimate;
  const vars = {
    ...SAMPLE_TEMPLATE_VARS, COMPANY_NAME: data.company.name || SAMPLE_TEMPLATE_VARS.COMPANY_NAME, CUSTOMER_NAME: e.customer.name,
    CUSTOMER_FIRST_NAME: e.customer.name.split(" ")[0], ESTIMATE_NUMBER: String(e.number), ESTIMATE_TITLE: e.title ?? "",
    ESTIMATE_TOTAL: formatMoney(e.totalCents), ESTIMATE_VALID_UNTIL: e.validUntil ? longDate(e.validUntil) : "", PREPAY_SAVINGS: e.prepay?.savings ?? "5%",
    ESTIMATE_NOTES: e.customerNotes ?? "", ESTIMATE_TERMS: e.terms ?? "",
  };
  const p = { ...b.p };
  const rich = new Set(["title", "heading", "sub", "acceptSub", "paygSub", "note", "body", ...ESTIMATE_PAGE_BOXES.map((x) => x.k)]);
  for (const k of SAMPLE_WORDS) if (typeof p[k] === "string" && (p[k] as string).includes("{{")) p[k] = fillTags(p[k] as string, vars, { html: rich.has(k) });
  return { ...b, p };
}

/** One of the estimate's blocks drawn with the sample, for the builder's stage (merge tags filled in from it). */
export function SampleBlock({ b, design, data, screen = "start" }: { b: Block; design: EmailDesign; data: EstimateData; screen?: PreviewScreen }) {
  const acceptP = acceptBlockOf(design)?.p;
  const c = useEstimate(data, { token: "preview", via: "email", preview: true, onData: () => {}, startMode: SCREEN_MODE[screen] ?? null, acceptP: acceptP ? sampleWords({ id: "a", type: "est_accept", p: acceptP }, data).p : undefined });
  const shown = sampleWords(b, data);
  // The pages after an answer stand on their own, in the Accept Buttons block's words: drawn in that block's place,
  // with the estimate's other blocks left off (the customer doesn't see them under it).
  if (PAGE_SCREENS.includes(screen)) {
    if (b.type !== "est_accept") return null;
    const words = (k: string, std: string) => estimateWord(shown.p, k, std);
    if (screen === "card") {
      return (
        <div className="est-doc sample" style={designStyle(design)}>
          <div className="pt-card pt-pay est-card-step est-page"><CardStepWords number={data.estimate.number} words={words} box={pageBox(shown.p, "cardBox")} />
            <p className="pt-muted small">(The secure card or bank account form shows here.)</p>
            <div className="pt-actions"><button type="button" className="pt-btn primary big" data-word="cardButton">{words("cardButton", "Save")}</button></div>
            <p style={{ margin: "14px 0 0" }}><button type="button" className="pt-link" data-word="cardLater">{words("cardLater", "I'll do this later")}</button></p></div>
        </div>
      );
    }
    const kind = screen === "thanks" ? "thanks" : screen === "changesPage" ? "changes" : "declined";
    const heading = kind === "thanks" ? words("thanksHeading", "Thank You!") : kind === "changes" ? words("changesPageHeading", "Thanks, We Got Your Message") : words("declinedPageHeading", "Thanks for Letting Us Know");
    return (
      <div className="est-doc sample" style={designStyle(design)}>
        <AnswerPageView kind={kind} heading={heading} box={pageBox(shown.p, kind === "thanks" ? "thanksBox" : kind === "changes" ? "changesBox" : "declinedBox", data.company)}
          facts={answeredFacts(c)} note={kind === "thanks" ? words("cardThanks", "Your payment method is saved.") : null}
          noteHint="(Editor only.) The green line shows only to a customer who has just saved a card or bank account on the card page. Customers who don't need one don't see it."
          viewText={words("viewEstimateText", "View your estimate")} />
      </div>
    );
  }
  return <div className="est-doc sample" style={designStyle(design)}><EstBlock b={shown} c={c} /></div>;
}

/** The top of the card on file step: the thanks, its heading and the layout's instructions above the card form. */
function CardStepWords({ number, words, box, head }: { number: number; words: (k: string, std: string) => string; box: string; head?: React.Ref<HTMLHeadingElement> }) {
  return (
    <>
      <p className="pt-note ok" role="status" style={{ marginTop: 0 }} data-word="cardAccepted">{words("cardAccepted", `Estimate ${number} is accepted. Thank you!`)}</p>
      <h1 className="pt-h1 est-page-head" tabIndex={-1} ref={head} data-word="cardHeading">{words("cardHeading", "One More Step: A Card on File")}</h1>
      <Rich as="div" className="est-rich-note est-page-box" word="cardBox" html={box} />
    </>
  );
}

/**
 * After accepting, when a card on file is required: a card (or bank account) on file before the work can be
 * scheduled. A page of its own, in the layout's words with its box of instructions
 * above Stripe's form, saved with Stripe and only used for their invoices. Saving goes on to the thank-you page;
 * "I'll do this later" goes back to the estimate.
 */
function CardStep({ token, q, number, autopay, words, box, head, onSaved, onLater }: {
  token: string; q: string; number: number; autopay: { on: boolean; wording: string } | null; words: (k: string, std: string) => string; box: string; head?: React.Ref<HTMLHeadingElement>;
  onSaved: (d: EstimateData, checking: boolean) => void; onLater: () => void;
}) {
  // The automatic payments box: starts where their account stands (on, for a new customer); they can untick it before saving.
  const [agree, setAgree] = useState(!!autopay?.on);
  // Stripe's form opens with the page: no button to press first.
  const setup = useStripeSetup({
    start: () => api(`/public/estimates/${token}/card/setup`, { method: "POST" }),
    finish: async (setupIntentId) => {
      const d = await api<EstimateData>(`/public/estimates/${token}/card/finish${q}`, { body: { setupIntentId, ...(autopay ? { autopay: agree } : {}) } });
      // A bank account Stripe has to check first (small test deposits) goes on file once that's done.
      onSaved(d, !d.card?.onFile);
    },
    onSaved: () => {},
    auto: true,
  });
  const ready = setup.phase === "form" || setup.phase === "saving";
  return (
    <div className="pt-card pt-pay est-card-step est-page" data-answer-page="card">
      <CardStepWords number={number} words={words} box={box} head={head} />
      {setup.phase === "loading" && <p className="pt-muted est-card-loading">Loading the secure card form…</p>}
      {setup.phase === "finishing" && <p className="pt-muted est-card-loading">Saving…</p>}
      {ready && (
        <>
          <div ref={setup.box} className="pt-stripe" />
          {autopay && (
            <AutopaySwitch on={agree} disabled={setup.phase === "saving"} onChange={setAgree}>
              {autopay.wording} We&apos;ll email you a receipt each time. Turn it off to pay each invoice yourself.
            </AutopaySwitch>
          )}
          <div className="pt-actions">
            <button className="pt-btn primary big" disabled={setup.phase === "saving"} onClick={setup.submit}>{setup.phase === "saving" ? "Saving…" : words("cardButton", "Save")}</button>
          </div>
        </>
      )}
      {setup.error && <p className="pt-note bad">{setup.error}</p>}
      {setup.phase === "idle" && <div className="pt-actions"><button className="pt-btn primary" onClick={setup.begin}>Try again</button></div>}
      <p style={{ margin: "14px 0 0" }}><button type="button" className="pt-link" onClick={onLater}>{words("cardLater", "I'll do this later")}</button></p>
    </div>
  );
}
