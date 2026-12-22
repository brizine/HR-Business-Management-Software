"use client";
import { useState } from "react";
import { api, fmtDate } from "@/lib/api";
import { useAction, useApi } from "@/lib/hooks";
import { ErrorBox } from "./ui";

type Note = { id: string; body: string; createdAt: string; editedAt: string | null; authorId: string | null; author: string | null };

/**
 * The office's notes about an employee, newest first. Only people admins see the box, and never on their own page:
 * the employee the notes are about is not shown them.
 */
export function EmployeeNotes({ employeeId, firstName }: { employeeId: string; firstName: string }) {
  const url = `/employees/${employeeId}/notes`;
  const notes = useApi<Note[]>(url);
  const act = useAction();
  const [draft, setDraft] = useState("");
  const [editing, setEditing] = useState<{ id: string; body: string } | null>(null);
  const add = () => act.run(async () => { notes.setData(await api<Note[]>(url, { body: { body: draft } })); setDraft(""); });
  const save = () => act.run(async () => { if (!editing) return; notes.setData(await api<Note[]>(`${url}/${editing.id}`, { method: "PUT", body: { body: editing.body } })); setEditing(null); });
  const remove = (id: string) => act.run(async () => { notes.setData(await api<Note[]>(`${url}/${id}`, { method: "DELETE" })); });
  if (!notes.data) return notes.error ? <div className="card"><ErrorBox error={notes.error} /></div> : null;
  return (
    <div className="card stack" data-employee-notes>
      <h2 style={{ margin: 0 }}>Employee Notes</h2>
      <p className="muted" style={{ margin: 0, fontSize: 13 }}>For the office only. {firstName} can&apos;t see these, and neither can anyone without admin access to People.</p>
      <form className="stack" style={{ gap: 6 }} onSubmit={(ev) => { ev.preventDefault(); add(); }}>
        <textarea aria-label={`New note about ${firstName}`} maxLength={4000} rows={2} value={draft} onChange={(ev) => setDraft(ev.target.value)} placeholder={`Add a note about ${firstName}…`} />
        <div><button className="btn primary" disabled={act.busy || !draft.trim()}>Add note</button></div>
      </form>
      {!notes.data.length && <p className="muted" style={{ margin: 0 }}>No notes yet.</p>}
      {notes.data.map((n) => (
        <div key={n.id} className="stack" style={{ gap: 4, paddingTop: 8, borderTop: "1px solid var(--border)" }}>
          {editing?.id === n.id ? (
            <form className="stack" style={{ gap: 6 }} onSubmit={(ev) => { ev.preventDefault(); save(); }}>
              <textarea autoFocus aria-label="The note" maxLength={4000} rows={3} value={editing.body} onChange={(ev) => setEditing({ id: n.id, body: ev.target.value })} />
              <div className="row" style={{ gap: 6 }}>
                <button className="btn primary sm" disabled={act.busy || !editing.body.trim()}>Save</button>
                <button type="button" className="btn sm" onClick={() => setEditing(null)}>Cancel</button>
              </div>
            </form>
          ) : (
            <>
              <p style={{ margin: 0, whiteSpace: "pre-wrap" }}>{n.body}</p>
              <div className="row" style={{ gap: 10, flexWrap: "wrap" }}>
                <span className="muted" style={{ fontSize: 12 }}>{[fmtDate(n.createdAt), n.author ? `by ${n.author}` : null, n.editedAt ? `edited ${fmtDate(n.editedAt)}` : null].filter(Boolean).join(" · ")}</span>
                <button type="button" className="linkbtn" onClick={() => setEditing({ id: n.id, body: n.body })}>Edit</button>
                <button type="button" className="linkbtn" disabled={act.busy} onClick={() => confirm("Delete this note?") && remove(n.id)}>Delete</button>
              </div>
            </>
          )}
        </div>
      ))}
      <ErrorBox error={act.error} />
    </div>
  );
}
