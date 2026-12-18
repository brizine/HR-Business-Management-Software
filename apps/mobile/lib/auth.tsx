import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { hasRole, roleInArea, type AreaLevels, type PermissionArea, type Role } from "@crewdesk/shared";
import { api, loadToken, saveToken, setSessionEndedHandler } from "./api";
import { registerForPush, unregisterForPush } from "./push";
import { saveLastCompany } from "./last-company";
import { clearSignInNotice, leaveTablet, markActive } from "./app-lock";
import { forgetClock } from "./clock";
import { landAfterSignIn } from "./landing";

interface Me {
  user: { id: string; firstName: string; lastName: string; email: string; role: Role; employmentType?: string };
  company: { id: string; name: string; hasLogo?: boolean; logoUpdatedAt?: string | null; /** The test company (sample customers), reached from More. */ isTest?: boolean };
  /** Access by area from the Permissions page (levels that differ from their role). */
  access?: { areas: AreaLevels; managesPermissions: boolean; /** Customers & billing managers, and people picked to answer texts. */ texting?: boolean; /** May open the original Spray Mix Calculator (owners always; Permissions page tick). */ sprayOriginal?: boolean };
}

export type SignInStep = { kind: "done" } | { kind: "code"; mfaToken: string; method: "app" | "email"; emailHint: string } | { kind: "setup"; setupToken: string };

interface AuthCtx {
  me: Me | null;
  ready: boolean;
  /** Returns the next step when two-factor is needed; otherwise signs in. */
  signIn: (email: string, password: string) => Promise<SignInStep>;
  /** Finishes signing in with a session token from the two-factor steps, or after switching to or from the test company. */
  completeSignIn: (token: string, o?: { switching?: boolean }) => Promise<void>;
  /** `notice` is shown on the sign-in screen (a truck tablet sending someone back to it says why). */
  signOut: (notice?: string) => Promise<void>;
  /** At least `min` — in `area` if given, which counts any level set on the Permissions page. */
  can: (min: Role, area?: PermissionArea) => boolean;
}

const Ctx = createContext<AuthCtx>(null as never);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        if (await loadToken()) { setMe(await api<Me>("/auth/me")); landAfterSignIn(); }
      } catch {
        await saveToken(null);
      } finally {
        setReady(true);
      }
    })();
  }, []);

  // Remember the company (name and logo) for the sign-in screen; it stays after signing out.
  useEffect(() => {
    if (me?.company) saveLastCompany({ id: me.company.id, name: me.company.name, hasLogo: !!me.company.hasLogo, logoUpdatedAt: me.company.logoUpdatedAt ?? null });
  }, [me?.company.id, me?.company.name, me?.company.hasLogo, me?.company.logoUpdatedAt]); // eslint-disable-line react-hooks/exhaustive-deps

  // Register this device for push whenever someone is signed in.
  useEffect(() => {
    if (me) registerForPush().catch((e) => console.warn("Push registration failed", e));
  }, [me?.user.id]);

  const signIn = async (email: string, password: string): Promise<SignInStep> => {
    const res = await api("/auth/login", { body: { email, password } });
    if (res.mfaRequired) return { kind: "code", mfaToken: res.mfaToken, method: res.method ?? "app", emailHint: res.emailHint ?? "your email" };
    if (res.mfaSetupRequired) return { kind: "setup", setupToken: res.setupToken };
    await completeSignIn(res.token);
    return { kind: "done" };
  };
  const completeSignIn = async (sessionToken: string, o: { switching?: boolean } = {}) => {
    // A truck tablet's lock time counts from signing in.
    markActive();
    clearSignInNotice();
    // Into or out of the test company: a different person there, so their own clock.
    if (o.switching) forgetClock();
    else landAfterSignIn();
    await saveToken(sessionToken);
    setMe(await api<Me>("/auth/me"));
  };

  // If the server ends the session (signed out everywhere, password changed), drop back to sign-in.
  useEffect(() => {
    setSessionEndedHandler(() => {
      saveToken(null);
      leaveTablet();
      forgetClock();
      setMe(null);
    });
    return () => setSessionEndedHandler(null);
  }, []);
  const signOut = async (notice?: string) => {
    await unregisterForPush();
    await saveToken(null);
    // (Used straight as a button's onPress too, so only a real message counts.)
    await leaveTablet(typeof notice === "string" ? notice : undefined);
    forgetClock();
    setMe(null);
  };

  return (
    <Ctx.Provider value={{ me, ready, signIn, completeSignIn, signOut, can: (min, area) => !!me && hasRole(roleInArea(me.user.role, me.access?.areas, area), min) }}>
      {children}
    </Ctx.Provider>
  );
}

export const useAuth = () => useContext(Ctx);
