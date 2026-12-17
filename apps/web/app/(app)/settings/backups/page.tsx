"use client";
import { useEffect, useState } from "react";
import type { BackupRunView, BackupStatus } from "@crewdesk/shared";
import { PageHead, ErrorBox } from "@/components/ui";
import { SettingsTabs } from "@/components/settings-tabs";
import { api } from "@/lib/api";
import { useAction, useApi } from "@/lib/hooks";
import { useAuth } from "@/lib/auth";

const WHAT: Record<BackupRunView["kind"], string> = { backup: "Database backup", files: "Uploaded files", code: "The code", restore_test: "Test restore", bigcapital: "Bigcapital" };
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString([], { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }) : "—");
const size = (n: number | null) => (n == null ? "" : n >= 1e9 ? `${(n / 1e9).toFixed(2)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);
const years = (days: number) => (days >= 700 ? `${Math.round(days / 365)} years` : days >= 300 ? "a year" : `${days} days`);

function Result({ r }: { r: BackupRunView | null }) {
  if (!r) return <span className="muted">Not yet</span>;
  if (r.ok === null) return <span className="badge">Running…</span>;
  return r.ok ? <span className="badge ok">OK</span> : <span className="badge bad">Needs a look</span>;
}

function Notes({ r }: { r: BackupRunView | null }) {
  if (!r) return null;
  return (
    <ul className="bk-notes">
      {r.notes.map((n, i) => <li key={i} className={n.startsWith("⚠") ? "warn-text" : undefined}>{n.replace(/^⚠ /, "")}</li>)}
      {r.error && !r.notes.some((n) => n.includes(r.error!)) && <li className="warn-text">{r.error}</li>}
    </ul>
  );
}

/**
 * Settings → Backups: whether last night's backup was made and checked, where its copies are (Cloudflare R2 and the
 * second cloud), the last test restore, the copies of uploaded files and the code, and the history. The owner can
 * back up now, with a test restore if they like. Admins in Customers & billing can look.
 */
export default function BackupsPage() {
  const { me, can } = useAuth();
  const allowed = can("admin", "customers");
  const owner = me?.user.role === "owner";
  const status = useApi<BackupStatus>(allowed ? "/backups" : null);
  const act = useAction();
  const [withTest, setWithTest] = useState(false);
  const [started, setStarted] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const s = status.data;

  // While one runs, look again every few seconds.
  useEffect(() => {
    if (!s?.running) return;
    const t = setInterval(() => status.reload(), 4000);
    return () => clearInterval(t);
  }, [s?.running]); // eslint-disable-line react-hooks/exhaustive-deps

  const backUpNow = () => act.run(async () => {
    await api("/backups/run", { method: "POST", body: { restoreTest: withTest } });
    setStarted(withTest ? "Backing up, then test restoring it. This takes a few minutes; the page updates by itself." : "Backing up. This takes a minute or two; the page updates by itself.");
    await status.reload();
  });

  if (!allowed) {
    return (
      <>
        <PageHead title="Backups" />
        <SettingsTabs />
        <p className="muted">Only the owner and admins in Customers &amp; billing can see backups.</p>
      </>
    );
  }

  const tone = s?.state === "ok" ? "ok" : s?.state === "not set up" ? "" : s?.state === "late" ? "bad" : "warn";
  const last = s?.lastBackup ?? null;
  return (
    <>
      <PageHead title="Backups" sub="Crewdesk backs itself up every night and checks each backup. This page shows how the last ones went." />
      <SettingsTabs items={[{ label: "Last backup", target: "last" }, { label: "Copies", target: "copies" }, { label: "Test restores", target: "restore" }, { label: "Files and code", target: "files" }, { label: "Bigcapital", target: "bigcapital" }, { label: "History", target: "history" }]} />
      <ErrorBox error={status.error ?? act.error} />
      {!s ? <p className="muted">Loading…</p> : (
        <div className="stack">
          <section className="card stack" id="last" data-backup-state={s.state}>
            <div className="row" style={{ gap: 10, alignItems: "center", flexWrap: "wrap" }}>
              <span className={`badge ${tone}`}>{s.state === "ok" ? "Backed up" : s.state === "late" ? "Late" : s.state === "problem" ? "Needs a look" : "Not set up"}</span>
              <strong data-backup-headline>{s.headline}</strong>
            </div>
            {s.running && <p className="notice" role="status">{started ?? "A backup is running now."} ({WHAT[s.running]}…)</p>}
            {last && (
              <div className="stack" style={{ gap: 4 }}>
                <div><span className="muted">Last backup:</span> {when(last.startedAt)} · {size(last.bytes)} · <Result r={last} /> {last.trigger === "manual" && <span className="muted">(Back up now)</span>}</div>
                <Notes r={last} />
              </div>
            )}
            {owner && s.setUp.encrypted && (
              <div className="row" style={{ gap: 12, alignItems: "center", flexWrap: "wrap" }}>
                <button type="button" className="btn primary" disabled={act.busy || !!s.running} onClick={backUpNow}>Back up now</button>
                <label className="check"><input type="checkbox" checked={withTest} onChange={(e) => setWithTest(e.target.checked)} /> Test a restore too (a few minutes longer)</label>
              </div>
            )}
            {!owner && <p className="muted" style={{ margin: 0 }}>The owner can start a backup from here.</p>}
          </section>

          <section className="card stack" id="copies">
            <h3 style={{ margin: 0 }}>Where the copies are</h3>
            <table className="bk-table">
              <tbody>
                <tr><th>First copy</th><td>{s.setUp.firstCopy}</td><td className="muted">Newest 30 nightly backups</td></tr>
                <tr>
                  <th>Second copy</th>
                  <td>{s.setUp.secondCloud ? <>Backblaze B2 · <code>{s.setUp.secondCloudBucket}</code></> : <span className="warn-text">Not set up</span>}</td>
                  <td className="muted">{s.setUp.secondCloud
                    ? `Every night for ${s.keepDays.daily} days, Sundays for ${s.keepDays.weekly} days, the 1st of each month for ${years(s.keepDays.monthly)}, January 1 for ${years(s.keepDays.yearly)}. Each locked against deletion for 30 days.`
                    : "Add the five OFFSITE_S3 settings in DigitalOcean (see the help guide)."}</td>
                </tr>
                {s.setUp.secondCloudKey && (
                  <tr data-key-check={s.setUp.secondCloudKey.ok ? "ok" : "problem"}>
                    <th>Its key</th>
                    <td colSpan={2} className={s.setUp.secondCloudKey.ok ? "muted" : "warn-text"}>{s.setUp.secondCloudKey.ok ? "" : "⚠ "}{s.setUp.secondCloudKey.text}</td>
                  </tr>
                )}
                {s.setUp.publicKey && (
                  <tr>
                    <th>Backup key</th>
                    <td colSpan={2}>
                      <code style={{ wordBreak: "break-all" }} data-public-key>{s.setUp.publicKey}</code>{" "}
                      <button type="button" className="btn" onClick={() => { void navigator.clipboard?.writeText(s.setUp.publicKey!).then(() => setCopied(true)); }}>{copied ? "Copied" : "Copy"}</button>
                      <div className="muted">The public half of the backup key (BACKUP_PUBLIC_KEY). It can only lock backups, not open them; Bigcapital&apos;s backup uses it too.</div>
                    </td>
                  </tr>
                )}
                <tr><th>Your copies</th><td colSpan={2} className="muted">The office drive and the offsite drive copy from the second cloud; they aren't checked from here.</td></tr>
              </tbody>
            </table>
            <p className="muted" style={{ margin: 0 }}>Every backup is locked with the backup key before it leaves the server. Only the private key kept offline can open one; check it still works every 3 months.</p>
          </section>

          <section className="card stack" id="restore">
            <h3 style={{ margin: 0 }}>Test restores</h3>
            <p className="muted" style={{ margin: 0 }}>Every 4 weeks, that night&apos;s backup is restored into a scratch database, its rows are counted against the live ones, and the scratch database is deleted.</p>
            <div><span className="muted">Last test:</span> {when(s.lastRestoreTest?.startedAt ?? null)} <Result r={s.lastRestoreTest} />{s.nextRestoreTest && <span className="muted"> · next about {s.nextRestoreTest}</span>}</div>
            <Notes r={s.lastRestoreTest} />
          </section>

          <section className="card stack" id="files">
            <h3 style={{ margin: 0 }}>Uploaded files and the code</h3>
            {!s.setUp.secondCloud ? <p className="muted" style={{ margin: 0 }}>Copied once the second cloud is set up.</p> : (
              <>
                <div><span className="muted">Uploaded files:</span> {s.files.copied.toLocaleString()} copied{s.files.bytes > 0 ? ` (${size(s.files.bytes)})` : ""} · last {when(s.files.lastRun?.startedAt ?? null)} <Result r={s.files.lastRun} /></div>
                <Notes r={s.files.lastRun} />
                <div><span className="muted">The code as deployed:</span> last copied {when(s.code.lastRun?.startedAt ?? null)} {s.code.lastRun?.name && <code>{s.code.lastRun.name}</code>} <Result r={s.code.lastRun} /></div>
                <Notes r={s.code.lastRun} />
              </>
            )}
          </section>

          <section className="card stack" id="bigcapital" data-bigcapital={s.bigcapital.late || s.bigcapital.lastRun?.ok === false ? "problem" : s.bigcapital.lastRun ? "ok" : s.bigcapital.expected ? "waiting" : "not set up"}>
            <h3 style={{ margin: 0 }}>Bigcapital (accounting)</h3>
            {!s.bigcapital.expected && !s.bigcapital.lastRun ? (
              <p className="muted" style={{ margin: 0 }}>Bigcapital&apos;s droplet backs it up each night and reports here once that&apos;s set up (BIGCAPITAL_BACKUP_TOKEN in DigitalOcean; see the help guide).</p>
            ) : (
              <>
                <p className="muted" style={{ margin: 0 }}>Its droplet dumps the accounting database every night at about 3:30 AM, locks it with the same backup key, copies it to Backblaze B2 beside Crewdesk&apos;s backups, and reports here.</p>
                {!s.bigcapital.lastRun ? <p className="muted" style={{ margin: 0 }}>Waiting for its first report.</p> : (
                  <div><span className="muted">Last backup:</span> {when(s.bigcapital.lastRun.startedAt)}{s.bigcapital.lastRun.bytes ? ` · ${size(s.bigcapital.lastRun.bytes)}` : ""} · <Result r={s.bigcapital.lastRun} /> {s.bigcapital.lastRun.trigger === "manual" && <span className="muted">(run by hand)</span>}</div>
                )}
                {s.bigcapital.late && (
                  <p className="warn-text" style={{ margin: 0 }}>⚠ No good backup from Bigcapital {s.bigcapital.lastGoodAt ? `since ${when(s.bigcapital.lastGoodAt)}` : "yet"}. Its droplet may be off, or its nightly job stopped.</p>
                )}
                <Notes r={s.bigcapital.lastRun} />
              </>
            )}
          </section>

          <section className="card" id="history">
            <h3 style={{ marginTop: 0 }}>History</h3>
            {!s.runs.length ? <p className="muted">Nothing yet. The first nightly backup with these checks runs at about 2 AM.</p> : (
              <div className="tablewrap">
                <table>
                  <thead><tr><th>When</th><th>What</th><th>Result</th><th>Size</th><th>Notes</th></tr></thead>
                  <tbody>
                    {s.runs.map((r) => (
                      <tr key={r.id} data-run={r.kind}>
                        <td>{when(r.startedAt)}{r.trigger === "manual" && <div className="muted">{r.kind === "bigcapital" ? "Run by hand" : "Back up now"}</div>}</td>
                        <td>{WHAT[r.kind]}</td>
                        <td><Result r={r} /></td>
                        <td>{size(r.bytes)}</td>
                        <td className="muted">{r.error ?? r.notes.find((n) => n.startsWith("⚠"))?.replace(/^⚠ /, "") ?? r.notes[0] ?? ""}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}
    </>
  );
}
