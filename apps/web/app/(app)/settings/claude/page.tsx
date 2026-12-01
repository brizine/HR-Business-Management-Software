"use client";
import { useEffect, useState } from "react";
import { api, fmtDateTime } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useAction, useApi } from "@/lib/hooks";
import { Empty, ErrorBox, PageHead } from "@/components/ui";
import { SettingsTabs } from "@/components/settings-tabs";

/**
 * Settings → Claude: how to connect Claude (or Claude Code) to Crewdesk, the connections (yours; everyone's
 * for the owner and permission managers) with Disconnect, and everything Claude looked up or changed.
 */

type Connection = { id: string; app: string; person: string; mine: boolean; connectedAt: string; lastUsedAt: string | null; can: "send" | "change" | "lookup"; reconnect: boolean };
const CAN: Record<Connection["can"], string> = { send: "Looks up, makes changes and sends (each confirmed)", change: "Looks up and makes changes (each confirmed)", lookup: "Looks things up" };
type Activity = { id: string; at: string; person: string; app: string; tool: string; input: Record<string, unknown>; ok: boolean; summary: string | null };

const TOOL_NAMES: Record<string, string> = {
  search_customers: "Searched customers", get_customer: "Looked at a customer", search_properties: "Searched properties", get_property: "Looked at a property",
  get_schedule: "Looked at a day's schedule", get_waiting_list: "Looked at the waiting list", list_invoices: "Listed invoices", list_estimates: "Listed estimates",
  list_payments: "Listed payments", get_kpis: "Looked at the KPI Cockpit", get_kpi_list: "Opened a KPI's list", get_lists: "Looked up tags, services and names",
  add_customer: "Add a customer", add_property: "Add a property", tag_customer: "Tag a customer", add_note: "Add a note", create_work_order: "Create a work order",
  schedule_work_order: "Schedule a work order", add_tech_note: "Note for the tech", draft_estimate: "Draft an estimate", draft_invoices: "Draft invoices",
  send_estimate: "Send an estimate", send_invoice: "Send an invoice", text_customer: "Text a customer", email_customer: "Email a customer",
};
const asked = (input: Record<string, unknown>) => Object.entries(input).filter(([k, v]) => k !== "confirm" && v !== "" && v != null)
  .map(([k, v]) => `${k.replace(/_/g, " ")}: ${typeof v === "object" ? JSON.stringify(v).replace(/[{}"[\]]/g, "").replace(/,/g, ", ").replace(/:/g, ": ") : String(v)}`).join(", ");

function Copy({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <span className="claude-copy">
      <code>{text}</code>
      <button type="button" className="btn sm" onClick={async () => { await navigator.clipboard.writeText(text).catch(() => {}); setDone(true); setTimeout(() => setDone(false), 1500); }}>{done ? "Copied" : "Copy"}</button>
    </span>
  );
}

