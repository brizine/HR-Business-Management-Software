"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { LIST_TABS, useListSections } from "@/lib/lists-sections";

/** The parts of Settings → Lists & Fields, under the settings tabs: each shown to those who can use it. */
export function ListsTabs() {
  const path = usePathname();
  const show = useListSections();
  const tabs = LIST_TABS.filter((t) => show[t.key]);
  if (tabs.length < 2) return null;
  return (
    <nav className="lists-tabs" aria-label="Lists & Fields">
      {tabs.map((t) => <Link key={t.key} href={t.href} className={`btn sm ${path === t.href ? "primary" : ""}`} aria-current={path === t.href ? "page" : undefined}>{t.label}</Link>)}
    </nav>
  );
}
