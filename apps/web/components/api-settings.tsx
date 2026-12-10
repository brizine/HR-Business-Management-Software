"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { API_SCOPES, WEBHOOK_EVENTS, type ApiScope, type WebhookEvent } from "@crewdesk/shared";
import { api, fmtDateTime } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useAction, useApi } from "@/lib/hooks";
import { Empty, ErrorBox } from "@/components/ui";

/**
 * Settings → Integrations → API (admins): keys for other software (shown once; each acts as you, within what it may
 * do), webhooks (where Crewdesk sends events, with a signing secret shown once), each webhook's
 * deliveries, and every change made with a key. The reference is at /developers.
 */

type Key = { id: string; name: string; prefix: string; scopes: ApiScope[]; actsAs: string; createdAt: string; expiresAt: string | null; lastUsedAt: string | null; revokedAt: string | null; live: boolean };
type Hook = { id: string; url: string; description: string | null; events: WebhookEvent[]; active: boolean; createdAt: string; lastDeliveryAt: string | null; lastStatus: number | null; failingSince: string | null; madeBy: string };
type Delivery = { id: string; eventType: string; status: string; attempts: number; lastStatus: number | null; lastError: string | null; createdAt: string; deliveredAt: string | null; nextAttemptAt: string };
type Activity = { id: string; at: string; key: string; method: string; path: string; status: number };

const scopeLabel = (k: string) => API_SCOPES.find((s) => s.key === k)?.label ?? k;

function Secret({ title, value, note, onDone }: { title: string; value: string; note: string; onDone: () => void }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="api-secret" role="alert">
      <strong>{title}</strong>
      <p style={{ margin: "4px 0 8px" }}>{note}</p>
      <div className="row">
        <code>{value}</code>
        <button type="button" className="btn sm" onClick={async () => { await navigator.clipboard.writeText(value).catch(() => {}); setCopied(true); }}>{copied ? "Copied" : "Copy"}</button>
        <button type="button" className="btn sm" onClick={onDone}>I&apos;ve saved it</button>
      </div>
    </div>
  );
}

function Picks<T extends string>({ items, chosen, onChange, legend }: { items: readonly { key: T; label: string }[]; chosen: T[]; onChange: (v: T[]) => void; legend: string }) {
  return (
    <fieldset className="api-picks">
      <legend>{legend}</legend>
      {items.map((i) => (
        <label key={i.key} className="check">
          <input type="checkbox" checked={chosen.includes(i.key)} onChange={(e) => onChange(e.target.checked ? [...chosen, i.key] : chosen.filter((x) => x !== i.key))} />
          <span><code>{i.key}</code> {i.label}</span>
        </label>
      ))}
    </fieldset>
  );
}

