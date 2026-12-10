"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { ApiError, api } from "@/lib/api";
import { useAction } from "@/lib/hooks";
import { ErrorBox } from "@/components/ui";

/**
 * The Allow page: Claude (or Claude Code) asks to connect to Crewdesk as the person signed in. They see
 * who's asking, that it acts as them, what it can look up and (if allowed) change with their OK, and Allow or Deny. Not signed in:
 * sign in first and come straight back here.
 */

type Request = { app: { name: string; host: string }; person: string; company: { name: string; test: boolean }; allowed: boolean; server: string; canSee: string[]; canChange: string[]; canSend?: string[] };

function Connect() {
  const params = useSearchParams();
  const router = useRouter();
  const query = params.toString();
  const [req, setReq] = useState<Request | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const act = useAction();
  useEffect(() => {
    api<Request>(`/oauth/request?${query}`).then(setReq).catch((e) => {
      if (e instanceof ApiError && e.status === 401) router.replace(`/login?next=${encodeURIComponent(`/connect?${query}`)}`);
      else setProblem(e.message);
    });
  }, [query, router]);
  const answer = (path: "approve" | "deny") => act.run(async () => {
    const r = await api<{ redirect: string }>(`/oauth/${path}`, { method: "POST", body: Object.fromEntries(params.entries()) });
    window.location.assign(r.redirect);
  });
  return (
    <div className="authwrap">
      <div className="card authcard stack connect-card">
        {problem ? (
          <>
            <h1>Couldn&apos;t connect</h1>
            <p>{problem}</p>
            <p className="muted">Try removing the Crewdesk connector in Claude and adding it again.</p>
          </>
        ) : !req ? <p className="muted">Checking…</p> : (
          <>
            <h1>{req.app.name} wants to connect to Crewdesk</h1>
            <p className="muted" style={{ margin: 0 }}>
              Signed in as <strong>{req.person}</strong> at <strong>{req.company.name}</strong>. Not you? <Link href={`/login?next=${encodeURIComponent(`/connect?${query}`)}`}>Sign in as someone else</Link>.
            </p>
            {req.company.test && (
              <div className="connect-test" role="note">
                <strong>This is your test company.</strong> {req.app.name} would see its sample customers and test data, not your real ones.
                <div className="row" style={{ marginTop: 8 }}>
                  <button type="button" className="btn sm primary" disabled={act.busy} onClick={() => act.run(async () => { await api("/auth/test-company/back", { method: "POST" }); window.location.reload(); })}>
                    Switch to the real company
                  </button>
                  <span className="muted" style={{ fontSize: 13 }}>or Allow below to connect the test company.</span>
                </div>
              </div>
            )}
            {req.allowed ? (
              <>
                <p style={{ margin: 0 }}>
                  {req.app.name} will act as you in <strong>{req.company.name}</strong>: it sees only what you can see there.
                  {req.canSend?.length ? " It can also make changes and send to your customers, but only after showing you each one (and exactly what goes, to whom) and you saying yes."
                    : req.canChange.length ? " It can also make changes, but only after showing you each one and you saying yes." : " It can only look things up, not change anything."}
                </p>
                {req.canSee.length > 0 && (
                  <div>
                    <div className="muted" style={{ fontSize: 13 }}>It will be able to look up:</div>
                    <ul className="connect-list">{req.canSee.map((t) => <li key={t}>{t}</li>)}</ul>
                  </div>
                )}
                {req.canChange.length > 0 && (
                  <div>
                    <div className="muted" style={{ fontSize: 13 }}>And, each time you confirm:</div>
                    <ul className="connect-list">{req.canChange.map((t) => <li key={t}>{t}</li>)}</ul>
                  </div>
                )}
                {(req.canSend?.length ?? 0) > 0 && (
                  <div>
                    <div className="muted" style={{ fontSize: 13 }}>And send to a customer, one at a time, each time you confirm:</div>
                    <ul className="connect-list">{req.canSend!.map((t) => <li key={t}>{t}</li>)}</ul>
                  </div>
                )}
                <p className="muted" style={{ margin: 0, fontSize: 13 }}>
                  Everything it looks up, changes or sends is logged under Settings → Integrations → Claude, where you can disconnect it at any time. You&apos;ll go back to {req.app.host === "this computer" ? "Claude Code on this computer" : req.app.host}.
                </p>
                <ErrorBox error={act.error} />
                <div className="row">
                  <button type="button" className="btn primary" disabled={act.busy} onClick={() => answer("approve")}>Allow</button>
                  <button type="button" className="btn" disabled={act.busy} onClick={() => answer("deny")}>Deny</button>
                </div>
              </>
            ) : (
              <>
                <p style={{ margin: 0 }}>Your Crewdesk access doesn&apos;t include Claude yet. Ask the owner to turn on <strong>Claude</strong> for you on Settings → Permissions, then try again.</p>
                <ErrorBox error={act.error} />
                <div className="row"><button type="button" className="btn" disabled={act.busy} onClick={() => answer("deny")}>Go back to {req.app.name}</button></div>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}

export default function ConnectPage() {
  return <Suspense><Connect /></Suspense>;
}
