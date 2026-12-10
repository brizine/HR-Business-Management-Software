"use client";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { PAGE_DESIGN_CSS, type EmailDesign } from "@crewdesk/shared";
import { API_URL, api } from "@/lib/api";
import { Icon } from "./icons";

/** The website's preview, which Crewdesk serves beside itself: its Employment page holds the site's own styles. */
const SITE = `${API_URL.replace(/\/api\/?$/, "")}/site-preview`;
/** How wide each view is drawn. A computer gets the website's full width, so its wide layout shows; a phone is a common one. */
const WIDTHS = { computer: 1200, phone: 390 } as const;
type View = keyof typeof WIDTHS;

/** The line the Employment page puts under every posting. */
export const JOB_AGREE_LINE = "By clicking the Apply Now button below, you have read and agree to the requirements for this position.";

/** Only used when the website's own styles can't be read: plain look-alikes of the card, title and button. */
const FALLBACK_CSS = `${PAGE_DESIGN_CSS}body{margin:0;font:400 16px/1.75 "Open Sans",Arial,sans-serif;color:#666;background:#ececec}
.wrap{max-width:1152px;margin:0 auto;padding:28px 16px 48px}.card{background:#fff;border:1px solid #555;border-radius:5px;padding:20px 18px 24px;max-width:640px}
.job-title{font:700 15px/1.85 "Open Sans",Arial,sans-serif;color:#555;margin:0 0 1.25em}.job-title a{color:inherit;text-decoration:none}
.job-agree{font-size:15px}.job-apply{text-align:center}.btn-lime{background:#99c93b;color:#111;font:700 16px/1.2 "Open Sans",Arial,sans-serif;border:0;border-radius:4px;padding:12px 22px}
.vh{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}`;

