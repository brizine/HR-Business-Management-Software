"use client";
import { useState } from "react";
import { TECH_NOTE_SCOPES, type TechNoteScope } from "@crewdesk/shared";
import { api, fmtDateTime } from "@/lib/api";
import { useAction, useApi } from "@/lib/hooks";
import { ErrorBox } from "./ui";
import { BoxTools } from "@/components/box-tools";

/** A note as the crew sees it on a work order (in effect today). */
export interface CrewTechNote { id: string; body: string; scope: string; scopeLabel: string; dates: string }
/** A note as the office sees it: every one on the work order, in effect or not, and who has read it. */
interface OfficeNote extends CrewTechNote {
  serviceTypeIds: string[]; startDate: string | null; endDate: string | null; inEffect: boolean;
  /** Some of the package's services: the rounds it's for (set in Edit package on the property). */
  roundIds?: string[];
  createdBy: string | null; createdAt: string; seenBy: { name: string; at: string }[];
}
type NotesInfo = { notes: OfficeNote[]; package: { id: string; name: string; services: { id: string; name: string }[] } | null; canEdit: boolean };

/**
 * The pop-up the tech gets on tapping Arrived: the notes for this stop. "Got it" closes it and is kept,
 * so the office can see it was read.
 */
export function TechNotesPopup({ visitId, notes, onClose }: { visitId: string; notes: CrewTechNote[]; onClose: () => void }) {
  const act = useAction();
  const gotIt = () => act.run(async () => {
    await api(`/visits/${visitId}/tech-notes/seen`, { method: "POST", body: { ids: notes.map((n) => n.id) } });
    onClose();
  });
  return (
    <div className="cal-modal-backdrop">
      <div className="cal-modal card stack tech-notes-pop" role="alertdialog" aria-modal="true" aria-label="Notes for this stop">
        <h2 style={{ margin: 0 }}>Notes for this stop</h2>
        {notes.map((n) => (
          <div key={n.id} className="tech-note">
            <p style={{ margin: 0, whiteSpace: "pre-wrap" }}>{n.body}</p>
            <div className="muted" style={{ fontSize: 12 }}>{[n.scopeLabel, n.dates].filter(Boolean).join(" · ")}</div>
          </div>
        ))}
        <ErrorBox error={act.error} />
        <div><button type="button" className="btn primary" autoFocus disabled={act.busy} onClick={gotIt}>Got it</button></div>
      </div>
    </div>
  );
}

/** The notes on a work order card while the crew is there (or before), under its own notes. */
export function TechNotesList({ notes }: { notes: CrewTechNote[] | undefined }) {
  if (!notes?.length) return null;
  return (
    <div className="tech-notes-list" aria-label="Notes for the tech">
      {notes.map((n) => (
        <div key={n.id} className="tech-note"><strong>Note:</strong> <span style={{ whiteSpace: "pre-wrap" }}>{n.body}</span>{n.dates && <span className="muted"> ({n.dates})</span>}</div>
      ))}
    </div>
  );
}

type Draft = { id?: string; body: string; scope: TechNoteScope; serviceTypeIds: string[]; roundIds: string[]; startDate: string; endDate: string };
const blank = (): Draft => ({ body: "", scope: "visit", serviceTypeIds: [], roundIds: [], startDate: "", endDate: "" });

/**
 * On the work order page: the notes that pop up for the tech when they tap Arrived. One is for this
 * work order or, on a work order from a package, for the package on this property: Master (every work
 * order from it) or By service (those for the services picked). Start and end dates make one temporary.
 */
