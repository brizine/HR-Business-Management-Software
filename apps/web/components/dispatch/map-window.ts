"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { readLocal, writeLocal } from "@/components/customer-list";

/**
 * New Dispatch's map in a window of its own, for a second monitor.
 *
 * The board and the map window run the same page code. This is the line between them: what one window does (pick
 * stops, change the day, build a route) is said to the other, so both always show the same thing. A board finds a
 * map window that is already open (after a reload), and a map window finds its board again.
 *
 * Nothing here leaves the browser: the two windows talk over a BroadcastChannel.
 */
export type WindowRole = "board" | "map";
export type LinkMessage<S> =
  /** The map window has opened (or come back) and wants what the board shows. */
  | { t: "hello" }
  /** The board has loaded and asks whether a map window is open. */
  | { t: "who" }
  | { t: "here" }
  | { t: "ping" } | { t: "pong" }
  /** A window is closing (or the board went to another page). */
  | { t: "bye"; from: WindowRole }
  /** The board asks the map window to close, or to come to the front. */
  | { t: "close" } | { t: "focus" }
  /** Everything the two windows share, or the parts that changed. */
  | { t: "state"; state: S } | { t: "patch"; patch: Partial<S> }
  | { t: "fly"; lat: number; lng: number; zoom?: number }
  /** Something was saved: the other window reads it again. */
  | { t: "changed"; what: "events" | "areas" };

const NAME = "crewdesk-dispatch-map";
const LINK_KEY = "dx-map-link";
const PLACE_KEY = "dx-map-window";
type Place = { w: number; h: number; x: number; y: number };

/**
 * The id two windows share. A map window is told it in its address. A board keeps its own for as long as its tab
 * lives, unless its address names one (a board opened from a map window that had lost its board).
 */
function linkId(role: WindowRole): string | null {
  if (typeof window === "undefined") return null;
  const named = new URLSearchParams(window.location.search).get("link");
  const make = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
  if (role === "map") {
    if (named) return named;
    // Opened by its address: it takes an id of its own, so a board can still be opened for it.
    const made = make();
    try { window.history.replaceState(null, "", `${window.location.pathname}?link=${made}`); } catch { /* the address stays as it is */ }
    return made;
  }
  try {
    const kept = named || sessionStorage.getItem(LINK_KEY) || make();
    sessionStorage.setItem(LINK_KEY, kept);
    return kept;
  } catch { return named || make(); }
}

