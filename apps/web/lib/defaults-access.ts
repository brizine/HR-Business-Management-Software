"use client";
import { COMPANY_DEFAULTS } from "@crewdesk/shared";
import { useAuth } from "@/lib/auth";

/** Whether this person can see Settings → Company Defaults: a manager (or more) in the area of at least one setting. */
export function useCanSeeDefaults() {
  const { can } = useAuth();
  return COMPANY_DEFAULTS.some((s) => can("manager", s.area));
}
