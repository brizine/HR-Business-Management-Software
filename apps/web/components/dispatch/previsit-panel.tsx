"use client";
import Link from "next/link";
import { useState } from "react";
import { api } from "@/lib/api";
import { useAction, useApi } from "@/lib/hooks";
import { Popover } from "@/components/customer-list";
import { ErrorBox } from "@/components/ui";
import { dayLabel, fmtClock, toldParts, type Told } from "@/components/waitlist";

/** What GET /previsit/day returns: who's told about the day, who isn't, who to call, and the day's automatic sends. */
export type PrevisitDay = {
  date: string; today: string; isTomorrow: boolean; quietNow: boolean;
  settings: { enabled: boolean; sendAt: string; sweepAt: string; quiet: { start: string; end: string } };
  onDay: number; pending: number; noNotice: number; wantTold: number; told: number; untold: number;
  /** How many Send now would tell: no "scheduled" notice for the day yet (a move told some of them the date; the evening-before notice still comes). */
  toSend: number;
  texted: number; emailed: number; notTexted: number; notEmailed: number; waiting: number;
  toCall: { visitId: string; name: string; address: string | null; told: boolean }[];
  autoAt: string | null; sweepAt: string | null; held: boolean; heldUntil: string | null;
  lastSent: { at: string; by: string | null; override: boolean; source: string } | null;
};

const when = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });

/**
 * The dispatch board's "Pre visit notices" for the day shown: how many customers who asked have been told about
 * it, Send now for the rest (admins may inside quiet hours), a hold while the office is still working on the day,
 * and the Call ahead list.
 */
