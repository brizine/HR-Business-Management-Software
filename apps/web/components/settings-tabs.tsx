"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { useAuth } from "@/lib/auth";
import { useIntegrationSections } from "@/lib/integration-sections";
import { LIST_TABS, useListSections } from "@/lib/lists-sections";
import { useCanSeeDefaults } from "@/lib/defaults-access";
import { Icon } from "./icons";

/**
 * Settings is a page of buttons, one for each part (My Info, Company Defaults, Integrations, …). Opening a part
 * replaces that row with the part's own buttons: its pages (Lists & Fields), or the sections down its page (Company
 * Defaults, Integrations), with All Settings first to go back.
 */

/** One of a page's own buttons: another page (`href`), or a section further down this one (`target`, its id). */
export type SettingsItem = { label: string; href?: string; target?: string; show?: boolean; badge?: number; dim?: boolean; title?: string };

/** The parts of Settings this person can open, in order, with a line about each. */
export function useSettingsParts() {
  const { me, can } = useAuth();
  const integrations = useIntegrationSections();
  const lists = useListSections();
  const canDefaults = useCanSeeDefaults();
  const firstList = LIST_TABS.find((t) => lists[t.key]);
  return [
    { href: "/settings/profile", label: "My Info", about: "Your phone, birthday, home address and emergency contact.", show: true },
    { href: "/settings/security", label: "Security", about: "Two-factor sign-in, your password and the devices you're signed in on.", show: true },
    { href: "/settings/notifications", label: "Notifications", about: "What reaches you, and how: phone, email or text.", show: true },
    { href: "/settings/company-info", label: "Company Info", about: "Name, logo, address, contact details and time zone, and tools to try things out.", show: true },
    { href: "/settings/previsit", label: "Pre visit notifications", about: "When customers who asked hear about tomorrow's work (the evening before), and quiet hours.", show: canDefaults },
    { href: "/settings/defaults", label: "Company Defaults", about: "How Crewdesk works for your company: billing, late fees, estimates, scheduling, customer messages and more.", show: canDefaults },
    { href: "/settings/company", label: "Layout Editor", about: "Arrange the boxes and fields on each page.", show: can("owner", "company") },
    { href: "/settings/permissions", label: "Permissions", about: "Who can do what, person by person, and what each role gets.", show: me?.user.role === "owner" || !!me?.access?.managesPermissions },
    { href: firstList?.href ?? "/settings/lists", label: "Lists & Fields", about: "Drop-down lists, tags, Map Codes and custom fields.", show: !!firstList },
    { href: "/settings/backups", label: "Backups", about: "Last night's backup, its copies in two clouds, test restores and the history.", show: can("admin", "customers") },
    { href: "/settings/recycle-bin", label: "Recycle Bin", about: "What has been deleted, by anyone: put it back, or delete it for good.", show: me?.user.role === "owner" },
    { href: "/settings/integrations", label: "Integrations", about: "Accounting, online payments, texting, email replies, Claude and the API.", show: Object.values(integrations).some(Boolean) },
  ].filter((p) => p.show);
}

/** The Settings page itself: a button for each part. */
export function SettingsMenu() {
  const parts = useSettingsParts();
  return (
    <nav className="settings-home" aria-label="Settings" data-lkeep>
      {parts.map((p) => (
        <Link key={p.label} href={p.href} className="card settings-home-item">
          <strong>{p.label}</strong>
          <span className="muted">{p.about}</span>
        </Link>
      ))}
    </nav>
  );
}

/** The parts of Lists & Fields this person can use, as the row's buttons on each of its pages. */
export function useListsItems(): SettingsItem[] {
  const show = useListSections();
  return LIST_TABS.filter((t) => show[t.key]).map((t) => ({ label: t.label, href: t.href }));
}

/** How far down the screen the top bar and this row reach (both stay put as the page scrolls). */
function underRow() {
  const bar = document.querySelector<HTMLElement>(".topbar")?.offsetHeight ?? 56;
  return bar + (document.querySelector<HTMLElement>(".settings-sub")?.offsetHeight ?? 50);
}
/** Scrolls a section to just under the top bar and this row. */
function jumpTo(id: string) {
  const el = document.getElementById(id);
  if (!el) return;
  window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - underRow() - 8, behavior: "smooth" });
  try { window.history.replaceState(null, "", `#${id}`); } catch { /* not allowed: nothing to do */ }
}

/** Which of the sections is on screen now (the last one whose top has reached the row), and which are on the page at all. */
function useSections(targets: string[]) {
  const key = targets.join("|");
  const [present, setPresent] = useState<string[]>([]);
  const [active, setActive] = useState<string | null>(null);
  useEffect(() => {
    const ids = key ? key.split("|") : [];
    if (!ids.length) return;
    let frame = 0;
    const look = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const here = ids.filter((id) => document.getElementById(id));
        setPresent((was) => (was.join("|") === here.join("|") ? was : here));
        let on: string | null = here[0] ?? null;
        const line = underRow() + 24;
        for (const id of here) if (document.getElementById(id)!.getBoundingClientRect().top <= line) on = id;
        // At the very bottom, the last section is the one being read.
        if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4 && here.length) on = here[here.length - 1];
        setActive(on);
      });
    };
    look();
    // Sections appear as the page loads (and some only for some people), so look again when the page changes.
    const watch = new MutationObserver(look);
    watch.observe(document.body, { childList: true, subtree: true });
    window.addEventListener("scroll", look, { passive: true });
    window.addEventListener("resize", look);
    return () => { cancelAnimationFrame(frame); watch.disconnect(); window.removeEventListener("scroll", look); window.removeEventListener("resize", look); };
  }, [key]);
  return { present, active };
}

/** On a settings page: All Settings, then this page's own buttons. */
export function SettingsTabs({ items = [] }: { items?: SettingsItem[] }) {
  const path = usePathname();
  const shown = items.filter((i) => i.show !== false);
  const { present, active } = useSections(shown.filter((i) => i.target).map((i) => i.target!));
  const visible = shown.filter((i) => !i.target || present.includes(i.target));
  return (
    <nav className="settings-tabs settings-sub no-print" aria-label="This page">
      <Link href="/settings" className="btn settings-all" title="Back to all of Settings"><Icon name="settings" size={15} /> All Settings</Link>
      {visible.length > 0 && <span className="settings-sub-line" aria-hidden="true" />}
      {visible.map((i) => {
        const on = i.href ? path === i.href : active === i.target;
        const cls = i.dim ? "settings-dim" : undefined;
        const inner = <>{i.label}{!!i.badge && <span className="settings-badge" title={i.title}>{i.badge}</span>}</>;
        return i.href
          ? <Link key={i.label} href={i.href} className={cls} aria-current={on ? "page" : undefined}>{inner}</Link>
          : <a key={i.label} href={`#${i.target}`} className={cls} aria-current={on ? "location" : undefined} onClick={(e) => { e.preventDefault(); jumpTo(i.target!); }}>{inner}</a>;
      })}
    </nav>
  );
}
