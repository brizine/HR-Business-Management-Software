"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ConfirmDialog } from "./automation-bits";
import { TagChips, TagPicker } from "./customers";
import { Icon } from "./icons";

/**
 * Details that are changed where they sit and save by themselves (Customer Info, Property Info): there is no Edit
 * and no Save. Click a value and it becomes a box to type in; leave it (click away, Tab, or Enter) and that one
 * change is saved, with "Saved" and an Undo beside it for a few seconds. Esc puts back what was there. A box that
 * wasn't changed saves nothing. Boxes that belong together (a name, an address) are one value here, so they save
 * together when you leave them, never half-typed. A change with consequences asks first.
 */

/** One save at a time across the page, in the order they were made, so two quick changes can't cross on the way. */
let chain: Promise<unknown> = Promise.resolve();
function inTurn<T>(run: () => Promise<T>): Promise<T> {
  const next = chain.then(run, run);
  chain = next.catch(() => undefined);
  return next;
}

/** Puts back what a change replaced. */
export type Undo = () => Promise<unknown>;
type Draft = Record<string, unknown>;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
/** The boxes of a draft that differ from what is saved. */
function changedOf<D extends Draft>(draft: D, saved: D): Partial<D> {
  return Object.fromEntries(Object.entries(draft).filter(([k, v]) => !same(v, saved[k]))) as Partial<D>;
}

export interface InlineControl<D> {
  /** Save now, with these values if given: for a menu choice or a tick box, which don't wait for you to leave. */
  commit: (next?: D) => void;
  /** Put back what was there and close. */
  cancel: () => void;
  saving: boolean;
}

interface InlineProps<D extends Draft> {
  /** What is saved now, as the boxes show it (strings for text boxes). */
  value: D;
  /** How it reads when it isn't being changed (nothing: a dash). */
  view: ReactNode;
  /** False: it only shows (an inactive customer). */
  canEdit?: boolean;
  /** Saves the boxes that changed (`changed`); `draft` is all of them. May give back how to undo it. */
  save: (changed: Partial<D>, draft: D) => Promise<Undo | void>;
  /** After a save or an undo: the page loads the record again. */
  onSaved?: () => unknown;
  /** Words to ask before saving, when this change has consequences (null: just save). */
  ask?: (changed: Partial<D>, draft: D) => string | null;
  /** A line under the boxes while they're open. */
  hint?: ReactNode;
  /** What it is, for the pencil's label and the question's title: "Cell Phone". */
  label: string;
  /** Starts open (a new contact's row), and tells its owner when it closes without saving. */
  startOpen?: boolean;
  onClose?: (saved: boolean) => void;
  /** Told when it opens or closes, so its cell can take the whole row while it's open. */
  onOpen?: (open: boolean) => void;
  children: (draft: D, set: (patch: Partial<D>) => void, ctl: InlineControl<D>) => ReactNode;
}

/** Clicks on these inside a value do their own job (a phone link, the texts switch) and don't open it for changing. */
const OWN_CLICK = "a, button, input, select, textarea, label, [role='switch']";

/** Why a save was refused, in the server's words without the name of the field it sent ("change.email: …"). */
const why = (e: unknown) => String((e as Error)?.message ?? e).split("; ").map((m) => m.replace(/^(?:change|values|tag)(?:\.[\w-]+)*: /, "")).join("; ");

