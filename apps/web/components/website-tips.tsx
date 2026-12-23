"use client";
import dynamic from "next/dynamic";
import { useMemo, useState } from "react";
import {
  TIPS_MAX, TIP_BLOCK_DEFAULTS, TIP_FILL_INS, TIP_HIDDEN_BLOCKS, TIP_SEASONS, TIP_SEASON_LABELS, TIP_SEASON_MONTHS, TIP_SUMMARY_MAX, TIP_SUMMARY_MIN, TIP_TITLE_MAX,
  designHasContent, emptyTipDesign, tipSeasonWords, tipSlug, tipWarnings, type EmailDesign, type TipSeason, type WebsiteTip,
} from "@crewdesk/shared";
import { api, fmtDate } from "@/lib/api";
import { useAction, useApi } from "@/lib/hooks";
import { Empty, ErrorBox } from "@/components/ui";
import { Grip, useDragOrder } from "./drag-order";
import type { BuilderKit } from "./email-builder";
import { TO_BIN_OFF } from "@/lib/bin";

// The builder the email templates, estimate layouts and invoices use; it's only fetched when a tip is opened.
const EmailBuilder = dynamic(() => import("./email-builder").then((m) => m.EmailBuilder), { ssr: false, loading: () => <div className="tip-builder-loading">Opening the builder…</div> });

type Tips = { season: TipSeason; tips: WebsiteTip[] };
type Draft = { id: string | null; title: string; summary: string; design: EmailDesign; seasons: TipSeason[]; published: boolean; slug: string; confirmNote: string | null };
const blank = (season: TipSeason): Draft => ({ id: null, title: "", summary: "", design: emptyTipDesign(), seasons: [season], published: true, slug: "", confirmNote: null });
const draftOf = (t: WebsiteTip): Draft => ({ id: t.id, title: t.title, summary: t.summary, design: t.design, seasons: t.seasons, published: t.published, slug: t.slug, confirmNote: t.confirmNote });

/**
 * The builder as a lawn tip uses it: the blocks a web page can show (no raw HTML or email-only blocks), starting
 * out in the website's own sizes and colours, with the blanks the site fills in on the text bar, links that can
 * go to the site's own pages, and photos made web-sized as they're uploaded.
 */
const TIP_KIT: BuilderKit = {
  title: "Lawn tip", blocks: [], render: () => null, settings: [],
  hide: TIP_HIDDEN_BLOCKS, defaults: TIP_BLOCK_DEFAULTS,
  tags: TIP_FILL_INS.map((f) => ({ tag: f.tag, label: f.label })),
  linkPrompt: "Link to (a web address, or one of your own pages such as /weed-control/):",
  linkPlaceholder: "https://  or your own page, like /free-estimate/",
  shrinkPictures: true,
};

/**
 * Marketing → Website → Lawn Tips: the tips on the website's Lawn Tips page. The office builds each one here in
 * the same builder as its email templates (titles, paragraphs, lists, pictures, buttons, in rows and columns),
 * ticks the seasons it's for and decides whether it shows, and drags the tips into the order the site lists them
 * in (so the ones that matter now sit at the top). The site marks the ones for the season of the day "In season
 * now" and gives each a page of its own: the tip alone, with no estimate form beside it.
 */