export function PrevisitPanel({ date, isAdmin, onChanged }: { date: string; isAdmin: boolean; onChanged: (said: string) => void }) {
  const [open, setOpen] = useState(false);
  const day = useApi<PrevisitDay>(open ? `/previsit/day?date=${date}` : null);
  const act = useAction();
  const d = day.data;
  const label = d ? (d.untold ? `Pre visit notices: ${d.untold} not told` : d.wantTold ? "Pre visit notices: all told" : "Pre visit notices") : "Pre visit notices";
  const send = (override = false) => act.run(async () => {
    const r = await api<{ queued: number; sent: number; quiet: boolean } & Told>("/previsit/send", { method: "POST", body: { date, override } });
    day.reload();
    onChanged([`Told ${r.sent} customer${r.sent === 1 ? "" : "s"} about ${dayLabel(date, { weekday: "long", month: "short", day: "numeric" })}${r.quiet ? " (during quiet hours, on your say-so)" : ""}.`, ...toldParts(r)].join(" "));
  });
  const hold = (held: boolean) => act.run(async () => {
    await api("/previsit/hold", { method: "POST", body: { date, held } });
    day.reload();
    onChanged(held ? "Holding the day's notices: the automatic sends skip it until quiet hours, or until you release it." : "Released: the next automatic send covers it.");
  });
  const past = d && date < d.today;
  return (
    <Popover open={open} setOpen={setOpen} label={label} align="right" className="cl-pop-wide">
      <div className="stack" style={{ minWidth: 340, maxWidth: 440, gap: 8 }}>
        <ErrorBox error={day.error ?? act.error} />
        {!d ? <p className="muted" style={{ margin: 0 }}>Loading…</p> : (<>
          <p style={{ margin: 0 }}>
            <strong>{dayLabel(date, { weekday: "long", month: "long", day: "numeric" })}</strong>: {d.onDay} work order{d.onDay === 1 ? "" : "s"}; {d.wantTold} customer{d.wantTold === 1 ? "" : "s"} asked to be told
            {d.wantTold ? <> — <strong>{d.told} told</strong>{d.untold ? <>, <strong style={{ color: "var(--warn)" }}>{d.untold} not yet</strong></> : ""}</> : ""}.
            {d.pending ? ` ${d.pending} pending dispatch (not told until confirmed).` : ""}{d.noNotice ? ` ${d.noNotice} asked for no notice.` : ""}
          </p>
          {(d.texted || d.emailed || d.notTexted || d.notEmailed) ? (
            <p className="muted" style={{ margin: 0, fontSize: 13 }}>
              {[d.texted && `${d.texted} texted`, d.emailed && `${d.emailed} emailed`, d.notTexted && `${d.notTexted} wanted a text that couldn't be sent`, d.notEmailed && `${d.notEmailed} wanted an email that couldn't be sent`].filter(Boolean).join(" · ")}.
              {d.lastSent ? ` Last sent ${when(d.lastSent.at)}${d.lastSent.by ? ` by ${d.lastSent.by}` : d.lastSent.source === "auto" ? " (the daily send)" : d.lastSent.source === "sweep" ? " (the sweep)" : ""}${d.lastSent.override ? ", during quiet hours" : ""}.` : ""}
            </p>
          ) : null}
          {d.toCall.length > 0 && (
            <div>
              <div style={{ fontWeight: 600, fontSize: 13 }}>Call ahead ({d.toCall.length})</div>
              <ul style={{ margin: "2px 0 0", paddingLeft: 18, fontSize: 13 }}>
                {d.toCall.map((c) => <li key={c.visitId}><Link href={`/visits/${c.visitId}`}>{c.name}</Link>{c.address ? <span className="muted"> · {c.address}</span> : null}{c.told ? "" : <span className="muted"> · not on the list yet</span>}</li>)}
              </ul>
            </div>
          )}
          <p className="muted" style={{ margin: 0, fontSize: 12 }}>
            {d.settings.enabled ? (<>
              Automatic sends for a day run the evening before, at {fmtClock(d.settings.sendAt)} (the board as it stands then) and {fmtClock(d.settings.sweepAt)} (anything added since).
              {d.isTomorrow ? <> Today: {d.autoAt ? `daily send ran at ${when(d.autoAt)}` : `daily send at ${fmtClock(d.settings.sendAt)}`}; {d.sweepAt ? `sweep ran at ${when(d.sweepAt)}` : `sweep at ${fmtClock(d.settings.sweepAt)}`}.</> : ""}
            </>) : "Automatic sends are off; Send now is the only way customers hear."}
            {" "}Quiet hours {fmtClock(d.settings.quiet.start)} – {fmtClock(d.settings.quiet.end)}{d.quietNow ? " (now)" : ""}. <Link href="/settings/previsit">Settings</Link>.
          </p>
          {d.held && <p style={{ margin: 0, fontSize: 13 }}><strong>Held</strong>: the automatic sends skip this day{d.heldUntil ? ` until ${when(d.heldUntil)}` : ""}, or until released.</p>}
          {!past && (
            <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
              {d.quietNow ? (
                isAdmin
                  ? <button type="button" className="btn primary" disabled={act.busy || !d.toSend} title="It's quiet hours. Sending now is recorded as your override." onClick={() => confirm(`It's quiet hours (${fmtClock(d.settings.quiet.start)} – ${fmtClock(d.settings.quiet.end)}). Send ${d.toSend} customer${d.toSend === 1 ? "" : "s"} their notice now anyway? This is recorded as your override.`) && send(true)}>Send now anyway ({d.toSend})</button>
                  : <span className="muted" style={{ fontSize: 13 }}>Quiet hours until {fmtClock(d.settings.quiet.end)}: an admin can send now anyway.</span>
              ) : (
                <button type="button" className="btn primary" disabled={act.busy || !d.toSend} title="Sends the day's notice to everyone on it who asked and hasn't had it yet, the way each asked. The automatic sends won't repeat it." onClick={() => confirm(`Send ${d.toSend} customer${d.toSend === 1 ? "" : "s"} the notice for ${dayLabel(date, { weekday: "long", month: "short", day: "numeric" })} now?`) && send(false)}>Send now ({d.toSend})</button>
              )}
              {d.isTomorrow && (d.held
                ? <button type="button" className="btn" disabled={act.busy} onClick={() => hold(false)}>Release the hold</button>
                : <button type="button" className="btn" disabled={act.busy} title="Still working on tomorrow: the daily send and the sweep skip it until quiet hours begin (then the hold ends by itself), or until you release it." onClick={() => hold(true)}>Hold: still working on it</button>)}
            </div>
          )}
        </>)}
      </div>
    </Popover>
  );
}