/** The value and, when clicked, its boxes: see the note at the top of the file. */
export function Inline<D extends Draft>({ value, view, canEdit = true, save, onSaved, ask, hint, label, startOpen, onClose, onOpen, children }: InlineProps<D>) {
  const [editing, setEditing] = useState(!!startOpen);
  const [draft, setDraft] = useState<D>(value);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<{ text: string; undo?: Undo } | null>(null);
  const [asking, setAsking] = useState<{ text: string; draft: D } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  // The handlers below run from timers and listeners: they read what is current here, not what was when they were made.
  const now = useRef<{ draft: D; value: D; busy: boolean; asking: boolean; failed: D | null }>({ draft, value, busy: false, asking: false, failed: null });
  now.current.draft = draft; now.current.value = value; now.current.asking = !!asking;

  const focusFirst = () => setTimeout(() => box.current?.querySelector<HTMLElement>("input:not([type='checkbox']), select, textarea, input, button")?.focus(), 0);
  const open = () => { setDraft(value); setError(null); setNote(null); now.current.failed = null; setEditing(true); onOpen?.(true); };
  const close = (saved: boolean) => { setEditing(false); setError(null); now.current.failed = null; onOpen?.(false); onClose?.(saved); };
  useEffect(() => { if (editing) focusFirst(); }, [editing]);
  useEffect(() => {
    if (!note) return;
    const t = setTimeout(() => setNote(null), 8000);
    return () => clearTimeout(t);
  }, [note]);

  const run = async (d: D) => {
    const changed = changedOf(d, now.current.value);
    now.current.busy = true; setSaving(true); setError(null);
    try {
      const undo = await inTurn(() => save(changed, d));
      await onSaved?.();
      close(true);
      setNote({ text: "Saved", undo: undo || undefined });
    } catch (e) {
      // Kept open with what was typed, so it can be put right (or Esc, or Put back, to leave it as it was). Focus
      // stays wherever it has gone: someone who clicked on to another box isn't pulled back here.
      setError(why(e));
      now.current.failed = d;
    } finally { now.current.busy = false; setSaving(false); }
  };
  /** `left`: focus left the boxes (not Enter). What was just refused isn't sent again until it's changed. */
  const commit = (next?: D, left = false) => {
    if (now.current.busy || now.current.asking) return;
    const d = next ?? now.current.draft;
    if (same(d, now.current.value)) return close(false);
    if (left && now.current.failed && same(d, now.current.failed)) return;
    const question = ask?.(changedOf(d, now.current.value), d);
    if (question) return setAsking({ text: question, draft: d });
    void run(d);
  };
  const cancel = () => { if (!now.current.busy) close(false); };
  const undoIt = async (undo: Undo) => {
    setNote(null); setSaving(true);
    try { await inTurn(undo); await onSaved?.(); setNote({ text: "Put back" }); }
    catch (e) { setError(`Not put back: ${why(e)}`); }
    finally { setSaving(false); }
  };

  if (!editing) {
    return (
      <>
        <div className={`prop-value${canEdit ? " inline-view" : ""}`} data-inline-view title={canEdit ? "Click to change" : undefined}
          onClick={(e) => { if (!canEdit || (e.target as Element).closest(OWN_CLICK) || (e.target as Element).closest(".layout-editing")) return; open(); }}>
          {view || <span className="muted">—</span>}
          {/* A value that is itself a link (a phone number, an email) is changed from here; so is any value, by keyboard. */}
          {canEdit && <button type="button" className="inline-pencil no-print" aria-label={`Change ${label}`} title="Change" onClick={(e) => { if (!(e.target as Element).closest(".layout-editing")) open(); }}><Icon name="pencil" size={13} /></button>}
        </div>
        {note && (
          <div className="tick-saved inline-note" data-inline-note role="status">✓ {note.text}
            {note.undo && <> · <button type="button" className="linkbtn" disabled={saving} onClick={() => void undoIt(note.undo!)}>Undo</button></>}
          </div>
        )}
        {error && <div className="error inline-note" data-inline-note role="alert">{error}</div>}
      </>
    );
  }
  return (
    <>
      <div className="inline-edit" ref={box} data-inline-edit aria-busy={saving}
        onBlur={() => setTimeout(() => { if (box.current && !box.current.contains(document.activeElement)) commit(undefined, true); }, 0)}
        onKeyDown={(e) => {
          const el = e.target as HTMLElement;
          if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); cancel(); }
          else if (e.key === "Enter" && ((el.tagName === "INPUT" && (el as HTMLInputElement).type !== "checkbox") || (el.tagName === "TEXTAREA" && (e.ctrlKey || e.metaKey)))) { e.preventDefault(); commit(); }
        }}>
        {children(draft, (patch) => setDraft((d) => ({ ...d, ...patch })), { commit: (next) => commit(next), cancel, saving })}
        {hint && <div className="muted prop-hint">{hint}</div>}
        {saving && <div className="muted inline-note" role="status">Saving…</div>}
      </div>
      {error && (
        <div className="error inline-note" data-inline-note role="alert">Not saved: {error} <button type="button" className="linkbtn" onClick={cancel}>Put back what was there</button></div>
      )}
      {asking && (
        <ConfirmDialog title={`Change ${label}`} message={asking.text}
          onYes={() => { const d = asking.draft; setAsking(null); now.current.asking = false; void run(d); }}
          onNo={() => { setAsking(null); focusFirst(); }} />
      )}
    </>
  );
}

