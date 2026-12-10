"use client";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { usePathname } from "next/navigation";
import { useAuth } from "@/lib/auth";
import { pageKey } from "@/lib/layout-engine";
import { Icon } from "./icons";

/**
 * A box's own buttons, by its heading: Open (the box in a window over the page, with nothing cut off; Esc or Close puts
 * it back) and Fold (the box down to its heading row, until unfolded). Folding is remembered for each person, per box
 * and page, in this browser; so is the tab a box was last on (useBoxTab).
 */

const store = {
  read<T>(key: string, fallback: T): T {
    try { const v = localStorage.getItem(key); return v ? (JSON.parse(v) as T) : fallback; } catch { return fallback; }
  },
  write(key: string, value: unknown) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private window or storage off: not remembered */ }
  },
};
const foldedKey = (userId: string) => `crewdesk.boxFolded.${userId}`;
const tabsKey = (userId: string) => `crewdesk.boxTabs.${userId}`;

/** The box these tools sit in: the nearest box the page layout tagged, card, or My Day box around them. */
const boxOf = (el: HTMLElement) => el.closest<HTMLElement>("[data-lkind='box'], .card, .myday-box");

/** The box's own child that holds the tools (its heading row): stays when the box is folded, and at the top as it scrolls. */
function headRow(el: HTMLElement, box: HTMLElement) {
  let row: HTMLElement | null = el;
  while (row && row.parentElement !== box) row = row.parentElement;
  return row;
}

export function BoxTools({ name, fold = true }: {
  /** The box, as remembered for folding (one name per box on a page). */
  name: string;
  /** Offer folding (off for a box whose heading row isn't worth showing alone). */
  fold?: boolean;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const { me } = useAuth();
  const userId = me?.user.id;
  const key = `${pageKey(usePathname())}#${name}`;
  const [folded, setFolded] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (userId && fold) setFolded(store.read<string[]>(foldedKey(userId), []).includes(key));
  }, [userId, key, fold]);

  // The box follows: folded, or opened over the page.
  useLayoutEffect(() => {
    const el = ref.current;
    const box = el && boxOf(el);
    if (!el || !box) return;
    const row = headRow(el, box);
    if (row) row.dataset.lhead = "1";
    if (folded) box.dataset.lcollapsed = "1"; else delete box.dataset.lcollapsed;
    if (open) box.dataset.lexpanded = "1"; else delete box.dataset.lexpanded;
    return () => { delete box.dataset.lcollapsed; delete box.dataset.lexpanded; };
  }, [folded, open]);

  const toggleFold = () => {
    const next = !folded;
    setFolded(next);
    if (!userId) return;
    const list = store.read<string[]>(foldedKey(userId), []).filter((k) => k !== key);
    store.write(foldedKey(userId), next ? [...list, key].slice(-300) : list);
  };

  // Opened: the page keeps its length and place behind it (the box leaves its spot while it's out), Esc closes it.
  const close = useCallback(() => setOpen(false), []);
  useEffect(() => {
    if (!open) return;
    const root = document.documentElement;
    const y = window.scrollY;
    const keep = root.style.minHeight;
    root.style.minHeight = `${root.scrollHeight}px`;
    const box = ref.current && boxOf(ref.current);
    box?.scrollTo({ top: 0 });
    ref.current?.querySelector<HTMLButtonElement>("[data-box-open]")?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !document.querySelector("[role=dialog][aria-modal=true]")) close(); };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      root.style.minHeight = keep;
      requestAnimationFrame(() => window.scrollTo({ top: y }));
    };
  }, [open, close]);

  return (
    <span className="box-tools no-print" ref={ref}>
      <button type="button" data-box-open aria-expanded={open} aria-label={open ? `Close ${name}` : `Open ${name} in a window`}
        title={open ? "Close (Esc)" : "Open in a window: see all of it"} onClick={() => { if (!open && folded) setFolded(false); setOpen(!open); }}>
        <Icon name={open ? "close" : "maximize"} size={15} /><span className="box-open-label">{open ? "Close" : "Open"}</span>
      </button>
      {fold && !open && (
        <button type="button" aria-expanded={!folded} aria-label={folded ? `Unfold ${name}` : `Fold ${name} to its heading`}
          title={folded ? "Unfold: show what's in it" : "Fold to its heading (remembered for you)"} onClick={toggleFold}>
          <Icon name="chevronDown" size={15} className="box-fold-icon" />
        </button>
      )}
      {open && createPortal(<div className="box-expand-backdrop" onClick={close} aria-hidden="true" />, document.body)}
    </span>
  );
}

/** A box's tab, remembered for each person (in this browser) so the box opens on the tab they were last on. */
export function useBoxTab<T extends string>(name: string, first: T, allowed?: readonly T[]): [T, (t: T) => void] {
  const { me } = useAuth();
  const userId = me?.user.id;
  const [tab, setTabState] = useState<T>(first);
  useEffect(() => {
    if (!userId) return;
    const saved = store.read<Record<string, string>>(tabsKey(userId), {})[name] as T | undefined;
    if (saved && (!allowed || allowed.includes(saved))) setTabState(saved);
  }, [userId, name]); // eslint-disable-line react-hooks/exhaustive-deps
  const setTab = (t: T) => {
    setTabState(t);
    if (!userId) return;
    store.write(tabsKey(userId), { ...store.read<Record<string, string>>(tabsKey(userId), {}), [name]: t });
  };
  return [tab, setTab];
}
