import { useCallback, useEffect, useState } from "react";
import { AppState } from "react-native";
import { api } from "./api";
import { useAuth } from "./auth";

/**
 * How many things are waiting on you on the Tasks screen (shown on the More tab): to-dos due today or overdue, your
 * open repair orders, your onboarding steps and documents to sign. Checked on start, every 5 minutes and when the
 * app comes back to the front.
 */
export function useTaskCount() {
  const { me } = useAuth();
  const [count, setCount] = useState(0);
  const load = useCallback(async () => {
    if (!me) return;
    const [todos, repairs, onboarding, docs] = await Promise.all([
      api<{ due: number }>("/todos/count").catch(() => ({ due: 0 })),
      api<any[]>("/work-orders?status=active&mine=true").catch(() => []),
      api<any[]>("/onboarding/tasks?open=true").catch(() => []),
      api<any[]>("/documents?mine=true").catch(() => []),
    ]);
    setCount(todos.due + repairs.length + onboarding.filter((x) => x.assignee === "employee").length
      + docs.filter((d) => d.requiresSignature && !d.signedAt && d.employeeId === me.user.id).length);
  }, [me]);
  useEffect(() => {
    load();
    const t = setInterval(load, 5 * 60_000);
    const sub = AppState.addEventListener("change", (s) => { if (s === "active") load(); });
    return () => { clearInterval(t); sub.remove(); };
  }, [load]);
  return count;
}
