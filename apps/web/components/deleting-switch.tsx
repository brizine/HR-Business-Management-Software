"use client";
import Link from "next/link";
import { DELETING_AUTO_OFF, DELETING_AUTO_OFF_LABELS, type DeletingAutoOff } from "@crewdesk/shared";
import { ErrorBox } from "@/components/ui";
import { useCanDelete } from "@/components/delete-with-history";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useAction, useApi } from "@/lib/hooks";

type State = { on: boolean; offAt: string | null; autoOff: DeletingAutoOff; by: string | null; since: string | null };
const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
/** "3:05 PM", or with the day when that isn't today. */
const when = (iso: string) => (new Date(iso).toDateString() === new Date().toDateString() ? clock(iso) : new Date(iso).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" }));

/**
 * The owner's switch for deleting, at the top of the Recycle Bin page. Off, as it usually is, the owner's Delete
 * buttons are hidden throughout Crewdesk and nothing can be deleted for good; on, they show until it is turned off or
 * turns itself off.
 */
export function DeletingSwitch() {
  const { reload } = useAuth();
  // From who's signed in, so it flips here at the same moment the buttons everywhere else do.
  const on = useCanDelete();
  const state = useApi<State>("/recycle-bin/deleting");
  const act = useAction();
  const s = state.data;
  const set = (next: boolean, autoOff?: DeletingAutoOff) => act.run(async () => {
    state.setData(await api<State>("/recycle-bin/deleting", { method: "PUT", body: { on: next, ...(autoOff ? { autoOff } : {}) } }));
    await reload();
  });
  return (
    <div className={`card stack deleting-switch${on ? " on" : ""}`} data-deleting={on ? "on" : "off"}>
      <div className="row" style={{ gap: 16, alignItems: "center", flexWrap: "wrap" }}>
        <label className="switch" style={{ gap: 10 }}>
          <input type="checkbox" role="switch" aria-label="Deleting" checked={on} disabled={act.busy || !s} onChange={(e) => set(e.target.checked)} />
          <strong style={{ fontSize: 15 }}>Deleting is {on ? "on" : "off"}</strong>
        </label>
        <label className="row" style={{ gap: 8, alignItems: "center", margin: 0 }}>
          <span className="muted">Turns itself off</span>
          <select aria-label="Turns itself off" value={s?.autoOff ?? "hour"} disabled={act.busy || !s} onChange={(e) => set(on, e.target.value as DeletingAutoOff)} style={{ width: "auto" }}>
            {DELETING_AUTO_OFF.map((a) => <option key={a} value={a}>{DELETING_AUTO_OFF_LABELS[a]}</option>)}
          </select>
        </label>
      </div>
      {on ? (
        <p style={{ margin: 0 }} data-deleting-note>
          Your <strong>Delete</strong> buttons are showing throughout Crewdesk{s?.offAt ? <>, until <strong>{when(s.offAt)}</strong></> : <>, <strong>until you turn this off</strong></>}
          {s?.by && s.since ? ` (turned on by ${s.by} at ${clock(s.since)})` : ""}. Turn it off when you are done.
        </p>
      ) : (
        <p style={{ margin: 0 }} data-deleting-note>
          Your <strong>Delete</strong> buttons are hidden throughout Crewdesk, and nothing here can be deleted for good, so nothing is deleted by a slip.
          Turn this on when something needs deleting, then go to it. The everyday removes your staff make (a to-do, a draft, a note, a photo) aren&apos;t affected, and still come here.
        </p>
      )}
      <ErrorBox error={act.error ?? state.error} />
    </div>
  );
}

/** In the top bar, for the owner, only while deleting is on: a reminder that it is, and the way back to turn it off. */
export function DeletingBadge() {
  const on = useCanDelete();
  const offAt = useAuth().me?.company.deletingOffAt ?? null;
  if (!on) return null;
  return (
    <Link href="/settings/recycle-bin" className="deleting-badge" data-deleting-badge
      title={`Deleting is on${offAt ? ` until ${when(offAt)}` : " until you turn it off"}: your Delete buttons are showing. Click to turn it off.`}>
      Deleting on
    </Link>
  );
}
