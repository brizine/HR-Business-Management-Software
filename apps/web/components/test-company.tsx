"use client";
import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useAction, useApi } from "@/lib/hooks";
import { ErrorBox } from "@/components/ui";

type Status = { isTest: true; realCompanyName: string | null; canCopyIn?: boolean } | { isTest: false; exists: boolean; name: string | null; canCreate: boolean; canOpen: boolean; canCopy?: boolean };

/** What copying the test company's services and packages adds to the real company, and what it leaves alone. */
type PriceListCopy = {
  from: string; into: string;
  services: { add: string[]; skip: string[] };
  packages: { add: string[]; skip: string[] };
  products: { add: string[]; reuse: string[]; addRates: string[] };
  mixes: { add: string[]; reuse: string[] };
  methods: { add: string[] };
  labels: number;
};

/** Switching companies changes the session, so reload the app there. */
const go = (path: string) => { window.location.href = path; };

export async function openTestCompany() {
  await api("/auth/test-company/open", { method: "POST" });
  go("/customers");
}

export function useTestCompany() {
  return useApi<Status>("/auth/test-company");
}

/** Owner: make, open or delete the test company. Others with access: open it. */
export function TestCompanyCard() {
  const status = useTestCompany();
  const { busy, error, run } = useAction();
  const s = status.data;
  if (!s || s.isTest || (!s.canCreate && !(s.exists && s.canOpen))) return null;
  return (
    <div className="card stack" id="test-company">
      <h2 style={{ fontSize: 16, margin: 0 }}>Test Company</h2>
      <p className="muted" style={{ margin: 0 }}>
        A separate company for trying things out with sample customers, test-mode payments and a test Bigcapital organization,
        so nothing touches your real customers or books. Owners, admins and anyone with Customers &amp; billing access can switch in
        without another password; a yellow bar at the top shows you&apos;re in it, with a button back.
      </p>
      <ErrorBox error={error} />
      <div className="row">
        {s.exists ? (
          <>
            {s.canOpen && <button className="btn primary" disabled={busy} onClick={() => run(openTestCompany)}>Open {s.name}</button>}
            {s.canCreate && (
              <button className="btn danger" disabled={busy} onClick={() => confirm(`Delete ${s.name} and everything in it? Your real company isn't affected.`) && run(async () => { await api("/auth/test-company", { method: "DELETE" }); status.reload(); })}>
                Delete test company
              </button>
            )}
          </>
        ) : (
          <button className="btn primary" disabled={busy} onClick={() => run(async () => { await api("/auth/test-company", { method: "POST" }); status.reload(); })}>Create test company</button>
        )}
      </div>
      {s.exists && s.canCopy && <CopyPriceList testName={s.name ?? "the test company"} />}
    </div>
  );
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** One line of the preview: a count, then the names. */
function Names({ label, names, tone }: { label: string; names: string[]; tone?: "muted" }) {
  if (!names.length) return null;
  return (
    <li className={tone === "muted" ? "muted" : undefined}>
      <strong>{label}</strong> ({names.length}): {names.join(", ")}
    </li>
  );
}

/**
 * Owners and admins, in the real company: bring the services and packages built in the test company over, with the
 * products and mixes those services apply. A preview first; names the real company already has are left alone.
 */
function CopyPriceList({ testName }: { testName: string }) {
  const { busy, error, run } = useAction();
  const [preview, setPreview] = useState<PriceListCopy | null>(null);
  const [done, setDone] = useState<PriceListCopy | null>(null);
  const look = () => run(async () => { setDone(null); setPreview(await api<PriceListCopy>("/auth/test-company/copy-price-list")); });
  const copy = () => run(async () => { setDone(await api<PriceListCopy>("/auth/test-company/copy-price-list", { method: "POST" })); setPreview(null); });
  const p = preview;
  const nothing = p && !p.services.add.length && !p.packages.add.length;
  return (
    <div className="stack" style={{ borderTop: "1px solid var(--border)", paddingTop: 12 }}>
      <h3 style={{ fontSize: 14, margin: 0 }}>Copy services and packages</h3>
      <p className="muted" style={{ margin: 0 }}>
        Bring the services and packages set up in {testName} into this company, with the products and mixes those services apply.
        Anything already here with the same name is left as it is. You&apos;ll see the list before anything is copied.
      </p>
      {!p && !done && <div><button className="btn" disabled={busy} onClick={look}>See what would be copied</button></div>}
      {p && (
        <div className="stack">
          {nothing ? <p style={{ margin: 0 }}>Everything in {p.from} is already here by name, so there&apos;s nothing to copy.</p> : <p style={{ margin: 0 }}>Copying from {p.from} into {p.into}:</p>}
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            <Names label="Services to add" names={p.services.add} />
            <Names label="Packages to add" names={p.packages.add} />
            <Names label="Products to add" names={p.products.add} />
            <Names label="Mixes to add" names={p.mixes.add} />
            <Names label="Application methods to add" names={p.methods.add} />
            <Names label="Rates added to products you already have" names={p.products.addRates} />
            <Names label="Services already here, left as they are" names={p.services.skip} tone="muted" />
            <Names label="Packages already here, left as they are" names={p.packages.skip} tone="muted" />
            <Names label="Products already here, used as they are" names={p.products.reuse} tone="muted" />
            <Names label="Mixes already here, used as they are" names={p.mixes.reuse} tone="muted" />
          </ul>
          {p.labels > 0 && <p className="muted" style={{ margin: 0, fontSize: 13 }}>The new products bring their {plural(p.labels, "label")} (PDFs and photos) with them.</p>}
          <div className="row">
            {!nothing && <button className="btn primary" disabled={busy} onClick={copy}>Copy {[plural(p.services.add.length, "service"), plural(p.packages.add.length, "package")].join(" and ")}</button>}
            <button className="btn" disabled={busy} onClick={() => setPreview(null)}>{nothing ? "Close" : "Cancel"}</button>
          </div>
        </div>
      )}
      {done && (
        <p role="status" style={{ margin: 0 }}>
          Copied {plural(done.services.add.length, "service")} and {plural(done.packages.add.length, "package")}
          {done.products.add.length || done.mixes.add.length ? `, with ${[done.products.add.length && plural(done.products.add.length, "product"), done.mixes.add.length && plural(done.mixes.add.length, "mix", "mixes")].filter(Boolean).join(" and ")}` : ""}.
          {" "}They&apos;re under Products &amp; Services now.
        </p>
      )}
      <ErrorBox error={error} />
    </div>
  );
}

/** What filling or clearing today's sample route did. */
export type SampleRouteResult = { stops: number; removed: number; kept: number; truck: string; date: string };

/** The words for what filling or clearing today's sample route did. */
export function sampleRouteWords(r: SampleRouteResult) {
  const kept = r.kept ? ` ${r.kept} you've already started ${r.kept === 1 ? "was" : "were"} left as ${r.kept === 1 ? "it was" : "they were"}.` : "";
  if (!r.stops) return `${r.removed ? `Removed ${r.removed} sample ${r.removed === 1 ? "stop" : "stops"}.` : "There were no sample stops to remove."}${kept}`;
  return `${r.stops} sample ${r.stops === 1 ? "stop" : "stops"} on ${r.truck} today, with you on it.${kept} Open Today in the phone app, or the dispatch board.`;
}

/**
 * Today's route from the sample customers, on a truck with you on it, so the phone app's Today (and dispatch) has
 * stops to try. Filling again starts it over; stops you've started are left alone.
 */
function SampleRoute({ busy, run }: { busy: boolean; run: (f: () => Promise<void>) => void }) {
  const [done, setDone] = useState<string | null>(null);
  const act = (method: "POST" | "DELETE") => run(async () => { setDone(sampleRouteWords(await api<SampleRouteResult>("/auth/test-company/sample-route", { method }))); });
  return (
    <div className="stack" style={{ gap: 6, margin: "0 0 12px" }}>
      <strong style={{ fontSize: 13 }}>Today&apos;s route</strong>
      <p className="muted" style={{ margin: 0, fontSize: 13 }}>Fill today with stops at the sample customers, on a truck with you on it, to try the phone app&apos;s Today and the dispatch board.</p>
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        <button className="btn sm" disabled={busy} onClick={() => act("POST")}>Fill today&apos;s route</button>
        <button className="btn sm" disabled={busy} onClick={() => act("DELETE")}>Clear it</button>
      </div>
      {done && <p role="status" style={{ margin: 0, fontSize: 13 }}>{done}</p>}
    </div>
  );
}

/** Leaves the test company for the real one. */
export async function backToRealCompany() {
  await api("/auth/test-company/back", { method: "POST" });
  go("/customers");
}

/**
 * In the test company: a yellow TEST badge next to the company name in the top bar. Click it for what
 * that means and the way back to the real company.
 */
export function TestBadge() {
  const { me } = useAuth();
  const status = useApi<Status>(me?.company.isTest ? "/auth/test-company" : null);
  const s = status.data;
  const { busy, error, run } = useAction();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("keydown", onKey); };
  }, [open]);
  if (!me?.company.isTest) return null;
  return (
    <div className="topbar-pop" ref={ref}>
      <button type="button" className="test-badge" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)} title="You're in the test company">TEST</button>
      {open && (
        <div className="topbar-popover test-pop" role="dialog" aria-label="Test company">
          <strong>Test company</strong>
          <p className="muted" style={{ margin: "4px 0 10px" }}>Sample customers and test-mode payments only; nothing here is real or reaches your real books.</p>
          <SampleRoute busy={busy} run={run} />
          {s?.isTest && s.canCopyIn && <CopyFromReal real={s.realCompanyName ?? "your company"} busy={busy} run={run} />}
          <button className="btn primary" disabled={busy} onClick={() => run(backToRealCompany)}>Back to the real company</button>
          {error && <p className="error" style={{ margin: "8px 0 0" }}>{error}</p>}
        </div>
      )}
    </div>
  );
}

