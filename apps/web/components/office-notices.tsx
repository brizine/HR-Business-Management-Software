"use client";
import { useState } from "react";
import { NOTIFICATION_CATEGORY_INFO, type NotificationCategory } from "@crewdesk/shared";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useAction, useApi } from "@/lib/hooks";
import { ErrorBox } from "./ui";

type Person = { id: string; name: string; title: string | null; admin: boolean };
type Row = {
  kind: string; label: string; description: string; category: NotificationCategory; normally: string; min: "manager" | "admin";
  mode: "normal" | "chosen"; chosen: { id: string; name: string; canGet: boolean }[]; goesTo: string[];
};
type Audiences = { cardWaitMinutes: number; kinds: Row[]; people: Person[] };

const WAITS = [[0, "Don't wait (two notices)"], [5, "5 minutes"], [10, "10 minutes"], [15, "15 minutes"], [30, "30 minutes"]] as const;

/**
 * Settings → Notifications → Office Notifications (admins in Customers & billing): who gets each notification about
 * customers and the business (everyone it normally goes to, or only the people picked), and how long an accepted
 * estimate's notice waits for the card it asks for, so one notice says both.
 */
export function OfficeNotices() {
  const { can } = useAuth();
  const allowed = can("admin", "customers");
  const { data, setData, error } = useApi<Audiences>(allowed ? "/notifications/audiences" : null);
  const wait = useAction();
  if (!allowed) return null;
  if (!data) return error ? <div className="card" id="office-notices"><ErrorBox error={error} /></div> : null;
  const groups = [...new Set(data.kinds.map((k) => k.category))];
  return (
    <div className="card stack" id="office-notices" data-office-notices>
      <div>
        <h2 style={{ margin: 0 }}>Office Notifications</h2>
        <p className="muted" style={{ margin: "4px 0 0", fontSize: 13 }}>
          What customers and the business do: estimates answered, cards added, portal messages, website requests and the rest. Each goes to
          everyone it normally goes to, or only the people you pick. How each person gets it (the bell and their phone, email, text) is still
          their own choice, above.
        </p>
      </div>
      <label style={{ maxWidth: 520 }}>
        When an estimate is accepted and asks for a card, wait for the card
        <select value={data.cardWaitMinutes} disabled={wait.busy} data-card-wait
          onChange={(e) => wait.run(async () => setData(await api<Audiences>("/notifications/card-wait", { method: "PUT", body: { minutes: Number(e.target.value) } })))}>
          {WAITS.map(([m, l]) => <option key={m} value={m}>{l}</option>)}
        </select>
        <span className="muted" style={{ fontSize: 13 }}>
          A card or bank account they save in that time goes in the same notice (&quot;accepted estimate 1042 and added Visa ·· 4242&quot;). With none,
          the notice goes when the wait is over and says the work waits for one.
        </span>
      </label>
      <ErrorBox error={wait.error} />
      {groups.map((g) => (
        <div key={g} className="stack" style={{ gap: 6 }}>
          <div className="wo-heading" style={{ marginTop: 4 }}>{NOTIFICATION_CATEGORY_INFO[g]?.label ?? g}</div>
          <ul className="office-notices">
            {data.kinds.filter((k) => k.category === g).map((k) => <NoticeRow key={k.kind} row={k} people={data.people} onSaved={setData} />)}
          </ul>
        </div>
      ))}
    </div>
  );
}

function NoticeRow({ row, people, onSaved }: { row: Row; people: Person[]; onSaved: (a: Audiences) => void }) {
  const [editing, setEditing] = useState(false);
  const [mode, setMode] = useState(row.mode);
  const [picked, setPicked] = useState<string[]>(row.chosen.map((c) => c.id));
  const save = useAction();
  const can = people.filter((p) => row.min === "manager" || p.admin);
  // Someone picked who can't get it any more (their access was lowered) stays listed, unticked to drop.
  const gone = row.chosen.filter((c) => !c.canGet);
  const submit = () => save.run(async () => {
    onSaved(await api<Audiences>("/notifications/audiences", { method: "PUT", body: { kind: row.kind, mode, employeeIds: mode === "chosen" ? picked.filter((id) => can.some((p) => p.id === id)) : [] } }));
    setEditing(false);
  });
  const cancel = () => { setEditing(false); setMode(row.mode); setPicked(row.chosen.map((c) => c.id)); };
  return (
    <li className="office-notice" data-notice={row.kind}>
      <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-start", flexWrap: "nowrap", gap: 12 }}>
        <div style={{ minWidth: 0 }}>
          <strong>{row.label}</strong> {row.mode === "chosen" && <span className="badge lb">Picked people</span>}
          <div className="muted" style={{ fontSize: 13 }}>{row.description}</div>
          <div style={{ fontSize: 13 }} data-goes-to>
            <span className="muted">Goes to: </span>{row.goesTo.length ? row.goesTo.join(", ") : <span className="warn-text">nobody (no one picked can get it now)</span>}
            {row.mode === "normal" && <span className="muted"> ({row.normally})</span>}
          </div>
        </div>
        {!editing && <button type="button" className="btn" onClick={() => setEditing(true)}>Change</button>}
      </div>
      {editing && (
        <div className="stack" style={{ gap: 8, marginTop: 8 }}>
          <fieldset className="contacts">
            <legend>Who gets it</legend>
            <label className="check"><input type="radio" name={`who-${row.kind}`} checked={mode === "normal"} onChange={() => setMode("normal")} /> Everyone it normally goes to <span className="muted">({row.normally})</span></label>
            <label className="check"><input type="radio" name={`who-${row.kind}`} checked={mode === "chosen"} onChange={() => setMode("chosen")} /> Only these people:</label>
            <div className="round-chips" aria-label={`Who gets ${row.label}`}>
              {can.map((p) => (
                <label key={p.id} className={`check chip${picked.includes(p.id) ? " on" : ""}`}>
                  <input type="checkbox" checked={picked.includes(p.id)}
                    onChange={(e) => { setMode("chosen"); setPicked(e.target.checked ? [...picked, p.id] : picked.filter((x) => x !== p.id)); }} /> {p.name}
                </label>
              ))}
              {gone.map((p) => (
                <label key={p.id} className={`check chip${picked.includes(p.id) ? " on" : ""}`} title="Their access to Customers & billing was lowered, so they don't get it now">
                  <input type="checkbox" checked={picked.includes(p.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, p.id] : picked.filter((x) => x !== p.id))} /> {p.name} <span className="muted">(can&apos;t get it now)</span>
                </label>
              ))}
            </div>
            <span className="muted" style={{ fontSize: 13 }}>
              Listed: people who can open Customers &amp; billing{row.min === "admin" ? " as an admin" : " as a manager or above"}. Give someone that access on the Permissions page to list them here.
            </span>
          </fieldset>
          <ErrorBox error={save.error} />
          <div className="row">
            <button type="button" className="btn primary" disabled={save.busy || (mode === "chosen" && !picked.some((id) => can.some((p) => p.id === id)))} onClick={submit}>{save.busy ? "Saving…" : "Save"}</button>
            <button type="button" className="btn" onClick={cancel}>Cancel</button>
          </div>
        </div>
      )}
    </li>
  );
}
