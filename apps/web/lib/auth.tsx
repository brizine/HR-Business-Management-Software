"use client";
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { hasRole, roleInArea, type AreaLevels, type PermissionArea, type Role } from "@crewdesk/shared";
import { api } from "./api";
import { saveLastCompanyName } from "./last-company";

export interface Me {
  user: { id: string; firstName: string; lastName: string; email: string; role: Role; employmentType?: string };
  company: {
    id: string; name: string; hasLogo?: boolean; logoUpdatedAt?: string | null; isTest?: boolean;
    /** The owner's switch for deleting (Settings → Recycle Bin): on, and when it turns itself off (null: not by itself). */
    deletingOn?: boolean; deletingOffAt?: string | null;
  };
  /** Access by area from the Permissions page (levels that differ from their role). */
  access?: { areas: AreaLevels; managesPermissions: boolean; /** May connect Claude (Permissions page; owners always). */ claude?: boolean; /** And let it make changes they confirm. */ claudeChanges?: boolean; /** And send to customers, each confirmed. */ claudeSends?: boolean; /** May open the original Spray Mix Calculator (owners always; Permissions page tick). */ sprayOriginal?: boolean; /** Admins, and people an admin added to Chemical Tracking. */ chemicalTracking?: boolean; /** Customers & billing managers, and people picked to answer texts. */ texting?: boolean };
}

interface AuthCtx {
  me: Me | null;
  ready: boolean;
  signIn: () => Promise<void>;
  signOut: () => Promise<void>;
  /** Loads who's signed in again, after something about them or the company changed (the deleting switch). */
  reload: () => Promise<void>;
  /** At least `min` — in `area` if given, which counts any level set on the Permissions page. */
  can: (min: Role, area?: PermissionArea) => boolean;
}

const Ctx = createContext<AuthCtx>(null as never);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [ready, setReady] = useState(false);

  const load = useCallback(async () => {
    try {
      setMe(await api<Me>("/auth/me"));
    } catch {
      setMe(null);
    } finally {
      setReady(true);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // Remember the company name for the sign-in page (it stays after signing out).
  useEffect(() => {
    if (me?.company.name) saveLastCompanyName(me.company.name);
  }, [me?.company.name]);

  /** The API has just set the session cookie; load who's signed in. */
  const signIn = async () => {
    await load();
  };
  const signOut = async () => {
    await api("/auth/logout", { method: "POST" }).catch(() => {});
    setMe(null);
  };
  const can = (min: Role, area?: PermissionArea) => !!me && hasRole(roleInArea(me.user.role, me.access?.areas, area), min);

  return <Ctx.Provider value={{ me, ready, signIn, signOut, reload: load, can }}>{children}</Ctx.Provider>;
}

export const useAuth = () => useContext(Ctx);
