"use client";
import { useEffect } from "react";

/**
 * A page opened at one of its sections (/settings/integrations#claude): the boxes above it fill in as they load and
 * would push it out of view, so it's kept in view until the page settles, or until the person scrolls themselves.
 */
export function useKeepHashInView() {
  useEffect(() => {
    const id = decodeURIComponent(window.location.hash.slice(1));
    if (!id) return;
    let stop = false, last = NaN, still = 0, tries = 0;
    const quit = () => { stop = true; };
    const opts = { passive: true } as const;
    for (const ev of ["wheel", "touchstart", "keydown", "mousedown"]) window.addEventListener(ev, quit, opts);
    const timer = window.setInterval(() => {
      const el = document.getElementById(id);
      if (el) {
        const top = el.getBoundingClientRect().top + window.scrollY;
        still = top === last ? still + 1 : 0;
        last = top;
        if (!stop) el.scrollIntoView({ block: "start" });
      }
      if (stop || still >= 4 || ++tries > 40) {
        window.clearInterval(timer);
        for (const ev of ["wheel", "touchstart", "keydown", "mousedown"]) window.removeEventListener(ev, quit);
      }
    }, 150);
    return () => { window.clearInterval(timer); for (const ev of ["wheel", "touchstart", "keydown", "mousedown"]) window.removeEventListener(ev, quit); };
  }, []);
}
