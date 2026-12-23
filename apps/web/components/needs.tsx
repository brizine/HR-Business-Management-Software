"use client";
import type { ReactNode } from "react";
import { PERMISSION_AREAS, type PermissionArea, type Role } from "@crewdesk/shared";
import { useAuth } from "@/lib/auth";
import { PageHead } from "./ui";

/**
 * A page that belongs to one part of Crewdesk, opened by someone without that access (its address typed, or an old
 * bookmark): it says so, and asks the server for nothing. The server refuses the data either way; without this the
 * page drew its form with nothing behind it, or nothing at all, and didn't say why.
 * `children` are only made once the access is known, so none of their requests go out before then.
 */
export function Needs({ area, level = "manager", title, children }: {
  area: PermissionArea; level?: Role;
  /** The page's own title, kept over the message so it's clear which page this is. */
  title: string; children: ReactNode;
}) {
  const { me, ready, can } = useAuth();
  if (!ready || !me) return null;
  if (can(level, area)) return <>{children}</>;
  const name = PERMISSION_AREAS.find((a) => a.key === area)?.label ?? area;
  return (
    <>
      <PageHead title={title} />
      <div className="empty" role="alert" data-no-access>
        You don&apos;t have access to this page. It needs {name} access ({level} or above). Ask an owner or admin if you need it.
      </div>
    </>
  );
}