/** One detail in a box's grid (its title above its value), changed where it sits. */
export function InlineItem<D extends Draft>({ name, wide, wideOpen, className = "", lkey, itemProps, ...inline }: InlineProps<D> & {
  /** Names the cell for the page (data-inline): "phone". */
  name?: string;
  /** Always across the whole box; or only while it's open (a name's three boxes need the room). */
  wide?: boolean; wideOpen?: boolean;
  className?: string;
  /** Keeps its place in layouts saved under an older label. */
  lkey?: string;
  itemProps?: Record<string, string | undefined>;
}) {
  const [open, setOpen] = useState(!!inline.startOpen);
  return (
    <div className={`prop-item${wide || (wideOpen && open) ? " wide" : ""}${className ? ` ${className}` : ""}`} aria-label={inline.label} data-lkey={lkey} data-inline={name ?? inline.label} {...itemProps}>
      <div className="prop-label">{inline.label}</div>
      <Inline {...inline} onOpen={(o) => { setOpen(o); inline.onOpen?.(o); }} />
    </div>
  );
}

type Tag = Parameters<typeof TagChips>[0]["tags"][number];
/**
 * Tags, changed where they sit: click them and every tag shows as a button; each click puts one on or takes one off
 * and is saved at once (on the list as it stands, so a tag someone else just added isn't lost).
 */
export function InlineTags({ ids, tags, canEdit = true, toggle, onSaved, label = "Tags" }: {
  ids: string[]; tags: Tag[]; canEdit?: boolean;
  toggle: (id: string, on: boolean) => Promise<unknown>; onSaved?: () => unknown; label?: string;
}) {
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const key = ids.join();
  useEffect(() => { setShown(null); }, [key]);
  useEffect(() => { if (open) setTimeout(() => box.current?.querySelector<HTMLElement>("button")?.focus(), 0); }, [open]);
  useEffect(() => {
    if (!note?.ok) return;
    const t = setTimeout(() => setNote(null), 6000);
    return () => clearTimeout(t);
  }, [note]);
  const value = shown ?? ids;
  const change = async (next: string[]) => {
    const id = next.find((x) => !value.includes(x)) ?? value.find((x) => !next.includes(x));
    if (!id || busy) return;
    setBusy(true); setNote(null); setShown(next);
    try { await inTurn(() => toggle(id, next.includes(id))); await onSaved?.(); setNote({ ok: true, text: "Saved" }); }
    catch (e) { setShown(null); setNote({ ok: false, text: why(e) }); }
    finally { setBusy(false); }
  };
  return (
    <div className={`prop-item${open ? " wide" : ""}`} aria-label={label} data-inline="tags">
      {open ? (
        <div className="inline-edit" ref={box} data-inline-edit aria-busy={busy}
          onBlur={() => setTimeout(() => { if (box.current && !box.current.contains(document.activeElement)) setOpen(false); }, 0)}
          onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); setOpen(false); } }}>
          <TagPicker value={value} onChange={(next) => void change(next)} tags={tags} label={label} />
          <div><button type="button" className="linkbtn" onClick={() => setOpen(false)}>Done</button></div>
        </div>
      ) : (
        <>
          <div className="prop-label">{label}</div>
          <div className={`prop-value${canEdit ? " inline-view" : ""}`} data-inline-view title={canEdit ? "Click to change" : undefined}
            onClick={(e) => { if (canEdit && !(e.target as Element).closest(".layout-editing")) setOpen(true); }}>
            <TagChips ids={value} tags={tags} />{!value.length && <span className="muted">—</span>}
            {canEdit && <button type="button" className="inline-pencil no-print" aria-label={`Change ${label}`} title="Change"><Icon name="pencil" size={13} /></button>}
          </div>
        </>
      )}
      {note && (note.ok
        ? <div className="tick-saved inline-note" data-inline-note role="status">✓ {note.text}</div>
        : <div className="error inline-note" data-inline-note role="alert">Not saved: {note.text}</div>)}
    </div>
  );
}