function Keys() {
  const keys = useApi<Key[]>("/developer/keys");
  const act = useAction();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [scopes, setScopes] = useState<ApiScope[]>(["customers:read"]);
  const [expires, setExpires] = useState("");
  const [made, setMade] = useState<string | null>(null);
  const create = () => act.run(async () => {
    const r = await api<{ key: string }>("/developer/keys", { method: "POST", body: { name, scopes, expiresInDays: expires ? Number(expires) : null } });
    setMade(r.key); setAdding(false); setName(""); setScopes(["customers:read"]); setExpires("");
    await keys.reload();
  });
  const revoke = (k: Key) => act.run(async () => {
    if (!window.confirm(`Revoke "${k.name}"? Anything using it stops working right away.`)) return;
    await api(`/developer/keys/${k.id}`, { method: "DELETE" });
    await keys.reload();
  });
  return (
    <div className="card stack">
      <div className="row" style={{ justifyContent: "space-between" }}>
        <h2 style={{ margin: 0 }}>API keys</h2>
        {!adding && <button type="button" className="btn primary" onClick={() => { setAdding(true); setMade(null); }}>New key</button>}
      </div>
      <p className="muted" style={{ margin: 0, fontSize: 13 }}>A key lets other software use Crewdesk as you, but only for what you tick. Give each program its own key, so you can revoke one without the others.</p>
      {made && <Secret title="Your new key" value={made} note="Copy it into the other program now. For your safety Crewdesk keeps only a fingerprint of it, so it can't be shown again." onDone={() => setMade(null)} />}
      {adding && (
        <form className="stack api-form" onSubmit={(e) => { e.preventDefault(); create(); }}>
          <label>Name<input value={name} onChange={(e) => setName(e.target.value)} placeholder="Zapier, our website…" maxLength={80} required /></label>
          <Picks legend="What it may do" items={API_SCOPES} chosen={scopes} onChange={setScopes} />
          <label style={{ maxWidth: 240 }}>Stops working
            <select value={expires} onChange={(e) => setExpires(e.target.value)}>
              <option value="">Never (until revoked)</option>
              <option value="30">In 30 days</option>
              <option value="90">In 90 days</option>
              <option value="365">In a year</option>
            </select>
          </label>
          <ErrorBox error={act.error} />
          <div className="row">
            <button type="submit" className="btn primary" disabled={act.busy || !name.trim() || !scopes.length}>Make the key</button>
            <button type="button" className="btn" onClick={() => setAdding(false)}>Cancel</button>
          </div>
        </form>
      )}
      <ErrorBox error={keys.error ?? (!adding ? act.error : null)} />
      {keys.data && (keys.data.length ? (
        <div className="api-scroll">
          <table>
            <thead><tr><th>Name</th><th>Key</th><th>May</th><th>Acts as</th><th>Last used</th><th>Stops</th><th /></tr></thead>
            <tbody>
              {keys.data.map((k) => (
                <tr key={k.id} className={k.live ? undefined : "api-dead"}>
                  <td>{k.name}<div className="muted" style={{ fontSize: 12 }}>Made {fmtDateTime(k.createdAt)}</div></td>
                  <td><code>{k.prefix}…</code></td>
                  <td>{k.scopes.map((s) => <div key={s} title={scopeLabel(s)}><code>{s}</code></div>)}</td>
                  <td>{k.actsAs}</td>
                  <td>{k.lastUsedAt ? fmtDateTime(k.lastUsedAt) : "Not yet"}</td>
                  <td>{k.revokedAt ? `Revoked ${fmtDateTime(k.revokedAt)}` : k.expiresAt ? (k.live ? fmtDateTime(k.expiresAt) : `Expired ${fmtDateTime(k.expiresAt)}`) : "Never"}</td>
                  <td>{k.live && <button type="button" className="btn sm danger" disabled={act.busy} onClick={() => revoke(k)}>Revoke</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <Empty>No keys yet.</Empty>)}
    </div>
  );
}

function Deliveries({ hookId }: { hookId: string }) {
  const list = useApi<Delivery[]>(`/developer/webhooks/${hookId}/deliveries`);
  const act = useAction();
  const retry = (d: Delivery) => act.run(async () => { await api(`/developer/deliveries/${d.id}/retry`, { method: "POST" }); await list.reload(); });
  if (!list.data) return <ErrorBox error={list.error} />;
  if (!list.data.length) return <p className="muted" style={{ margin: 0 }}>Nothing sent yet.</p>;
  return (
    <>
      <ErrorBox error={act.error} />
      <table className="api-deliveries">
        <thead><tr><th>Event</th><th>When</th><th>How it went</th><th>Tries</th><th /></tr></thead>
        <tbody>
          {list.data.map((d) => (
            <tr key={d.id}>
              <td><code>{d.eventType}</code></td>
              <td>{fmtDateTime(d.createdAt)}</td>
              <td className={d.status === "delivered" ? "api-ok" : "api-bad"}>
                {d.status === "delivered" ? `Delivered (${d.lastStatus})` : d.status === "failed" ? `Gave up: ${d.lastError ?? ""}` : d.attempts ? `${d.lastError ?? "Failed"}; trying again ${fmtDateTime(d.nextAttemptAt)}` : "Waiting to send"}
              </td>
              <td>{d.attempts}</td>
              <td>{d.status !== "delivered" && <button type="button" className="btn sm" disabled={act.busy} onClick={() => retry(d)}>Try now</button>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

function Webhooks() {
  const hooks = useApi<Hook[]>("/developer/webhooks");
  const act = useAction();
  const [adding, setAdding] = useState(false);
  const [url, setUrl] = useState("");
  const [description, setDescription] = useState("");
  const [events, setEvents] = useState<WebhookEvent[]>(["customer.created"]);
  const [secret, setSecret] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [tested, setTested] = useState<Record<string, string>>({});
  const create = () => act.run(async () => {
    const r = await api<{ id: string; secret: string }>("/developer/webhooks", { method: "POST", body: { url, events, description: description || undefined } });
    setSecret(r.secret); setAdding(false); setUrl(""); setDescription(""); setEvents(["customer.created"]);
    await hooks.reload();
  });
  const test = (h: Hook) => act.run(async () => {
    const r = await api<{ ok: boolean; status: number | null; error: string | null }>(`/developer/webhooks/${h.id}/test`, { method: "POST" });
    setTested({ ...tested, [h.id]: r.ok ? `Test delivered (${r.status})` : `Test failed: ${r.error}` });
    await hooks.reload();
  });
  const toggle = (h: Hook) => act.run(async () => { await api(`/developer/webhooks/${h.id}`, { method: "PUT", body: { active: !h.active } }); await hooks.reload(); });
  const remove = (h: Hook) => act.run(async () => {
    if (!window.confirm(`Delete the webhook to ${h.url}?`)) return;
    await api(`/developer/webhooks/${h.id}`, { method: "DELETE" });
    await hooks.reload();
  });
  return (
    <div className="card stack">
      <div className="row" style={{ justifyContent: "space-between" }}>
        <h2 style={{ margin: 0 }}>Webhooks</h2>
        {!adding && <button type="button" className="btn primary" onClick={() => { setAdding(true); setSecret(null); }}>Add webhook</button>}
      </div>
      <p className="muted" style={{ margin: 0, fontSize: 13 }}>
        Crewdesk tells another program the moment something happens (a customer added, an invoice paid…) by posting to its address. Zapier and similar tools add their own
        webhooks with a key, so you usually don&apos;t add those here. Each delivery is signed with the webhook&apos;s secret (see <Link href="/developers#webhooks">the reference</Link>).
      </p>
      {secret && <Secret title="Signing secret" value={secret} note="The receiving program uses this to check each delivery really came from Crewdesk. It can't be shown again." onDone={() => setSecret(null)} />}
      {adding && (
        <form className="stack api-form" onSubmit={(e) => { e.preventDefault(); create(); }}>
          <label>Address (https)<input type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://example.com/crewdesk" required /></label>
          <label>What it&apos;s for<input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Our accounting sync" maxLength={200} /></label>
          <Picks legend="Send these events" items={WEBHOOK_EVENTS} chosen={events} onChange={setEvents} />
          <ErrorBox error={act.error} />
          <div className="row">
            <button type="submit" className="btn primary" disabled={act.busy || !url || !events.length}>Add webhook</button>
            <button type="button" className="btn" onClick={() => setAdding(false)}>Cancel</button>
          </div>
        </form>
      )}
      <ErrorBox error={hooks.error ?? (!adding ? act.error : null)} />
      {hooks.data && (hooks.data.length ? (
        <div className="stack">
          {hooks.data.map((h) => (
            <div key={h.id} className={`api-hook${h.active ? "" : " off"}`}>
              <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-start" }}>
                <div>
                  <code className="api-url">{h.url}</code>
                  <div className="muted" style={{ fontSize: 13 }}>
                    {h.description ? `${h.description} · ` : ""}Added by {h.madeBy} {fmtDateTime(h.createdAt)} · {h.active ? (h.failingSince ? <span className="api-bad">Failing since {fmtDateTime(h.failingSince)}</span> : h.lastDeliveryAt ? `Last sent ${fmtDateTime(h.lastDeliveryAt)} (${h.lastStatus ?? "no answer"})` : "Nothing sent yet") : <strong>Turned off</strong>}
                  </div>
                  <div className="api-events">{h.events.map((e) => <code key={e}>{e}</code>)}</div>
                  {tested[h.id] && <div className={tested[h.id].startsWith("Test delivered") ? "api-ok" : "api-bad"} style={{ fontSize: 13 }}>{tested[h.id]}</div>}
                </div>
                <div className="row" style={{ flexWrap: "wrap", justifyContent: "flex-end" }}>
                  <button type="button" className="btn sm" disabled={act.busy} onClick={() => test(h)}>Send a test</button>
                  <button type="button" className="btn sm" onClick={() => setOpen(open === h.id ? null : h.id)}>{open === h.id ? "Hide deliveries" : "Deliveries"}</button>
                  <button type="button" className="btn sm" disabled={act.busy} onClick={() => toggle(h)}>{h.active ? "Turn off" : "Turn on"}</button>
                  <button type="button" className="btn sm danger" disabled={act.busy} onClick={() => remove(h)}>Delete</button>
                </div>
              </div>
              {open === h.id && <div className="api-scroll" style={{ marginTop: 8 }}><Deliveries hookId={h.id} /></div>}
            </div>
          ))}
        </div>
      ) : <Empty>No webhooks yet.</Empty>)}
    </div>
  );
}

function Changes() {
  const log = useApi<Activity[]>("/developer/activity");
  return (
    <div className="card stack">
      <h2 style={{ margin: 0 }}>Changes made with keys</h2>
      <ErrorBox error={log.error} />
      {log.data && (log.data.length ? (
        <div className="api-scroll" style={{ maxHeight: 360 }}>
          <table>
            <thead><tr><th>When</th><th>Key</th><th>Change</th><th>Result</th></tr></thead>
            <tbody>
              {log.data.map((a) => (
                <tr key={a.id}>
                  <td>{fmtDateTime(a.at)}</td><td>{a.key}</td><td><code>{a.method} {a.path}</code></td>
                  <td className={a.status < 400 ? "api-ok" : "api-bad"}>{a.status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <Empty>None yet. Reading doesn&apos;t show here; each key shows when it was last used.</Empty>)}
    </div>
  );
}

/** Settings → Integrations → API: the address, keys, webhooks and what keys changed (admins). */
export function ApiSettings() {
  const { can } = useAuth();
  const [base, setBase] = useState("");
  useEffect(() => { setBase(`${window.location.origin}/api/v1`); }, []);
  return (
    <>
      <p className="muted" style={{ marginTop: 0 }}>Connect other software to Crewdesk: keys to read and add records, and webhooks to hear about changes as they happen.</p>
      {!can("admin") ? <p className="muted">Only admins can manage API keys and webhooks.</p> : (
        <>
          <div className="card stack">
            <p style={{ margin: 0 }}>
              The address for the API is <code>{base}</code>. Everything it can do, with examples, is in the <Link href="/developers">API reference</Link>.
              Claude connects differently, with its own sign-in: see <a href="#claude">Claude</a>, above.
            </p>
          </div>
          <Keys />
          <Webhooks />
          <Changes />
        </>
      )}
    </>
  );
}