export function TechNotesBox({ visitId }: { visitId: string }) {
  const info = useApi<NotesInfo>(`/visits/${visitId}/tech-notes`);
  const act = useAction();
  const [draft, setDraft] = useState<Draft | null>(null);
  const d = info.data;
  const save = () => act.run(async () => {
    if (!draft) return;
    const body = { body: draft.body, scope: draft.scope, serviceTypeIds: draft.scope === "service" ? draft.serviceTypeIds : [], roundIds: draft.scope === "round" ? draft.roundIds : [], startDate: draft.startDate || null, endDate: draft.endDate || null };
    await api(`/visits/${visitId}/tech-notes${draft.id ? `/${draft.id}` : ""}`, { method: draft.id ? "PUT" : "POST", body });
    setDraft(null);
    info.reload();
  });
  const remove = (id: string) => act.run(async () => {
    await api(`/visits/${visitId}/tech-notes/${id}`, { method: "DELETE" });
    info.reload();
  });
  // Some of the package's services (its rounds) is set in Edit package on the property; one written that way keeps it here.
  const scopes = TECH_NOTE_SCOPES.filter((s) => s === "round" ? draft?.scope === "round" : s === "visit" || !!d?.package);
  const scopeText = (s: TechNoteScope) => (s === "visit" ? "This work order only" : s === "package" ? `Master: every work order from ${d?.package?.name ?? "the package"}`
    : s === "round" ? `As it is: ${d?.notes.find((n) => n.id === draft?.id)?.scopeLabel ?? "some of the package's services"} (change which in Edit package, on the property)`
    : `By service: ${d?.package?.name ?? "the package"}'s work orders for…`);
  if (!d) return info.error ? <div className="card"><ErrorBox error={info.error} /></div> : null;
  return (
    <div className="card stack">
      <div className="row box-head">
        <h2 style={{ fontSize: 16, margin: 0 }}>Notes for the Tech</h2>
        {d.canEdit && !draft && <button type="button" className="btn" onClick={() => setDraft(blank())}>Add a note</button>}
        <BoxTools name="Notes for the Tech" />
      </div>
      <p className="muted" style={{ margin: 0, fontSize: 13 }}>They pop up when the tech taps Arrived, and show on the work order while they&apos;re there.</p>
      {!d.notes.length && !draft && <p className="muted" style={{ margin: 0 }}>None yet.</p>}
      {d.notes.map((n) => (
        draft?.id === n.id ? null : (
          <div key={n.id} className="tech-note" style={{ opacity: n.inEffect ? 1 : 0.6 }}>
            <p style={{ margin: 0, whiteSpace: "pre-wrap" }}>{n.body}</p>
            <div className="muted" style={{ fontSize: 12 }}>
              {[n.scopeLabel, n.dates, n.inEffect ? null : "not showing today", n.createdBy ? `by ${n.createdBy}` : null].filter(Boolean).join(" · ")}
            </div>
            {n.seenBy.length > 0 && <div className="muted" style={{ fontSize: 12 }}>Read by {n.seenBy.map((s) => `${s.name} (${fmtDateTime(s.at)})`).join(", ")}</div>}
            {d.canEdit && (
              <div className="row" style={{ gap: 8 }}>
                <button type="button" className="linkbtn" onClick={() => setDraft({ id: n.id, body: n.body, scope: n.scope as TechNoteScope, serviceTypeIds: n.serviceTypeIds, roundIds: n.roundIds ?? [], startDate: n.startDate ?? "", endDate: n.endDate ?? "" })}>Change</button>
                <button type="button" className="linkbtn" onClick={() => confirm(n.scope === "visit" ? "Delete this note?" : "Delete this note? It comes off every work order it's on.") && remove(n.id)}>Delete</button>
              </div>
            )}
          </div>
        )
      ))}
      {draft && (
        <div className="stack tech-note-form">
          <label>Note for the tech<textarea autoFocus maxLength={2000} value={draft.body} onChange={(e) => setDraft({ ...draft, body: e.target.value })} placeholder="Dog is out back; use the side gate. Code 1357." /></label>
          {scopes.length > 1 ? (
            <fieldset className="contacts">
              <legend>Applies to</legend>
              {scopes.map((s) => (
                <label key={s} className="check"><input type="radio" name="tech-note-scope" checked={draft.scope === s} onChange={() => setDraft({ ...draft, scope: s })} /> {scopeText(s)}</label>
              ))}
              {draft.scope === "service" && (
                <div className="stack" style={{ gap: 2, paddingLeft: 24 }}>
                  {d.package!.services.map((x) => (
                    <label key={x.id} className="check"><input type="checkbox" checked={draft.serviceTypeIds.includes(x.id)}
                      onChange={(e) => setDraft({ ...draft, serviceTypeIds: e.target.checked ? [...draft.serviceTypeIds, x.id] : draft.serviceTypeIds.filter((y) => y !== x.id) })} /> {x.name}</label>
                  ))}
                </div>
              )}
            </fieldset>
          ) : <p className="muted" style={{ margin: 0, fontSize: 13 }}>For this work order. (On a work order from a package, a note can also go on every work order from the package, or its work orders for some services.)</p>}
          <div className="formgrid">
            <label>Starts <span className="muted">(optional, for a temporary note)</span><input type="date" value={draft.startDate} onChange={(e) => setDraft({ ...draft, startDate: e.target.value })} /></label>
            <label>Ends <span className="muted">(optional)</span><input type="date" value={draft.endDate} min={draft.startDate || undefined} onChange={(e) => setDraft({ ...draft, endDate: e.target.value })} /></label>
          </div>
          <div className="row">
            <button type="button" className="btn primary" disabled={act.busy || !draft.body.trim() || (draft.scope === "service" && !draft.serviceTypeIds.length)} onClick={save}>{draft.id ? "Save note" : "Add note"}</button>
            <button type="button" className="btn" onClick={() => setDraft(null)}>Cancel</button>
          </div>
        </div>
      )}
      <ErrorBox error={act.error} />
    </div>
  );
}
