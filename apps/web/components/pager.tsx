"use client";

/** Which page numbers to show: the first and last, the current one and its neighbours, with gaps marked by "…". */
export function pageNumbers(page: number, pages: number): (number | "…")[] {
  if (pages <= 7) return Array.from({ length: pages }, (_, i) => i + 1);
  const want = new Set([1, 2, page - 1, page, page + 1, pages - 1, pages].filter((n) => n >= 1 && n <= pages));
  const out: (number | "…")[] = [];
  for (let n = 1; n <= pages; n++) {
    if (want.has(n)) out.push(n);
    else if (out[out.length - 1] !== "…") out.push("…");
  }
  return out;
}

/**
 * The strip under a long list: which rows are showing out of how many, the page numbers, Previous and Next, and rows
 * per page. Hidden when there is nothing to page.
 */
export function Pager({ total, page, size, sizes, onPage, onSize, what = "rows" }: {
  total: number; page: number; size: number; sizes: readonly number[]; onPage: (page: number) => void; onSize: (size: number) => void; what?: string;
}) {
  if (!total) return null;
  const pages = Math.max(1, Math.ceil(total / size));
  const from = (page - 1) * size + 1, to = Math.min(page * size, total);
  return (
    <nav className="cl-pager no-print" aria-label={`Pages of ${what}`}>
      <span className="muted" role="status">{from.toLocaleString()}–{to.toLocaleString()} of {total.toLocaleString()} {what}</span>
      <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
        <label className="row" style={{ gap: 6 }}>Rows<select value={size} onChange={(e) => onSize(Number(e.target.value))} aria-label="Rows per page">{sizes.map((n) => <option key={n} value={n}>{n}</option>)}</select></label>
        <button type="button" className="btn" disabled={page <= 1} onClick={() => onPage(page - 1)}>‹ Previous</button>
        {pages > 1 && (
          <span className="cl-pages" role="group" aria-label="Page">
            {pageNumbers(page, pages).map((n, i) => n === "…" ? <span key={`gap${i}`} className="muted" aria-hidden>…</span>
              : <button key={n} type="button" className={n === page ? "on" : ""} aria-current={n === page ? "page" : undefined} onClick={() => onPage(n)}>{n.toLocaleString()}</button>)}
          </span>
        )}
        <button type="button" className="btn" disabled={page >= pages} onClick={() => onPage(page + 1)}>Next ›</button>
      </div>
    </nav>
  );
}
