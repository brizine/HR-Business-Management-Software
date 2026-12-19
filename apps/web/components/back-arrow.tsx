"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { pageAbove, useCanGoBack } from "@/lib/back";

/**
 * The ← button before a page's title. It goes back to the page you came from, as the browser's back
 * button does: pressed three times, it goes three pages back. On a page opened fresh it goes to the page
 * above (`to`, or one step up the address) in place of this one, not as a new step: a new step would put
 * this page behind the one above, and its ← would bring you straight back here. A page from the menu
 * opened fresh has nowhere to go back to, so it shows no arrow. `className` is the button's look: a page's
 * usual button unless a toolbar has its own.
 */
export function BackArrow({ to, className = "btn" }: { to?: string | null; className?: string }) {
  const path = usePathname() ?? "";
  const router = useRouter();
  const canGoBack = useCanGoBack();
  const up = to === undefined ? pageAbove(path) : to;
  const cls = `${className} no-print rp-noprint back-arrow`;
  if (canGoBack) {
    return <button type="button" className={cls} aria-label="Back" title="Back to the page you were on" onClick={() => router.back()}>←</button>;
  }
  if (!up) return null;
  return <Link className={cls} href={up} replace aria-label="Back" title="Back">←</Link>;
}
