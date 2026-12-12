"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { useAuth } from "@/lib/auth";
import { Empty } from "@/components/ui";

const TABS: [string, string][] = [
  ["/chemical-tracking", "Records"],
  ["/chemical-tracking/load-sheet", "Load Sheet"],
  ["/chemical-tracking/notices", "Customer Notices"],
  ["/chemical-tracking/weather", "Weather"],
  ["/chemical-tracking/products", "Products"],
  ["/chemical-tracking/mixes", "Mixes"],
  ["/chemical-tracking/methods", "Application Methods"],
  ["/chemical-tracking/services", "Services"],
  ["/chemical-tracking/applicators", "Applicators & License"],
  ["/chemical-tracking/access", "Access"],
];

/**
 * Chemical Tracking (Resources): everything the state records draw on, in one place that only
 * admins and the people they add can open. The Spray Mix Calculator stays the techs' tank tool.
 */
export default function ChemicalTrackingLayout({ children }: { children: ReactNode }) {
  const path = usePathname();
  const { me, ready } = useAuth();
  if (!ready || !me) return null;
  if (!me.access?.chemicalTracking) {
    return <Empty>Chemical Tracking is limited to admins and the people they add. Ask an admin if you need it.</Empty>;
  }
  const active = (href: string) => (href === "/chemical-tracking" ? path === href || path.startsWith("/chemical-tracking/records") : path.startsWith(href));
  return (
    <>
      <nav className="tabs noprint" aria-label="Chemical Tracking" style={{ marginBottom: 16 }}>
        {TABS.map(([href, label]) => <Link key={href} href={href} aria-current={active(href) ? "page" : undefined}>{label}</Link>)}
      </nav>
      {children}
    </>
  );
}
