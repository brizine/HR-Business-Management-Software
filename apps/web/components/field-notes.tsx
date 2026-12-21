"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { FIELD_NOTE_SCOPE_LABELS, PHOTO_LABELS, PHOTO_LABEL_NAMES, isImageType, isPhotoLabel, isVideoType, visitNumber, type FieldNoteScope, type FieldNoteView, type PhotoLabel } from "@crewdesk/shared";
import { API_URL, api, fmtDate, fmtDateTime } from "@/lib/api";
import { useAction, useApi } from "@/lib/hooks";
import { Icon } from "./icons";
import { Empty, ErrorBox } from "./ui";
import { PhotoFacts, type PhotoLocation } from "./visit-files";
import { BoxTools } from "@/components/box-tools";

/** One note from the field, with what the office can do about it. `here`: on its property's own page (a row in that box, no link back to the page). */
function NoteCard({ n, onChanged, here = false }: { n: FieldNoteView; onChanged: () => void; here?: boolean }) {
  const act = useAction();
  const [sharing, setSharing] = useState(false);
  const [text, setText] = useState(n.body);
  const review = (reviewed: boolean) => act.run(async () => { await api(`/field-notes/${n.id}/review`, { method: "POST", body: { reviewed } }); onChanged(); });
  const share = () => act.run(async () => { await api(`/field-notes/${n.id}/share`, { method: "POST", body: { text: text.trim() } }); setSharing(false); onChanged(); });
  return (
    <div className={here ? "field-note here" : "card field-note"} data-field-note>
      <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-start", gap: 12 }}>
        <div style={{ minWidth: 0 }}>
          <span className={`badge ${n.scope === "property" ? "warn" : ""}`}>{FIELD_NOTE_SCOPE_LABELS[n.scope]}</span>{" "}
          <span className="muted">{[n.by ?? "Someone who has since left", fmtDateTime(n.at)].join(" · ")}</span>
          <p style={{ margin: "6px 0", whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{n.body}</p>
          <div className="muted" style={{ fontSize: 13 }}>
            {/* Where it came from: the stop's work order, a click away. */}
            {n.visit ? <>From <Link href={`/visits/${n.visit.id}`} data-note-source>{visitNumber(n.visit.number)} {n.visit.title}{n.visit.date ? ` (${fmtDate(n.visit.date)})` : ""}</Link></> : "The work order it came from has been deleted"}
            {n.property && !here && <>{n.visit ? " · " : ""}<Link href={`/properties/${n.property.id}`}>{n.property.address}</Link></>}
            {n.customer && <>{" · "}<Link href={`/customers/${n.customer.id}`}>{n.customer.name}</Link></>}
          </div>
          {n.sharedAt && <div className="muted" style={{ fontSize: 13, marginTop: 4 }} data-shared>Put in the property&rsquo;s notes {fmtDateTime(n.sharedAt)}: techs see it on every stop there.</div>}
          {n.reviewedAt && <div className="muted" style={{ fontSize: 13 }}>Read {fmtDateTime(n.reviewedAt)}{n.reviewedBy ? ` by ${n.reviewedBy}` : ""}</div>}
        </div>
        <div className="row" style={{ flexShrink: 0 }}>
          {n.property && !n.sharedAt && !sharing && <button type="button" className="btn" disabled={act.busy} onClick={() => { setText(n.body); setSharing(true); }}>Add to the property&rsquo;s notes…</button>}
          {!n.reviewedAt && <button type="button" className="btn primary" disabled={act.busy} onClick={() => review(true)}>Mark read</button>}
          {n.reviewedAt && <button type="button" className="btn" disabled={act.busy} onClick={() => review(false)}>Not read yet</button>}
        </div>
      </div>
      {sharing && (
        <form className="card inset stack" style={{ marginTop: 10 }} onSubmit={(e) => { e.preventDefault(); if (text.trim()) share(); }} data-share-form>
          <label>What techs should see on every stop at this property
            <textarea rows={3} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} />
          </label>
          <p className="muted" style={{ margin: 0, fontSize: 13 }}>It goes on the end of the property&rsquo;s <strong>Access notes</strong>, which show on the stop in the phone app and on dispatch. Reword it first if the tech wrote it for you, not for the next tech. The note is marked read.</p>
          <div className="row"><button className="btn primary" disabled={act.busy || !text.trim()}>Add to the property&rsquo;s notes</button><button type="button" className="btn" onClick={() => setSharing(false)}>Cancel</button></div>
        </form>
      )}
      <ErrorBox error={act.error} />
    </div>
  );
}

/** The office's list of notes from the field: the ones nobody has read yet, and the ones that have been. */
export function FieldNotesList() {
  const [tab, setTab] = useState<"new" | "reviewed">("new");
  const list = useApi<{ waiting: number; notes: FieldNoteView[] }>(`/field-notes?status=${tab}`);
  const notes = list.data?.notes ?? [];
  return (
    <>
      <div className="tabs" role="tablist" aria-label="Notes from the field" style={{ marginBottom: 12 }}>
        <button type="button" role="tab" aria-selected={tab === "new"} onClick={() => setTab("new")}>To read{list.data?.waiting ? ` (${list.data.waiting})` : ""}</button>
        <button type="button" role="tab" aria-selected={tab === "reviewed"} onClick={() => setTab("reviewed")}>Read</button>
      </div>
      <ErrorBox error={list.error} />
      {!notes.length && !list.loading && <Empty>{tab === "new" ? "Nothing waiting. Notes techs send from a stop in the phone app show here." : "Nothing marked read yet."}</Empty>}
      <div className="stack">{notes.map((n) => <NoteCard key={n.id} n={n} onChanged={list.reload} />)}</div>
    </>
  );
}

/**
 * On a property's page: every note techs sent the office from stops there, newest first, read or not, with the same
 * Mark read and Add to the property's notes… as Schedule → Notes from the Field. `onShared`: the property's own notes
 * changed (a note was added to them), so the page reads the property again.
 */
export function PropertyFieldNotes({ propertyId, onShared }: { propertyId: string; onShared?: () => void }) {
  const list = useApi<{ waiting: number; notes: FieldNoteView[] }>(`/field-notes?propertyId=${propertyId}`);
  const notes = list.data?.notes ?? [];
  const waiting = list.data?.waiting ?? 0;
  const changed = () => { list.reload(); onShared?.(); };
  return (
    <div className="card stack" id="field-notes" data-lkey="property-field-notes" data-lheight-default="medium" data-property-field-notes>
      <div className="row box-head">
        <h2 style={{ margin: 0, fontSize: 16 }}>Notes from the Field</h2>
        {notes.length > 0 && <span className="box-count"> · {notes.length}{waiting > 0 && <> <span className="badge warn" data-to-read>{waiting} to read</span></>}</span>}
        <Link className="btn no-print" href="/field-notes">All notes from the field</Link>
        <BoxTools name="Notes from the Field" />
      </div>
      <p className="muted" style={{ margin: 0, fontSize: 13 }}>What techs sent the office from stops at this property, newest first. For the office only: customers never see these.</p>
      <ErrorBox error={list.error} />
      {list.data && !notes.length && <p className="muted" style={{ margin: 0 }} data-none>No notes from the field here yet. When a tech taps <strong>Note for the office</strong> on a stop at this property, it shows here.</p>}
      {notes.length > 0 && <div data-notes-list>{notes.map((n) => <NoteCard key={n.id} n={n} here onChanged={changed} />)}</div>}
    </div>
  );
}

/** On a work order: the notes its crew sent the office from this stop (the office sees all of them; a tech their own). */
export function VisitFieldNotes({ notes, canReview, onChanged }: { notes: { id: string; body: string; scope: FieldNoteScope; by: string | null; at: string; reviewed: boolean; shared: boolean }[]; canReview: boolean; onChanged: () => void }) {
  const act = useAction();
  if (!notes.length) return null;
  return (
    <div className="card stack" data-visit-field-notes>
      <div className="row" style={{ justifyContent: "space-between" }}>
        <h2 style={{ margin: 0 }}>Notes from the Field{notes.some((n) => !n.reviewed) && <span className="badge warn" style={{ marginLeft: 8 }}>{notes.filter((n) => !n.reviewed).length} to read</span>}</h2>
        {canReview && <Link className="btn" href="/field-notes">All notes from the field</Link>}
      </div>
      <p className="muted" style={{ margin: 0, fontSize: 13 }}>For the office only. Customers never see these.</p>
      <ul className="plain-list">
        {notes.map((n) => (
          <li key={n.id}>
            <span className={`badge ${n.scope === "property" ? "warn" : ""}`}>{FIELD_NOTE_SCOPE_LABELS[n.scope]}</span>{" "}
            <span className="muted">{[n.by, fmtDateTime(n.at)].filter(Boolean).join(" · ")}{n.shared ? " · in the property's notes" : n.reviewed ? " · read" : ""}</span>
            <div style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{n.body}</div>
            {canReview && !n.reviewed && <button type="button" className="linkbtn" disabled={act.busy} onClick={() => act.run(async () => { await api(`/field-notes/${n.id}/review`, { method: "POST", body: { reviewed: true } }); onChanged(); })}>Mark read</button>}
          </li>
        ))}
      </ul>
      <ErrorBox error={act.error} />
    </div>
  );
}

type Photo = {
  id: string; fileName: string; contentType: string; sizeBytes: number; caption: string | null; label: string | null; createdAt: string; uploadedBy: string | null;
  takenAt?: string | null; location?: PhotoLocation | null;
  visit: { id: string; number: number; title: string; date: string | null };
};
// Browsers can't show HEIC (except Safari), so those are a file to download.
const showable = (t: string) => isImageType(t) && t !== "image/heic" && t !== "image/heif";

/**
 * A property's photos in one place: every picture and short video from its work orders, newest first, by what each
 * shows. `strip`: a few of the newest in a row with a link to the rest (the dispatch stop).
 */
export function PropertyPhotos({ propertyId, strip = false }: { propertyId: string; strip?: boolean }) {
  const list = useApi<{ total: number; photos: Photo[] }>(`/property-photos/${propertyId}?limit=${strip ? 6 : 200}`);
  const [only, setOnly] = useState<PhotoLabel | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const all = list.data?.photos ?? [];
  const labelled = PHOTO_LABELS.filter((l) => all.some((f) => f.label === l));
  const photos = only && labelled.includes(only) ? all.filter((f) => f.label === only) : all;
  const url = (f: Photo, download = false) => `${API_URL}/property-photos/${propertyId}/${f.id}${download ? "?download=1" : ""}`;
  useEffect(() => { setOpen(null); }, [only]);
  const tile = (f: Photo, i: number) => (
    <button key={f.id} type="button" className="file-tile" onClick={() => setOpen(i)} title={f.caption ?? f.fileName}>
      {showable(f.contentType) ? <img src={url(f)} alt={f.caption ?? f.fileName} loading="lazy" />
        : <span className="file-icon"><Icon name={isVideoType(f.contentType) ? "monitor" : "clipboard"} size={28} /><span>{isVideoType(f.contentType) ? "Video" : "Photo"}</span></span>}
      <span className="file-cap">{isPhotoLabel(f.label) ? <span className={`photo-label ${f.label}`}>{PHOTO_LABEL_NAMES[f.label]}</span> : null}{visitNumber(f.visit.number)}{f.visit.date ? ` · ${fmtDate(f.visit.date)}` : ""}</span>
    </button>
  );
  if (strip) {
    if (!list.data) return <p className="dx-muted">{list.error ?? "Loading…"}</p>;
    if (!list.data.total) return <p className="dx-muted" data-property-photos>No photos at this property yet.</p>;
    return (
      <div data-property-photos>
        <div className="file-grid strip">{all.map(tile)}</div>
        <p className="dx-muted" style={{ marginTop: 6 }}>{list.data.total} photo{list.data.total === 1 ? "" : "s"} at this property. <Link className="dx-link" href={`/properties/${propertyId}#photos`}>See them all →</Link></p>
        {open != null && photos[open] && <PhotoViewer photos={photos} index={open} setIndex={setOpen} url={url} />}
      </div>
    );
  }
  return (
    <div className="card stack" id="photos" data-property-photos>
      <div className="box-head"><h2 style={{ margin: 0, fontSize: 16 }}>Photos</h2>{list.data?.total ? <span className="box-count"> · {list.data.total}</span> : null}<BoxTools name="Photos" /></div>
      <ErrorBox error={list.error} />
      {list.data && !all.length && <p className="muted" style={{ margin: 0 }}>No photos yet. Photos the crew adds to a work order at this property collect here.</p>}
      {labelled.length > 0 && (
        <div className="row" style={{ gap: 6, flexWrap: "wrap" }} role="group" aria-label="Show photos by label">
          <button type="button" className={`chip-btn${only ? "" : " on"}`} aria-pressed={!only} onClick={() => setOnly(null)}>All · {all.length}</button>
          {labelled.map((l) => <button key={l} type="button" className={`chip-btn${only === l ? " on" : ""}`} aria-pressed={only === l} onClick={() => setOnly(only === l ? null : l)}>{PHOTO_LABEL_NAMES[l]} · {all.filter((f) => f.label === l).length}</button>)}
        </div>
      )}
      {photos.length > 0 && <div className="file-grid">{photos.map(tile)}</div>}
      {list.data && list.data.total > all.length && <p className="muted" style={{ margin: 0, fontSize: 13 }}>Showing the newest {all.length} of {list.data.total}. Older ones are on their work orders.</p>}
      {open != null && photos[open] && <PhotoViewer photos={photos} index={open} setIndex={setOpen} url={url} />}
    </div>
  );
}

function PhotoViewer({ photos, index, setIndex, url }: { photos: Photo[]; index: number; setIndex: (i: number | null) => void; url: (f: Photo, d?: boolean) => string }) {
  const f = photos[index];
  const close = useCallback(() => setIndex(null), [setIndex]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
      if (e.key === "ArrowLeft" && index > 0) setIndex(index - 1);
      if (e.key === "ArrowRight" && index < photos.length - 1) setIndex(index + 1);
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [index, photos.length, close, setIndex]);
  return (
    <div className="viewer-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }} role="dialog" aria-label={f.fileName}>
      <div className="viewer">
        <div className="viewer-media">
          {index > 0 && <button type="button" className="viewer-nav prev" aria-label="Previous" onClick={() => setIndex(index - 1)}><Icon name="left" size={22} /></button>}
          {showable(f.contentType) ? <img src={url(f)} alt={f.caption ?? f.fileName} />
            : isVideoType(f.contentType) ? <video src={url(f)} controls playsInline />
            : <a className="btn" href={url(f, true)}>Download {f.fileName}</a>}
          {index < photos.length - 1 && <button type="button" className="viewer-nav next" aria-label="Next" onClick={() => setIndex(index + 1)}><Icon name="right" size={22} /></button>}
        </div>
        <div className="viewer-side stack">
          <div className="row" style={{ justifyContent: "space-between" }}>
            <strong style={{ overflowWrap: "anywhere" }}>{f.fileName}</strong>
            <button type="button" className="cal-icon-btn" aria-label="Close" onClick={close}><Icon name="close" size={18} /></button>
          </div>
          <span className="muted">{[f.uploadedBy, fmtDateTime(f.createdAt)].filter(Boolean).join(" · ")}</span>
          <PhotoFacts takenAt={f.takenAt} createdAt={f.createdAt} location={f.location} />
          {isPhotoLabel(f.label) && <span className={`photo-label ${f.label}`} style={{ alignSelf: "flex-start" }}>{PHOTO_LABEL_NAMES[f.label]}</span>}
          {f.caption && <p style={{ margin: 0 }}>{f.caption}</p>}
          <Link href={`/visits/${f.visit.id}`}>{visitNumber(f.visit.number)} {f.visit.title}{f.visit.date ? ` · ${fmtDate(f.visit.date)}` : ""}</Link>
          <div className="row"><a className="btn" href={url(f, true)}><Icon name="download" size={14} /> Download</a></div>
          <span className="muted">{index + 1} of {photos.length}</span>
        </div>
      </div>
    </div>
  );
}