/**
 * In the test company, for owners and admins of the real one: bring the real company's services and packages in, with
 * the products and mixes they use and every other active product and mix, so the sample stops and the phone app's
 * chemicals step work like the real thing. A look first; names already here are left alone; product costs stay behind.
 */
function CopyFromReal({ real, busy, run }: { real: string; busy: boolean; run: (f: () => Promise<void>) => void }) {
  const [preview, setPreview] = useState<PriceListCopy | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const look = () => run(async () => { setDone(null); setPreview(await api<PriceListCopy>("/auth/test-company/copy-from-real")); });
  const copy = () => run(async () => {
    const r = await api<PriceListCopy>("/auth/test-company/copy-from-real", { method: "POST" });
    setPreview(null);
    const what = [plural(r.services.add.length, "service"), plural(r.packages.add.length, "package"), plural(r.products.add.length, "product"), plural(r.mixes.add.length, "mix", "mixes")];
    setDone(`Copied ${what.slice(0, -1).join(", ")} and ${what[what.length - 1]} from ${r.from}. Fill today's route again to put the stops on a service with its chemicals.`);
  });
  const p = preview;
  const nothing = !!p && !p.services.add.length && !p.packages.add.length && !p.products.add.length && !p.mixes.add.length;
  const kept = p ? p.services.skip.length + p.packages.skip.length + p.products.reuse.length + p.mixes.reuse.length : 0;
  return (
    <div className="stack" style={{ gap: 6, margin: "0 0 12px" }}>
      <strong style={{ fontSize: 13 }}>Copy {real}&apos;s price list</strong>
      <p className="muted" style={{ margin: 0, fontSize: 13 }}>Services and packages, with their products and mixes and every other product and mix, so the sample stops&apos; chemicals work like the real thing. Names already here are left alone; product costs stay in {real}.</p>
      {!p && <div><button className="btn sm" disabled={busy} onClick={look}>See what would be copied</button></div>}
      {p && (
        <div className="stack" style={{ gap: 4, fontSize: 13 }}>
          {nothing ? <span>Everything in {p.from} is already here by name.</span> : (
            <ul style={{ margin: 0, paddingLeft: 18 }}>
              <Names label="Services" names={p.services.add} />
              <Names label="Packages" names={p.packages.add} />
              <Names label="Products" names={p.products.add} />
              <Names label="Mixes" names={p.mixes.add} />
              <Names label="Application methods" names={p.methods.add} />
            </ul>
          )}
          {kept > 0 && <span className="muted">{plural(kept, "name")} already here, left as they are.</span>}
          <div className="row" style={{ gap: 8 }}>
            {!nothing && <button className="btn sm primary" disabled={busy} onClick={copy}>Copy them in</button>}
            <button className="btn sm" disabled={busy} onClick={() => setPreview(null)}>{nothing ? "Close" : "Cancel"}</button>
          </div>
        </div>
      )}
      {done && <p role="status" style={{ margin: 0, fontSize: 13 }}>{done}</p>}
    </div>
  );
}
