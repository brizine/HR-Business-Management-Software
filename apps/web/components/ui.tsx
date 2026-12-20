"use client";
import { useEffect, type ReactNode } from "react";
import { nameCurrent } from "@/lib/trail";
import type { LabelMenu } from "@crewdesk/shared";
import { useMenuData } from "@/lib/menus";
import { BackArrow } from "./back-arrow";

/**
 * A page's title, with the back arrow before it. `back` is where the arrow goes on a page opened fresh
 * (it goes back to the page you came from otherwise); left out, it's the page one step up the address.
 * `back={false}` leaves the arrow off.
 */
export function PageHead({ title, sub, children, before, beside, back, titleLink }: {
  title: string; sub?: ReactNode; children?: ReactNode; before?: ReactNode; back?: string | false;
  /** Controls right beside the title (the dispatch board's view picker and day), left of the page's buttons. */
  beside?: ReactNode;
  /** The title as a link opening in a new window (a property's street opens Google Maps), with its tip. */
  titleLink?: { href: string; tip: string };
}) {
  // Names this page in the breadcrumb trail.
  useEffect(() => { nameCurrent(window.location.pathname, title); }, [title]);
  return (
    <div className="pagehead">
      <div className="pagehead-title">
        {back !== false && <BackArrow to={back} />}
        {before}
        <div>
          <h1>{titleLink ? <a className="h1-link" href={titleLink.href} target="_blank" rel="noopener noreferrer" title={titleLink.tip}>{title}</a> : title}</h1>
          {sub && <div className="muted">{sub}</div>}
        </div>
        {beside && <div className="pagehead-beside">{beside}</div>}
      </div>
      <div className="row">{children}</div>
    </div>
  );
}

export function Stat({ label, value, tone }: { label: string; value: ReactNode; tone?: "ok" | "warn" | "bad" }) {
  const color = tone ? `var(--${tone})` : undefined;
  return (
    <div className="stat">
      <div className="v" style={{ color }}>{value}</div>
      <div className="l">{label}</div>
    </div>
  );
}

const TONES: Record<string, string> = {
  active: "ok", approved: "ok", completed: "ok", ok: "ok", hired: "ok", open: "ok", passed: "ok",
  pending: "warn", onboarding: "warn", due_soon: "warn", in_progress: "warn", waiting_parts: "warn",
  in_shop: "warn", medium: "warn", interview: "warn", offer: "warn", draft: "warn",
  denied: "bad", overdue: "bad", locked: "bad", inactive: "bad", terminated: "bad", out_of_service: "bad", critical: "bad", high: "bad",
  rejected: "bad", failed: "bad", cancelled: "bad",
  lead: "solid", // someone who isn't a customer yet: solid blue, so it stands out (see the colour key in the help guide)
};

/** A status pill. With `menu`, it reads the way the owner worded that choice (Edit drop-down menus); `text` sets the words outright. */
export function Badge({ value, menu, text }: { value: string | null | undefined; menu?: LabelMenu; text?: string }) {
  const { label } = useMenuData();
  if (!value) return null;
  return <span className={`badge ${TONES[value] ?? ""}`}>{text ?? (menu ? label(menu, value) : value.replace(/_/g, " "))}</span>;
}

export function ErrorBox({ error }: { error: string | null | undefined }) {
  return error ? <div className="error">{error}</div> : null;
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}

/** Reads a <form> into a plain object; numeric inputs become numbers, empty strings are dropped. */
export function formValues(form: HTMLFormElement): Record<string, any> {
  const out: Record<string, any> = {};
  for (const el of Array.from(form.elements) as HTMLInputElement[]) {
    if (!el.name) continue;
    if (el.type === "checkbox") out[el.name] = el.checked;
    else if (el.value === "") continue;
    else if (el.type === "number") out[el.name] = Number(el.value);
    else out[el.name] = el.value;
  }
  return out;
}
