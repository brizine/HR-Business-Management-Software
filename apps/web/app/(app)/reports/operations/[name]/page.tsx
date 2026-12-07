"use client";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useMemo } from "react";
import {
  REPORT_DEFS, REPORT_RANGES, REPORT_RANGE_LABELS, formatReportValue, isReport, reportCsv, reportRange,
  type ReportRangeKey, type ReportResult,
} from "@crewdesk/shared";
import { fmtDate, today as browserToday } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { Empty, ErrorBox, PageHead } from "@/components/ui";

const DEFAULT_RANGE: ReportRangeKey = "this-year";

/**
 * One operations report: a table of groups (months, services, people…) for a range of dates, with a line of totals,
 * the ways it can be grouped, a spreadsheet download and a print. What the numbers mean is written under the table.
 * The dates and the grouping are kept in the address, so a report can be bookmarked or sent to someone as it stands.
 */
function Report() {
  const { name } = useParams<{ name: string }>();
  const router = useRouter();
  const params = useSearchParams();
  const def = isReport(name) ? REPORT_DEFS[name] : null;
  const info = useApi<{ today: string }>("/reports");
  const today = info.data?.today ?? browserToday();
  const by = def?.groups.some((g) => g.key === params.get("by")) ? params.get("by")! : def?.groups[0].key ?? "";
  const rangeKey = (REPORT_RANGES as readonly string[]).includes(params.get("range") ?? "") ? (params.get("range") as ReportRangeKey) : null;
  const custom = !rangeKey && /^\d{4}-\d{2}-\d{2}$/.test(params.get("from") ?? "") && /^\d{4}-\d{2}-\d{2}$/.test(params.get("to") ?? "");
  const range = useMemo(() => (custom ? { from: params.get("from")!, to: params.get("to")! } : reportRange(rangeKey ?? DEFAULT_RANGE, today)), [custom, rangeKey, today, params]);
  const data = useApi<ReportResult>(def && info.data ? `/reports/${name}?by=${by}${def.dated ? `&from=${range.from}&to=${range.to}` : ""}` : null);
  const r = data.data;

  const go = (next: Record<string, string | null>) => {
    const u = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(next)) { if (v == null) u.delete(k); else u.set(k, v); }
    router.replace(`/reports/operations/${name}${u.toString() ? `?${u}` : ""}`, { scroll: false });
  };
  const download = () => {
    if (!r) return;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([reportCsv(r)], { type: "text/csv" }));
    a.download = `${r.name}-by-${r.by}${r.from ? `-${r.from}-to-${r.to}` : `-${r.today}`}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  if (!def) return <><PageHead title="Report" /><Empty>There&apos;s no report by that name. <Link href="/reports/operations">Back to Operations Reports</Link></Empty></>;
  return (
    <div className="rp" data-report={name}>
      <PageHead title={def.title} sub={def.about} before={<Link className="btn sm rp-noprint" href="/reports/operations">← Reports</Link>}>
        <button type="button" className="btn rp-noprint" disabled={!r?.rows.length} onClick={() => window.print()}>Print</button>
        <button type="button" className="btn rp-noprint" disabled={!r?.rows.length} onClick={download} data-report-download>Download spreadsheet</button>
      </PageHead>

      <div className="card rp-controls rp-noprint">
        {def.dated && (
          <>
            <label>Dates
              <select value={custom ? "custom" : rangeKey ?? DEFAULT_RANGE} aria-label="Dates" onChange={(e) => (e.target.value === "custom" ? go({ range: null, from: range.from, to: range.to }) : go({ range: e.target.value, from: null, to: null }))}>
                {REPORT_RANGES.map((k) => <option key={k} value={k}>{REPORT_RANGE_LABELS[k]}</option>)}
                <option value="custom">Pick the dates…</option>
              </select>
            </label>
            <label>From<input type="date" value={range.from} max={range.to} aria-label="From" onChange={(e) => e.target.value && go({ range: null, from: e.target.value, to: range.to })} /></label>
            <label>To<input type="date" value={range.to} min={range.from} aria-label="To" onChange={(e) => e.target.value && go({ range: null, from: range.from, to: e.target.value })} /></label>
          </>
        )}
        <div className="rp-by" role="group" aria-label="Group by">
          <span className="muted">Group by</span>
          {def.groups.map((g) => <button key={g.key} type="button" className={`btn sm${g.key === by ? " on" : ""}`} aria-pressed={g.key === by} onClick={() => go({ by: g.key })}>{g.label}</button>)}
        </div>
      </div>

      <ErrorBox error={info.error || data.error} />
      {!r && !data.error && <p className="muted">Working it out…</p>}
      {r && (
        <>
          <p className="rp-range">{r.from ? <>{fmtDate(r.from)} to {fmtDate(r.to)}</> : <>As of {fmtDate(r.today)}</>} · by {r.byLabel.toLowerCase()}</p>
          {r.rows.length ? (
            <div className="card rp-card">
              <div className="tablewrap">
                <table className="rp-table">
                  <thead><tr><th>{r.byLabel}</th>{r.columns.map((c) => <th key={c.key} className="num" title={c.hint}>{c.label}</th>)}</tr></thead>
                  <tbody>
                    {r.rows.map((row) => (
                      <tr key={row.key}>
                        <td>{row.href ? <Link href={row.href}>{row.label}</Link> : row.label}{row.sub && <span className="muted rp-sub">{row.sub}</span>}</td>
                        {r.columns.map((c) => <td key={c.key} className="num">{formatReportValue(c.kind, row.values[c.key]) || <span className="muted">—</span>}</td>)}
                      </tr>
                    ))}
                  </tbody>
                  <tfoot><tr><td>Total</td>{r.columns.map((c) => <td key={c.key} className="num">{formatReportValue(c.kind, r.totals[c.key])}</td>)}</tr></tfoot>
                </table>
              </div>
            </div>
          ) : <Empty>Nothing to report for {r.from ? "these dates" : "today"}.</Empty>}
          {r.notes.length > 0 && (
            <div className="rp-notes">
              <strong>How these numbers are worked out</strong>
              <ul>{r.notes.map((n) => <li key={n}>{n}</li>)}</ul>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export default function Page() { return <Suspense><Report /></Suspense>; }