export default function ClaudeSettings() {
  const { me } = useAuth();
  const conns = useApi<{ seesAll: boolean; allowed: boolean; connections: Connection[] }>("/oauth/connections");
  const activity = useApi<Activity[]>("/oauth/activity?limit=200");
  const act = useAction();
  const [origin, setOrigin] = useState("");
  useEffect(() => { setOrigin(window.location.origin); }, []);
  const server = `${origin}/mcp`;
  const allowed = !!me?.access?.claude || me?.user.role === "owner";
  const seesAll = !!conns.data?.seesAll;
  const disconnect = (c: Connection) => act.run(async () => {
    if (!window.confirm(`Disconnect ${c.app} for ${c.person}? It stops working right away; they can connect again.`)) return;
    await api(`/oauth/connections/${c.id}`, { method: "DELETE" });
    await conns.reload();
  });
  return (
    <>
      <PageHead title="Claude" sub="Connect Claude to Crewdesk, so you can ask it about customers, schedules, billing and the business's numbers." />
      <SettingsTabs />
      <div className="card stack">
        <h2 style={{ margin: 0 }}>How to connect</h2>
        {!allowed ? (
          <p style={{ margin: 0 }}>Your access doesn&apos;t include Claude yet. Ask the owner to turn on <strong>Claude</strong> for you on Settings → Permissions.</p>
        ) : (
          <>
            <ol className="claude-steps">
              <li>In Claude (on the web, the desktop app or the phone app), open <strong>Settings → Connectors</strong> and choose <strong>Add custom connector</strong>.</li>
              <li>Name it <strong>Crewdesk</strong> and paste this address: <Copy text={server} /></li>
              <li>Click <strong>Connect</strong>. Crewdesk opens: sign in if asked, check it&apos;s you, and click <strong>Allow</strong>.</li>
              <li>Ask away, for example: &quot;Who&apos;s more than 60 days past due?&quot;, &quot;What&apos;s on Jarrett&apos;s route tomorrow?&quot; or &quot;How did aeration do this fall against last year?&quot;</li>
            </ol>
            <p className="muted" style={{ margin: 0, fontSize: 13 }}>
              In Claude Code, run <Copy text={`claude mcp add --transport http crewdesk ${server}`} /> then type <code>/mcp</code> to sign in.
              If your Claude account is a Team or Enterprise plan, an owner there may need to allow custom connectors first.
            </p>
            <p className="muted" style={{ margin: 0, fontSize: 13 }}>
              Claude acts as you: it sees only what you can see in Crewdesk. If your access includes changes (Settings → Permissions), it can add customers, properties, tags, notes,
              work orders and tech notes, schedule work, and draft estimates and invoices; if it also includes sending, it can send an estimate or an invoice and text or email
              a customer, one at a time. It shows you each change or message first (who it goes to, and the words) and does it only after you say yes. Charging a card
              directly, refunds, voids and deleting stay in Crewdesk (sending an invoice to a customer on autopay charges their card, as it does from Crewdesk; the preview says so).
              Everything it does is listed below.
            </p>
          </>
        )}
      </div>

      <div className="card stack">
        <h2 style={{ margin: 0 }}>{seesAll ? "Everyone's connections" : "Your connections"}</h2>
        <ErrorBox error={conns.error ?? act.error} />
        {conns.data && (conns.data.connections.length ? (
          <table>
            <thead><tr><th>App</th>{seesAll && <th>Person</th>}<th>Can</th><th>Connected</th><th>Last used</th><th /></tr></thead>
            <tbody>
              {conns.data.connections.map((c) => (
                <tr key={c.id}>
                  <td>{c.app}</td>
                  {seesAll && <td>{c.person}{c.mine ? " (you)" : ""}</td>}
                  <td>{CAN[c.can]}{c.reconnect && <div className="muted" style={{ fontSize: 12 }}>Reconnect in Claude to let it do more</div>}</td>
                  <td>{fmtDateTime(c.connectedAt)}</td>
                  <td>{c.lastUsedAt ? fmtDateTime(c.lastUsedAt) : "Not yet"}</td>
                  <td><button type="button" className="btn sm danger" disabled={act.busy} onClick={() => disconnect(c)}>Disconnect</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <Empty>Nothing connected yet.</Empty>)}
      </div>

      <div className="card stack">
        <h2 style={{ margin: 0 }}>What Claude looked up and changed</h2>
        <ErrorBox error={activity.error} />
        {activity.data && (activity.data.length ? (
          <div className="claude-activity">
            <table>
              <thead><tr><th>When</th>{seesAll && <th>Who</th>}<th>What</th><th>Asked for</th><th>Result</th></tr></thead>
              <tbody>
                {activity.data.map((a) => (
                  <tr key={a.id}>
                    <td style={{ whiteSpace: "nowrap" }}>{fmtDateTime(a.at)}</td>
                    {seesAll && <td>{a.person} via {a.app}</td>}
                    <td>{TOOL_NAMES[a.tool] ?? a.tool}</td>
                    <td className="muted">{asked(a.input) || "—"}</td>
                    <td className={a.ok ? (a.summary?.startsWith("Done:") ? "claude-done" : undefined) : "claude-failed"}>{a.ok ? (a.summary?.startsWith("Previewed:") ? `Asked you to confirm: ${a.summary.slice(11)}` : a.summary) : `Couldn't: ${a.summary ?? ""}`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <Empty>Nothing yet. Once Claude is connected, each thing it looks up or changes shows here.</Empty>)}
      </div>
    </>
  );
}