export function useMapWindow<S>(o: { role: WindowRole; onMessage: (m: LinkMessage<S>) => void }) {
  const { role } = o;
  /** The board: a map window is open. The map window: a board has answered. */
  const [linked, setLinked] = useState(false);
  const [id, setId] = useState<string | null>(null);
  const channel = useRef<BroadcastChannel | null>(null);
  const win = useRef<Window | null>(null);
  const waiting = useRef(0);
  const latest = useRef(o);
  latest.current = o;

  const send = useCallback((m: LinkMessage<S>) => { try { channel.current?.postMessage(m); } catch { /* the channel closed with the page */ } }, []);

  useEffect(() => {
    const mine = linkId(role);
    setId(mine);
    if (!mine || typeof BroadcastChannel === "undefined") return;
    const ch = new BroadcastChannel(`${NAME}-${mine}`);
    channel.current = ch;
    ch.onmessage = (e: MessageEvent<LinkMessage<S>>) => {
      const m = e.data;
      if (!m || typeof m !== "object") return;
      if (role === "board") {
        if (m.t === "hello" || m.t === "here" || m.t === "pong") { waiting.current = 0; setLinked(true); }
        if (m.t === "bye" && m.from === "map") { win.current = null; setLinked(false); }
      } else {
        if (m.t === "who") send({ t: "here" });
        if (m.t === "ping") send({ t: "pong" });
        if (m.t === "state") setLinked(true);
        if (m.t === "bye" && m.from === "board") setLinked(false);
        if (m.t === "close") window.close();
        if (m.t === "focus") window.focus();
      }
      latest.current.onMessage(m);
    };
    const bye = () => {
      if (role === "map") writeLocal(PLACE_KEY, { w: window.outerWidth, h: window.outerHeight, x: window.screenX, y: window.screenY } satisfies Place);
      send({ t: "bye", from: role });
    };
    // The map window asks again whenever it comes back to the front: a board may have opened since.
    const back = () => { if (role === "map" && document.visibilityState === "visible") send({ t: "hello" }); };
    window.addEventListener("pagehide", bye);
    document.addEventListener("visibilitychange", back);
    send(role === "map" ? { t: "hello" } : { t: "who" });
    return () => {
      window.removeEventListener("pagehide", bye);
      document.removeEventListener("visibilitychange", back);
      bye();
      ch.close();
      channel.current = null;
    };
  }, [role, send]);

  // The board keeps checking that the map window is still there, so a closed window never leaves the board without its map.
  useEffect(() => {
    if (role !== "board" || !linked) return;
    const timer = setInterval(() => {
      if (win.current) {
        // A window this board opened says for itself whether it's closed.
        if (win.current.closed) { win.current = null; setLinked(false); }
        return;
      }
      // One found after a reload is asked; three questions with no answer and it's gone.
      if (waiting.current >= 3) { waiting.current = 0; setLinked(false); return; }
      waiting.current += 1;
      send({ t: "ping" });
    }, 1500);
    return () => clearInterval(timer);
  }, [role, linked, send]);

  /** Opens the map window (or brings the open one forward). False when the browser blocked it. */
  const open = useCallback(() => {
    const mine = linkId("board");
    const p = readLocal<Place | null>(PLACE_KEY, null);
    const size = p && p.w >= 400 && p.h >= 300 ? `width=${Math.round(p.w)},height=${Math.round(p.h)},left=${Math.round(p.x)},top=${Math.round(p.y)}` : "width=1280,height=900";
    const w = window.open(`/dispatch-beta/map?link=${encodeURIComponent(mine ?? "")}`, NAME, `popup=yes,${size}`);
    if (!w) return false;
    win.current = w;
    waiting.current = 0;
    setLinked(true);
    try { w.focus(); } catch { /* some browsers keep focus where it is */ }
    return true;
  }, []);
  /** The board: closes the map window, so the map comes back to the board. */
  const close = useCallback(() => {
    send({ t: "close" });
    try { win.current?.close(); } catch { /* already gone */ }
    win.current = null;
    setLinked(false);
  }, [send]);
  const focus = useCallback(() => {
    send({ t: "focus" });
    try { win.current?.focus(); } catch { /* already gone */ }
  }, [send]);

  return { linked, id, send, open, close, focus };
}

/**
 * Says each shared value to the other window when it changes here, and never says back what the other window just
 * said. `seen` holds each value as it was last sent or received.
 */
export function useShared<S extends Record<string, unknown>>(send: (m: LinkMessage<S>) => void, speakNow: boolean) {
  const seen = useRef<Partial<Record<keyof S, string>>>({});
  /** Whether changes are said yet: a board says them from the start, a map window first listens for what its board shows. */
  const speaking = useRef(speakNow);
  const share = useCallback(<K extends keyof S>(key: K, value: S[K]) => {
    const json = JSON.stringify(value ?? null);
    if (seen.current[key] === json) return;
    seen.current[key] = json;
    if (speaking.current) send({ t: "patch", patch: { [key]: value } as unknown as Partial<S> });
  }, [send]);
  /** Notes what the other window said, so it isn't said back. */
  const heard = useCallback((patch: Partial<S>) => {
    for (const key of Object.keys(patch) as (keyof S)[]) seen.current[key] = JSON.stringify(patch[key] ?? null);
  }, []);
  return { share, heard, speaking };
}
