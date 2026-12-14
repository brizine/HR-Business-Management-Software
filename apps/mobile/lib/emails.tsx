import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { AppState } from "react-native";
import { api } from "./api";
import { useAuth } from "./auth";

const Ctx = createContext<{ allowed: boolean; unread: number; refresh: () => void }>({ allowed: false, unread: 0, refresh: () => {} });

/**
 * How many customers' emails are unread (the envelope by the chat icon): for Customers & billing managers, the
 * people who see the Emails inbox on the website. Hidden while the company hasn't set up receiving emails.
 */
export function EmailsProvider({ children }: { children: ReactNode }) {
  const { can, me } = useAuth();
  const manager = !!me && can("manager", "customers");
  const [state, setState] = useState({ on: false, unread: 0 });
  const refresh = useCallback(() => {
    if (!manager) return setState({ on: false, unread: 0 });
    api<{ unread: number; on: boolean; any: boolean }>("/email-replies/count").then((r) => setState({ on: r.on || r.any, unread: r.unread }), () => {});
  }, [manager]);
  useEffect(() => {
    refresh();
    const appState = AppState.addEventListener("change", (s) => s === "active" && refresh());
    const timer = setInterval(refresh, 120_000);
    return () => { appState.remove(); clearInterval(timer); };
  }, [refresh]);
  return <Ctx.Provider value={{ allowed: manager && state.on, unread: state.unread, refresh }}>{children}</Ctx.Provider>;
}

export const useEmailsUnread = () => useContext(Ctx);
