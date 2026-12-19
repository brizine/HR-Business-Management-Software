"use client";
import { useCallback, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";

/**
 * The back arrow on every page. It works like the browser's back button while you're moving around
 * Crewdesk in this tab; on a page you opened fresh (a new tab, a link in an email), there's nothing in
 * Crewdesk to go back to, so it goes to the page above instead: a customer goes to Customers.
 *
 * To know which, each step in the tab's history carries how many Crewdesk steps came before it. The
 * browser keeps that with the step, so it is still right after a reload or the browser's own back and
 * forward buttons.
 */
const KEY = "__crewdeskDepth";
const listeners = new Set<() => void>();
const emit = () => { for (const l of listeners) l(); };

function depth(): number {
  if (typeof window === "undefined") return 0;
  const state: unknown = window.history.state;
  const d = state && typeof state === "object" ? (state as Record<string, unknown>)[KEY] : undefined;
  return typeof d === "number" && d > 0 ? d : 0;
}
function withDepth(data: unknown, d: number): unknown {
  if (data == null) return { [KEY]: d };
  if (typeof data === "object" && !Array.isArray(data)) return { ...(data as Record<string, unknown>), [KEY]: d };
  return data;
}

if (typeof window !== "undefined" && !(window as unknown as Record<string, unknown>).__crewdeskBack) {
  (window as unknown as Record<string, unknown>).__crewdeskBack = true;
  const h = window.history;
  const push = h.pushState;
  const replace = h.replaceState;
  // A new step is one more than the step it was taken from; a step rewritten in place keeps its count.
  h.pushState = function pushState(data, unused, url) {
    const next = withDepth(data, depth() + 1);
    push.call(h, next, unused, url);
    queueMicrotask(emit);
  };
  h.replaceState = function replaceState(data, unused, url) {
    const next = withDepth(data, depth());
    replace.call(h, next, unused, url);
    queueMicrotask(emit);
  };
  window.addEventListener("popstate", emit);
}

/** True when the step before this one in the tab is a Crewdesk page, so going back stays in Crewdesk. */
export function useCanGoBack(): boolean {
  return useSyncExternalStore(
    (cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; },
    () => depth() > 0,
    () => false,
  );
}

/**
 * Leaving a page when it's done (Cancel, or Save on an editor): back to the page you came from, like ←;
 * on a page opened fresh, `fallback` takes this page's place. Never a new step, which would put this
 * page behind the one you land on, so its ← would bring you straight back here.
 */
export function useLeave(): (fallback: string) => void {
  const router = useRouter();
  return useCallback((fallback: string) => { if (depth() > 0) router.back(); else router.replace(fallback); }, [router]);
}

/** Addresses that are only a folder of other pages, not a page of their own. */
const NOT_PAGES = new Set(["/reports", "/chemical-tracking/records"]);

/**
 * The page above this one, for a page opened fresh: one step up its address, past anything that isn't
 * a page (a course's lesson goes to the course). A page from the menu has none.
 */
export function pageAbove(path: string): string | null {
  const parts = path.split("?")[0].split("/").filter(Boolean);
  while (parts.length > 1) {
    parts.pop();
    const up = `/${parts.join("/")}`;
    if (!NOT_PAGES.has(up) && !/\/lesson$/.test(up)) return up;
  }
  return null;
}
