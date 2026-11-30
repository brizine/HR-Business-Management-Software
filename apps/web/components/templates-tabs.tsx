"use client";
import Link from "next/link";

/**
 * Resources → Templates' tabs. Email Templates, Sent / History, Text Templates and Defaults are on the Templates page;
 * Estimate Templates and Estimate Layouts are their own pages under it, showing the same tabs.
 */
export const TEMPLATE_TABS = [
  { key: "email", label: "Email Templates", href: "/templates?tab=email" },
  { key: "history", label: "Sent / History", href: "/templates?tab=history" },
  { key: "text", label: "Text Templates", href: "/templates?tab=text" },
  { key: "estimates", label: "Estimate Templates", href: "/estimate-templates" },
  { key: "layouts", label: "Estimate Layouts", href: "/estimate-layouts" },
  { key: "defaults", label: "Defaults", href: "/templates?tab=defaults" },
] as const;
export type TemplatesTab = (typeof TEMPLATE_TABS)[number]["key"];

/** `onPick` runs first; returning false keeps the page where it is (unsaved changes kept, or a tab opened in place). */
export function TemplatesTabs({ current, onPick }: { current: TemplatesTab; onPick?: (key: TemplatesTab) => boolean }) {
  return (
    <nav className="hwd-tabs" aria-label="Templates">
      {TEMPLATE_TABS.map((t) => (
        <Link key={t.key} href={t.href} aria-current={current === t.key ? "page" : undefined} className={current === t.key ? "active" : ""}
          onClick={(e) => { if (onPick && !onPick(t.key)) e.preventDefault(); }}>
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