export function SiteTips() {
  const list = useApi<Tips>("/website/tips");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const d = list.data;
  const shown = d?.tips.filter((t) => t.published).length ?? 0;
  // Dragged into a new order: saved as the tip is let go, and the website preview is rebuilt to match.
  const order = useAction();
  const drag = useDragOrder((d?.tips ?? []).map((t) => t.id), (ids, moved) => order.run(async () => {
    const next = await api<Tips>("/website/tips/order", { method: "PUT", body: { ids } });
    list.setData(next);
    // Where it now sits on the website: counted among the tips that show (a hidden one isn't there at all).
    const tip = next.tips.find((t) => t.id === moved);
    const showing = next.tips.filter((t) => t.published);
    const at = showing.findIndex((t) => t.id === moved);
    if (tip && at < 0) setNotice(`"${tip.title}" moved. It's hidden, so it isn't on the website; it keeps this place for when you show it.`);
    else if (tip) setNotice(`"${tip.title}" is now ${at === 0 ? "first" : at === showing.length - 1 ? "last" : `number ${at + 1}`} of ${showing.length} on the website's Lawn Tips page.`);
  }), { disabled: !!draft });
  return (
    <div className="card stack" data-site-tips>
      <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-start" }}>
        <div>
          <h2 style={{ margin: 0 }}>Lawn Tips</h2>
          <p className="muted" style={{ margin: "4px 0 0" }}>
            The tips on your website&apos;s <strong>Lawn Tips</strong> page (in its top menu). Write them here, and drag them into the order you want: the site lists them top to bottom as they are here, so keep the ones that matter now at the top.
            {d ? ` It's ${TIP_SEASON_LABELS[d.season].toLowerCase()} now (${TIP_SEASON_MONTHS[d.season]}).` : ""}
          </p>
        </div>
        {!draft && d && <button type="button" className="btn primary" disabled={d.tips.length >= TIPS_MAX} onClick={() => { setNotice(null); setDraft(blank(d.season)); }}>New tip</button>}
      </div>
      <ErrorBox error={list.error || order.error} />
      {notice && !draft && <div className="alert ok" data-tips-notice>{notice}</div>}
      {draft && d ? (
        <TipEditor key={draft.id ?? "new"} start={draft} season={d.season} onCancel={() => setDraft(null)}
          onDone={(message) => { setDraft(null); setNotice(message); void list.reload(); }} />
      ) : d && (d.tips.length ? (
        <>
          <ul className="tip-list" ref={drag.box}>
            {drag.sorted(d.tips, (t) => t.id).map((t) => (
              <li key={t.id} data-tip={t.slug} {...drag.row(t.id)}>
                <Grip drag={drag} id={t.id} name={t.title} />
                <div className="tip-main">
                  <button type="button" className="tip-title" onClick={() => { setNotice(null); setDraft(draftOf(t)); }}>{t.title}</button>
                  <span className="muted tip-summary">{t.summary}</span>
                  <span className="tip-facts">
                    {t.published ? <span className="badge ok">On the website</span> : <span className="badge">Hidden</span>}
                    {t.published && t.inSeason && <span className="badge info">In season now</span>}
                    <span className="muted">{tipSeasonWords(t.seasons)}</span>
                    {t.confirmNote && <span className="badge warn" title={t.confirmNote}>Please check this one</span>}
                    <span className="muted">· changed {fmtDate(t.updatedAt)}{t.updatedBy ? ` by ${t.updatedBy}` : ""}</span>
                  </span>
                </div>
                <div className="row tip-acts">
                  {t.published && <a className="btn sm" href={`/site-preview/lawn-tips/${t.slug}/`} target="_blank" rel="noreferrer">See it</a>}
                  <button type="button" className="btn sm" onClick={() => { setNotice(null); setDraft(draftOf(t)); }}>Edit</button>
                </div>
              </li>
            ))}
          </ul>
          <p className="muted" style={{ margin: 0, fontSize: 13 }}>
            {shown} of {d.tips.length} on the website, in this order. Drag a tip by the dots on its left to move it up or down (or press the up and down arrow keys on the dots); a new tip starts at the top. A new, changed or moved tip shows in the{" "}
            <a href="/site-preview/lawn-tips/" target="_blank" rel="noreferrer">website preview</a> as soon as it is saved.
          </p>
        </>
      ) : <Empty>No tips yet, so the Lawn Tips page says new tips are on the way. Click <strong>New tip</strong> to write the first.</Empty>)}
    </div>
  );
}

