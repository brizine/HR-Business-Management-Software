"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useAction, useApi } from "@/lib/hooks";
import { ErrorBox, PageHead } from "@/components/ui";
import { SettingsTabs } from "@/components/settings-tabs";
import { fmtClock } from "@/components/waitlist";

type Settings = { enabled: boolean; sendAt: string; sweepAt: string; quiet: { start: string; end: string }; quietEmail: boolean; tz: string };

/** Settings → Pre visit notifications: when customers who asked hear about tomorrow's work, and when nothing may go out. */
export default function PrevisitSettingsPage() {
  const { can } = useAuth();
  const isAdmin = can("admin", "customers");
  const cur = useApi<Settings>("/previsit/settings");
  const [s, setS] = useState<Settings | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const act = useAction();
  useEffect(() => { if (cur.data && !s) setS(cur.data); }, [cur.data, s]);
  const save = () => s && act.run(async () => {
    const { tz: _tz, ...body } = s;
    setS(await api<Settings>("/previsit/settings", { method: "PUT", body }));
    setSaved("Saved.");
  });
  return (
    <>
      <PageHead title="Pre visit notifications" sub="Customers who asked (Text ahead, Email ahead or Call ahead on the customer, or the property's own setting) hear about tomorrow's work the evening before, not the moment it's put on the board." />
      <SettingsTabs />
      <ErrorBox error={cur.error ?? act.error} />
      {s && (
        <div className="card stack" style={{ maxWidth: 720, gap: 14 }}>
          <div className="stack" style={{ gap: 4 }}>
            <h3 style={{ margin: 0 }}>How a day goes</h3>
            <p className="muted" style={{ margin: 0 }}>
              At the <strong>daily send</strong>, tomorrow's board as it stands then is sent: every customer on it who asked and hasn't heard about that day gets the scheduled notice, the way they asked (a text, an email, or onto the Call ahead list).
              You keep adjusting; anything put on tomorrow after that shows as <em>not told</em> on the dispatch board, where <strong>Send now</strong> tells them and the automatic sends never repeat it.
              The <strong>sweep</strong> is the safety net for what's still not told. While you're still working on tomorrow, <strong>Hold</strong> on the board skips both until quiet hours begin.
              A customer already told about a day hears once that it moved (or went back to the waiting list), right away outside quiet hours; one not yet told hears nothing until the evening before the new day. Work put on today's board is told right away.
            </p>
          </div>
          <label className="check"><input type="checkbox" checked={s.enabled} disabled={!isAdmin} onChange={(e) => setS({ ...s, enabled: e.target.checked })} /> Automatic sends on (off: Send now on the dispatch board is the only way customers hear)</label>
          <div className="row" style={{ gap: 18, flexWrap: "wrap" }}>
            <label>Daily send<br /><input type="time" value={s.sendAt} disabled={!isAdmin} onChange={(e) => setS({ ...s, sendAt: e.target.value })} /><br /><span className="muted" style={{ fontSize: 12 }}>Tomorrow's board as it stands at {fmtClock(s.sendAt)}.</span></label>
            <label>Sweep<br /><input type="time" value={s.sweepAt} disabled={!isAdmin} onChange={(e) => setS({ ...s, sweepAt: e.target.value })} /><br /><span className="muted" style={{ fontSize: 12 }}>Anything added since, at {fmtClock(s.sweepAt)}. After the daily send, before quiet hours.</span></label>
          </div>
          <div className="stack" style={{ gap: 4 }}>
            <h3 style={{ margin: 0 }}>Quiet hours</h3>
            <p className="muted" style={{ margin: 0 }}>Nothing goes to customers between these times (company time, {s.tz}); what's queued waits for the morning. An admin can still Send now during quiet hours, and that's recorded against their name.</p>
            <div className="row" style={{ gap: 18, flexWrap: "wrap" }}>
              <label>From<br /><input type="time" value={s.quiet.start} disabled={!isAdmin} onChange={(e) => setS({ ...s, quiet: { ...s.quiet, start: e.target.value } })} /></label>
              <label>Until<br /><input type="time" value={s.quiet.end} disabled={!isAdmin} onChange={(e) => setS({ ...s, quiet: { ...s.quiet, end: e.target.value } })} /></label>
            </div>
            <label className="check"><input type="checkbox" checked={s.quietEmail} disabled={!isAdmin} onChange={(e) => setS({ ...s, quietEmail: e.target.checked })} /> Hold emails during quiet hours too (unticked: only texts wait)</label>
          </div>
          <p className="muted" style={{ margin: 0, fontSize: 12 }}>The words are yours: the “Reschedule”, “Moved for the weather” and other Pre Visit Notification messages in <Link href="/templates">Resources → Templates</Link>. Who gets what is each customer's Pre visit notification setting (and a property's own, when set).</p>
          {isAdmin ? <div className="row"><button type="button" className="btn primary" disabled={act.busy} onClick={save}>Save</button>{saved && <span className="muted">{saved}</span>}</div> : <p className="muted" style={{ margin: 0 }}>An admin changes these.</p>}
        </div>
      )}
    </>
  );
}
