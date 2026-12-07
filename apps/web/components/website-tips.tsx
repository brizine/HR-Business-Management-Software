"use client";
import dynamic from "next/dynamic";
import { useMemo, useState } from "react";
import {
  TIPS_MAX, TIP_FILL_INS, TIP_SEASONS, TIP_SEASON_LABELS, TIP_SEASON_MONTHS, TIP_SUMMARY_MAX, TIP_SUMMARY_MIN, TIP_TITLE_MAX, WEBSITE_SERVICES,
  tipSeasonWords, tipSlug, tipWarnings, type TipSeason, type WebsiteTip,
} from "@crewdesk/shared";
import { api, fmtDate } from "@/lib/api";
import { useAction, useApi } from "@/lib/hooks";
import { Empty, ErrorBox } from "@/components/ui";

// The same editor as Resources → Documents; it's only fetched when a tip is opened.
const DocEditor = dynamic(() => import("./marketing-docs").then((m) => m.DocEditor), { ssr: false, loading: () => <div className="hwd-editor hwd-editor-loading" /> });

type Tips = { season: TipSeason; tips: WebsiteTip[] };
type Draft = { id: string | null; title: string; summary: string; body: string; seasons: TipSeason[]; service: string; published: boolean; slug: string; confirmNote: string | null };
const blank = (season: TipSeason): Draft => ({ id: null, title: "", summary: "", body: "", seasons: [season], service: "", published: true, slug: "", confirmNote: null });
const draftOf = (t: WebsiteTip): Draft => ({ id: t.id, title: t.title, summary: t.summary, body: t.body, seasons: t.seasons, service: t.service ?? "", published: t.published, slug: t.slug, confirmNote: t.confirmNote });
const FILL_INS = TIP_FILL_INS.map((f) => ({ label: f.label, tag: f.tag }));

/**
 * Marketing → Website → Lawn Tips: the tips on the website's Lawn Tips page. The office writes each one here with
 * the Documents editor, ticks the seasons it's for and decides whether it shows. The site puts the tips for the
 * season of the day first and gives each a page of its own.
 */
export function SiteTips() {
  const list = useApi<Tips>("/website/tips");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const d = list.data;
  const shown = d?.tips.filter((t) => t.published).length ?? 0;
  return (
    <div className="card stack" data-site-tips>
      <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-start" }}>
        <div>
          <h2 style={{ margin: 0 }}>Lawn Tips</h2>
          <p className="muted" style={{ margin: "4px 0 0" }}>
            The tips on your website&apos;s <strong>Lawn Tips</strong> page (in its top menu). Write them here, tick the seasons each is for, and the site lists this season&apos;s first.
            {d ? ` It's ${TIP_SEASON_LABELS[d.season].toLowerCase()} now (${TIP_SEASON_MONTHS[d.season]}).` : ""}
          </p>
        </div>
        {!draft && d && <button type="button" className="btn primary" disabled={d.tips.length >= TIPS_MAX} onClick={() => { setNotice(null); setDraft(blank(d.season)); }}>New tip</button>}
      </div>
      <ErrorBox error={list.error} />
      {notice && !draft && <div className="alert ok" data-tips-notice>{notice}</div>}
      {draft && d ? (
        <TipEditor key={draft.id ?? "new"} start={draft} season={d.season} onCancel={() => setDraft(null)}
          onDone={(message) => { setDraft(null); setNotice(message); void list.reload(); }} />
      ) : d && (d.tips.length ? (
        <>
          <ul className="tip-list">
            {d.tips.map((t) => (
              <li key={t.id} data-tip={t.slug}>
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
            {shown} of {d.tips.length} on the website. A tip with no season ticked is for all year and comes after this season&apos;s. A new or changed tip shows in the{" "}
            <a href="/site-preview/lawn-tips/" target="_blank" rel="noreferrer">website preview</a> within a minute.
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
  const warnings = useMemo(() => (t.title || t.body ? tipWarnings(t) : []), [t]);
  const count = t.summary.trim().length;
  const address = t.slug || tipSlug(t.title) || "your-tip";
  const toggle = (s: TipSeason) => set({ seasons: t.seasons.includes(s) ? t.seasons.filter((x) => x !== s) : TIP_SEASONS.filter((x) => x === s || t.seasons.includes(x)) });
  const dirty = JSON.stringify(t) !== JSON.stringify(start);
  return (
    <form className="stack tip-editor" data-tip-editor onSubmit={(e) => {
      e.preventDefault();
      save.run(async () => {
        const body = { title: t.title, summary: t.summary, body: t.body, seasons: t.seasons, service: t.service || null, published: t.published, slug: t.slug || null };
        if (fresh) await api("/website/tips", { body }); else await api(`/website/tips/${t.id}`, { method: "PUT", body });
        onDone(t.published ? `Saved. "${t.title}" is on the website's Lawn Tips page${t.seasons.includes(season) ? ", among this season's tips" : ""}. The preview shows it within a minute.` : `Saved. "${t.title}" is hidden, so it isn't on the website.`);
      });
    }}>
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
        <span className="muted field-hint">{t.seasons.length ? "The site lists it first, marked \"In season now\", during those seasons. It stays on the site the rest of the year." : "No season ticked: it's for all year, listed after the tips for the season."}</span>
      </fieldset>
      <div>
        <span className="tip-label">The tip</span>
        <DocEditor value={t.body} onChange={(body) => set({ body })} label="The tip" tags={FILL_INS} tagsLabel="Insert a blank the site fills in" tagsTip="Put this blank where the cursor is; the website fills it in" />
        <span className="muted field-hint">Use <strong>+</strong> or <strong>¶</strong> for headings and lists. To link to one of your own pages, type its address from the first slash, such as /weed-control/ or /eco-lawn-service/.</span>
      </div>
      <div className="row" style={{ alignItems: "flex-end", flexWrap: "wrap" }}>
        <label>The estimate form beside it is for
          <select value={t.service} onChange={(e) => set({ service: e.target.value })}>
            <option value="">Any service</option>
            {WEBSITE_SERVICES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
          </select>
        </label>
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
          <button className="btn primary" disabled={save.busy || !t.title.trim() || !t.body.trim()}>{save.busy ? "Saving…" : fresh ? "Add the tip" : "Save the tip"}</button>
          <button type="button" className="btn" onClick={() => { if (!dirty || confirm("Leave without saving your changes?")) onCancel(); }}>Cancel</button>
          <span className="muted" style={{ fontSize: 13 }}>Its page will be /lawn-tips/{address}/</span>
        </div>
        {!fresh && <button type="button" className="btn bad-text" disabled={remove.busy} onClick={() => {
          if (!confirm(`Delete "${start.title}"? Its page comes off the website. To keep it for next year, untick "Show it on the website" instead.`)) return;
          remove.run(async () => { await api(`/website/tips/${t.id}`, { method: "DELETE" }); onDone(`Deleted "${start.title}".`); });
        }}>Delete</button>}
      </div>
    </form>
  );
}