/** The website's styles, read once from its Employment page (the site keeps them in the page). */
let siteCss: Promise<string | null> | null = null;
function websiteCss(): Promise<string | null> {
  siteCss ??= fetch(`${SITE}/employment/`, { cache: "no-cache" })
    .then((r) => (r.ok ? r.text() : null))
    .then((page) => page?.match(/<style[^>]*>([\s\S]*?)<\/style>/i)?.[1] ?? null)
    .catch(() => null)
    .then((css) => { if (!css) siteCss = null; return css; });
  return siteCss;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * The page in the frame: the job laid out as the Employment page lays it out (the grey page, the white card, the
 * title in bold unless it was switched off, the posting, the line about the button and the green button).
 * Links in the posting open the website's preview in a new tab, as the website's own links would.
 */
function framePage({ css, title, showTitle, body }: { css: string; title: string; showTitle: boolean; body: string }) {
  const words = body.replace(/(href|src)="\/(?!\/)/g, `$1="${SITE}/`);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<base href="${SITE}/" target="_blank"><style>${css}</style><style>html,body{overflow:hidden}body{padding-bottom:0}</style></head>
<body><main><div class="grey"><div class="wrap info"><div class="card"><div class="jobs">
<article class="job"><h3 class="job-title${showTitle ? "" : " vh"}"><a>${esc(title || "Job title")}</a></h3>
<div class="posting">${words}</div>
<p class="job-agree">${JOB_AGREE_LINE}</p>
<p class="job-apply"><button type="button" class="btn btn-lime" data-apply>Apply Now!</button></p>
</article></div></div></div></div></main></body></html>`;
}

/**
 * Preview posting: the job as the website's Employment page will show it, drawn from the posting as it is in the
 * builder now (saved or not), in the website's own styles, at a computer's width or a phone's. Its Apply Now!
 * button opens the application, as the website's does.
 */
export function JobPostingPreview({ title, design, showTitle, onApply, onClose }: {
  title: string; design: EmailDesign; showTitle: boolean; onApply: () => void; onClose: () => void;
}) {
  const [view, setView] = useState<View>("computer");
  const [page, setPage] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [plain, setPlain] = useState(false);
  const [height, setHeight] = useState(400);
  const [room, setRoom] = useState<number>(WIDTHS.computer);
  const box = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const dialog = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let live = true;
    Promise.all([api<{ body: string }>("/jobs/preview", { body: { design } }), websiteCss()])
      .then(([{ body }, css]) => { if (!live) return; setPlain(!css); setPage(framePage({ css: css ?? FALLBACK_CSS, title, showTitle, body })); })
      .catch((e) => { if (live) setProblem(e instanceof Error ? e.message : "The preview could not be drawn."); });
    return () => { live = false; };
  }, [design, title, showTitle]);

  // Close on Escape, unless the application opened from this preview is on top (it closes first).
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const open = document.querySelectorAll('[role="dialog"]');
      if (open[open.length - 1] === dialog.current) onClose();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);

  // The computer view is drawn at the website's width and shrunk to fit the box; a phone fits as it is.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const size = () => setRoom(el.clientWidth);
    size();
    const watch = new ResizeObserver(size);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  const width = WIDTHS[view];
  const scale = Math.min(1, room / width);

  // The frame is as tall as the page in it, so the dialog scrolls rather than a box inside it.
  const fit = useCallback(() => {
    const doc = frame.current?.contentDocument;
    if (doc?.documentElement) setHeight(Math.max(200, doc.documentElement.scrollHeight));
  }, []);
  useEffect(() => { const t = setTimeout(fit, 50); return () => clearTimeout(t); }, [view, fit]);
  const loaded = () => {
    const doc = frame.current?.contentDocument;
    if (!doc) return;
    fit();
    doc.querySelectorAll("img").forEach((img) => { if (!img.complete) img.addEventListener("load", fit); });
    void doc.fonts?.ready.then(fit);
    doc.addEventListener("click", (e) => {
      const target = e.target as Element | null;
      // The application opens over this; the keyboard comes back out of the frame with it, so Escape closes it.
      if (target?.closest?.("[data-apply]")) { e.preventDefault(); frame.current?.blur(); onApply(); }
    });
    // Escape pressed while the frame has the keyboard closes the preview too.
    doc.addEventListener("keydown", (e) => { if (e.key === "Escape") window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); });
  };

  return (
    <div className="hw-dialog-backdrop hwd-scroll" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={dialog} className="hw-dialog job-preview" role="dialog" aria-modal="true" aria-label="Posting Preview">
        <div className="hw-dialog-head"><span>Posting Preview</span><button type="button" className="hw-dialog-x" aria-label="Close" onClick={onClose}>×</button></div>
        <div className="hw-dialog-body">
          <div className="job-preview-bar">
            <span className="muted">As your website&apos;s Employment page will show it, with the changes you haven&apos;t saved yet.</span>
            <span className="wl-seg" role="radiogroup" aria-label="Screen">
              {(["computer", "phone"] as View[]).map((v) => (
                <button key={v} type="button" role="radio" aria-checked={view === v} className={view === v ? "on" : ""} onClick={() => setView(v)}>
                  <Icon name={v === "computer" ? "monitor" : "phone"} size={14} /> {v === "computer" ? "Computer" : "Phone"}
                </button>
              ))}
            </span>
          </div>
          {plain && <p className="muted" style={{ margin: "0 0 8px" }}>Your website&apos;s styles couldn&apos;t be loaded just now, so this is drawn in a plain look-alike of them.</p>}
          <div ref={box} className="job-preview-stage">
            {problem ? <p className="error">{problem}</p> : !page ? <p className="muted">Drawing the posting…</p> : (
              <div className={`job-preview-screen ${view}`} style={{ width: width * scale, height: height * scale }}>
                <iframe ref={frame} title="The posting as your website shows it" srcDoc={page} onLoad={loaded}
                  sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
                  style={{ width, height, transform: scale < 1 ? `scale(${scale})` : undefined }} />
              </div>
            )}
          </div>
        </div>
        <div className="hw-dialog-foot">
          <button type="button" className="btn hw-soft" onClick={onApply}>Preview application</button>
          <button type="button" className="btn hw-and" onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  );
}
