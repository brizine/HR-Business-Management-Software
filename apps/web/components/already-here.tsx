"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { PROPERTY_ROLE_LABELS, type PropertyRole } from "@crewdesk/shared";
import { api } from "@/lib/api";
import { ConfirmDialog } from "./automation-bits";

/**
 * "Already in Crewdesk?": the forms that add a customer, a lead or a property look for whoever, or whatever address,
 * is already there, so the same person isn't entered twice by someone who didn't know. Two parts, both from the same
 * server lookup (GET /customers/matches, GET /properties/matches):
 *  - a notice in the form as it's typed, with each match a link that opens in a new tab;
 *  - a question when Save is pressed while a sure match stands ("Add anyway" / "Go back").
 * Nothing is ever refused: two people do share a phone, and a duplex is two properties at one street number.
 */
export type PersonMatch = { id: string; name: string; number: number; status: string; why: string; detail: string };
export type PlaceMatch = { id: string; address: string; label: string | null; status: string; why: string; who: { id: string; name: string; role: string }[] };
export type PersonLookup = { phone?: string; altPhone?: string; email?: string; billingEmail?: string; first?: string; last?: string; company?: string; street?: string; zip?: string };
export type PlaceLookup = { street?: string; zip?: string };
type Lookup = Record<string, string | undefined>;

/** What's typed, as the lookup's address: null while nothing worth looking up has been typed. */
const queryOf = (q: Lookup | null | undefined) => {
  const said = Object.entries(q ?? {}).map(([k, v]) => [k, (v ?? "").trim()] as const).filter(([, v]) => v.length >= 2);
  return said.length ? new URLSearchParams(said as unknown as string[][]).toString() : null;
};
const find = async <T,>(path: string, q: Lookup | null | undefined): Promise<T[]> => {
  const query = queryOf(q);
  // The lookup failing is never a reason to stop someone saving: it finds nothing.
  return query ? (await api<{ rows: T[] }>(`${path}?${query}`).catch(() => ({ rows: [] as T[] }))).rows : [];
};

/** The matches for what's typed, looked up a moment after the typing stops. */
function useMatches<T>(path: string, q: Lookup | null | undefined): T[] {
  const [rows, setRows] = useState<T[]>([]);
  const query = queryOf(q);
  const latest = useRef(query);
  latest.current = query;
  useEffect(() => {
    if (!query) return setRows([]);
    const t = setTimeout(async () => {
      const found = (await api<{ rows: T[] }>(`${path}?${query}`).catch(() => ({ rows: [] as T[] }))).rows;
      if (latest.current === query) setRows(found);
    }, 350);
    return () => clearTimeout(t);
  }, [path, query]);
  return rows;
}

const statusNote = (s: string) => (s === "lead" ? " · lead" : s === "cancelled" || s === "inactive" ? " · inactive" : "");
const role = (r: string) => PROPERTY_ROLE_LABELS[r as PropertyRole] ?? r;

function People({ rows, onUse, useLabel }: { rows: PersonMatch[]; onUse?: (m: PersonMatch) => void; useLabel?: string }) {
  return (
    <>
      {rows.map((m) => (
        <div key={m.id} className="row" style={{ gap: 8, alignItems: "baseline", flexWrap: "wrap" }} data-match="person">
          <span><a href={`/customers/${m.id}`} target="_blank" rel="noreferrer">{m.name}</a> <span className="muted">#{m.number}{statusNote(m.status)} · {m.why}{m.detail ? `: ${m.detail}` : ""}</span></span>
          {onUse && <button type="button" className="linkbtn" onClick={() => onUse(m)}>{useLabel ?? "Use them instead"}</button>}
        </div>
      ))}
    </>
  );
}
function Places({ rows }: { rows: PlaceMatch[] }) {
  return (
    <>
      {rows.map((p) => (
        <div key={p.id} data-match="place">
          <a href={`/properties/${p.id}`} target="_blank" rel="noreferrer">{p.address}</a>{p.label ? ` (${p.label})` : ""}
          <span className="muted">{statusNote(p.status)} · {p.why} · {p.who.length ? p.who.map((w) => `${w.name} (${role(w.role).toLowerCase()})`).join(", ") : "nobody on it"}</span>
        </div>
      ))}
    </>
  );
}

/**
 * The notice in a form. `people`: what's typed about the person; `places`: the address of a property being added by
 * itself (a new customer's service address goes in `people.street`, which finds who is at it).
 * `onUse`: where the form can carry on with someone already there instead (the estimate's New lead).
 */
export function AlreadyHere({ people, places, onUse, useLabel, style }: {
  people?: PersonLookup | null; places?: PlaceLookup | null; onUse?: (m: PersonMatch) => void; useLabel?: string; style?: React.CSSProperties;
}) {
  const persons = useMatches<PersonMatch>("/customers/matches", people);
  const props = useMatches<PlaceMatch>("/properties/matches", places);
  if (!persons.length && !props.length) return null;
  return (
    <div className="notice warn stack" style={{ gap: 6, margin: 0, ...style }} role="status" data-already-here>
      <strong>Already in Crewdesk?</strong>
      <People rows={persons} onUse={onUse} useLabel={useLabel} />
      <Places rows={props} />
      <span className="muted" style={{ fontSize: 13 }}>Each opens in a new tab. If it&apos;s the same {props.length && !persons.length ? "place" : "person"}, use the one that&apos;s there.</span>
    </div>
  );
}

/** A last name alone is too common to stop a save for; it still shows in the notice. */
const sure = (m: PersonMatch) => m.why !== "Same last name";

/**
 * The question at Save. `ok(...)` looks up what's about to be added and answers true straight away when nothing sure
 * is found; otherwise it shows the matches and answers once the person has chosen. Put `dialog` in the form.
 */
export function useAddAnyway() {
  const [asking, setAsking] = useState<{ people: PersonMatch[]; places: PlaceMatch[]; what: string; done: (yes: boolean) => void } | null>(null);
  const ok = async (q: { people?: PersonLookup | null; places?: PlaceLookup | null }, what: string): Promise<boolean> => {
    const [people, places] = await Promise.all([find<PersonMatch>("/customers/matches", q.people), find<PlaceMatch>("/properties/matches", q.places)]);
    const strong = people.filter(sure);
    if (!strong.length && !places.length) return true;
    return new Promise<boolean>((done) => setAsking({ people: strong, places, what, done }));
  };
  const answer = (yes: boolean) => { asking?.done(yes); setAsking(null); };
  const dialog: ReactNode = asking && (
    <ConfirmDialog title="Already in Crewdesk?" yes="Add anyway" no="Go back" onYes={() => answer(true)} onNo={() => answer(false)}
      message={(
        <div className="stack" style={{ gap: 8 }} data-add-anyway>
          <span>{asking.people.length + asking.places.length === 1 ? "This looks like one that's already here:" : "These look like ones already here:"}</span>
          <People rows={asking.people} />
          <Places rows={asking.places} />
          <span>Add {asking.what} anyway?</span>
        </div>
      )} />
  );
  return { ok, dialog };
}