function TipEditor({ start, season, onCancel, onDone }: { start: Draft; season: TipSeason; onCancel: () => void; onDone: (message: string) => void }) {
  const [t, setT] = useState<Draft>(start);
  const set = (patch: Partial<Draft>) => setT((was) => ({ ...was, ...patch }));
  const save = useAction();
  const remove = useAction();
  const fresh = !t.id;
  const hasWords = designHasContent(t.design);
  const warnings = useMemo(() => (t.title || hasWords ? tipWarnings(t) : []), [t, hasWords]);
  const count = t.summary.trim().length;
  const address = t.slug || tipSlug(t.title) || "your-tip";
  const toggle = (s: TipSeason) => set({ seasons: t.seasons.includes(s) ? t.seasons.filter((x) => x !== s) : TIP_SEASONS.filter((x) => x === s || t.seasons.includes(x)) });
  const dirty = JSON.stringify(t) !== JSON.stringify(start);
  return (
    <div className="stack tip-editor" data-tip-editor>
      <strong>{fresh ? "New Tip" : "Edit the Tip"}</strong>
      {t.confirmNote && <div className="alert warn" data-tip-confirm><strong>From when the site was written:</strong> {t.confirmNote} Saving the tip tells the website you&apos;ve checked it, and takes this off the preview&apos;s list of things to confirm.</div>}
      <label>Title<input value={t.title} maxLength={TIP_TITLE_MAX} required onChange={(e) => set({ title: e.target.value })} placeholder="When Should Pre Emergent Go Down?" autoFocus={fresh} /><span className="muted field-hint">The heading of the tip&apos;s page and the link on the Lawn Tips page.</span></label>
      <label>Summary
        <textarea value={t.summary} rows={2} maxLength={TIP_SUMMARY_MAX} required onChange={(e) => set({ summary: e.target.value })} placeholder="A sentence or two saying what the tip covers." />
        <span className={`field-hint ${count && (count < TIP_SUMMARY_MIN || count > TIP_SUMMARY_MAX) ? "warn-text" : "muted"}`}>{count} of {TIP_SUMMARY_MIN} to {TIP_SUMMARY_MAX} characters. It sits under the title on the Lawn Tips page, and it&apos;s what Google shows under the link.</span>
      </label>
      <fieldset className="tip-seasons">
        <legend>Good for</legend>
        {TIP_SEASONS.map((s) => <label key={s} className="check" title={TIP_SEASON_MONTHS[s]}><input type="checkbox" checked={t.seasons.includes(s)} onChange={() => toggle(s)} /> {TIP_SEASON_LABELS[s]}{s === season ? " (now)" : ""}</label>)}
        <span className="muted field-hint">{t.seasons.length ? "The site marks it \"In season now\" during those seasons. Where it sits in the list is up to you: drag it on the list of tips." : "No season ticked: it's for all year, and is never marked \"In season now\"."}</span>
      </fieldset>
      <div className="tip-builder" data-tip-builder>
        <span className="tip-label">The tip</span>
        <span className="muted field-hint" style={{ marginBottom: 8 }}>
          The same builder as your email templates. Drag <strong>Title</strong>, <strong>Paragraph</strong>, <strong>List</strong>, <strong>Image</strong> or <strong>Button</strong> onto the page (or click one), and type right on it.
          For pictures side by side, or a picture beside words, add a row with columns from <strong>Rows</strong>.
        </span>
        <EmailBuilder value={t.design} onChange={(design) => set({ design })} kit={TIP_KIT}
          extra={(
            <>
              <div className="eb-section">ON YOUR WEBSITE</div>
              <div className="eb-field col"><small>
                A tip takes your website&apos;s own width, typeface and background, so there is nothing to set for the page. What you set on a block or a row (size, color, spacing, alignment, a picture&apos;s width) shows on the site as set.
                Columns sit side by side on a computer and stack on a phone; the Mobile button above the page shows how. What you change on the Mobile view (sizes, padding, colors, words) is for phones only.
              </small></div>
              <div className="eb-section">BLANKS THE SITE FILLS IN</div>
              <div className="eb-field col"><small>{TIP_FILL_INS.map((f) => <span key={f.tag} style={{ display: "block" }}><code>{`{{${f.tag}}}`}</code> {f.label}</span>)}They are under <strong>Merge tags</strong> on the bar that shows while you type.</small></div>
            </>
          )} />
        <span className="muted field-hint">
          Photos are made web-sized as they upload (JPEG, PNG or GIF). Give each picture a few words of <strong>Alternate text</strong>. A link or a button can go to one of your own pages: type its address from the first slash, such as /weed-control/.
        </span>
      </div>
      <div className="row" style={{ alignItems: "flex-end", flexWrap: "wrap" }}>
        <label>Address on the site
          <span className="tip-address"><span className="muted">/lawn-tips/</span><input value={t.slug} maxLength={60} onChange={(e) => set({ slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]+/g, "-") })} placeholder={tipSlug(t.title) || "made-from-the-title"} aria-label="Address on the site" /><span className="muted">/</span></span>
        </label>
      </div>
      {!fresh && t.slug !== start.slug && <span className="warn-text" style={{ fontSize: 13 }}>Changing the address breaks any link to the old one (/lawn-tips/{start.slug}/), including Google&apos;s until it reads the site again.</span>}
      <label className="check"><input type="checkbox" checked={t.published} onChange={(e) => set({ published: e.target.checked })} /> Show it on the website</label>
      {warnings.length > 0 && <ul className="tip-warnings" data-tip-warnings>{warnings.map((w) => <li key={w}>{w}</li>)}</ul>}
      <ErrorBox error={save.error || remove.error} />
      <div className="row" style={{ justifyContent: "space-between", flexWrap: "wrap" }}>
        <div className="row">
          <button type="button" className="btn primary" disabled={save.busy || !t.title.trim() || !t.summary.trim() || !hasWords} onClick={() => save.run(async () => {
            const body = { title: t.title, summary: t.summary, design: t.design, seasons: t.seasons, published: t.published, slug: t.slug || null };
            if (fresh) await api("/website/tips", { body }); else await api(`/website/tips/${t.id}`, { method: "PUT", body });
            onDone(t.published ? `Saved. "${t.title}" is on the website's Lawn Tips page${fresh ? ", at the top of the list. Drag it lower if other tips matter more now" : ""}. The preview shows it now.` : `Saved. "${t.title}" is hidden, so it isn't on the website.`);
          })}>{save.busy ? "Saving…" : fresh ? "Add the tip" : "Save the tip"}</button>
          <button type="button" className="btn" onClick={() => { if (!dirty || confirm("Leave without saving your changes?")) onCancel(); }}>Cancel</button>
          <span className="muted" style={{ fontSize: 13 }}>Its page will be /lawn-tips/{address}/</span>
        </div>
        {!fresh && <button type="button" className="btn bad-text" disabled={remove.busy} onClick={() => {
          if (!confirm(`Delete "${start.title}"? Its page comes off the website. To keep it for next year, untick "Show it on the website" instead. ${TO_BIN_OFF}`)) return;
          remove.run(async () => { await api(`/website/tips/${t.id}`, { method: "DELETE" }); onDone(`Deleted "${start.title}".`); });
        }}>Delete</button>}
      </div>
    </div>
  );
}
