"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { API_URL } from "@/lib/api";

/**
 * The API reference (public): drawn from the OpenAPI document the API itself serves, so it always
 * matches. How to sign requests, scopes, every endpoint with its inputs and an example answer, and
 * webhooks (headers, checking signatures, retries, events with example payloads).
 */

type Schema = { type?: string; enum?: string[]; default?: unknown; description?: string; properties?: Record<string, Schema>; required?: string[]; items?: Schema; maxLength?: number; minimum?: number; maximum?: number; pattern?: string };
type Param = { name: string; in: string; required: boolean; schema: Schema; description?: string };
type Op = { summary: string; description?: string; tags: string[]; "x-scope"?: string; parameters: Param[]; requestBody?: { content: { "application/json": { schema: Schema } } }; responses: Record<string, { description: string; content?: { "application/json": { example?: unknown } } }> };
type Doc = {
  info: { title: string; description: string }; servers: { url: string }[]; tags: { name: string }[];
  paths: Record<string, Record<string, Op>>;
  webhooks: Record<string, { post: { summary: string; requestBody: { content: { "application/json": { example: unknown } } } } }>;
  "x-scopes": { key: string; label: string }[];
};

const typeText = (s: Schema): string => (s.enum ? s.enum.map((v) => `"${v}"`).join(" | ") : s.type === "array" ? `${typeText(s.items ?? {})}[]` : s.type ?? "any");
const slug = (method: string, path: string) => `${method}-${path}`.replace(/[^a-z0-9]+/gi, "-").replace(/-+$/, "").toLowerCase();

function Fields({ rows }: { rows: { name: string; schema: Schema; required: boolean; where?: string; description?: string }[] }) {
  if (!rows.length) return null;
  return (
    <table className="dev-table">
      <thead><tr><th>Name</th><th>Type</th><th>About</th></tr></thead>
      <tbody>
        {rows.map((r) => (
          <tr key={`${r.where}-${r.name}`}>
            <td><code>{r.name}</code>{r.required && <span className="dev-req"> required</span>}{r.where && <div className="muted" style={{ fontSize: 12 }}>{r.where}</div>}</td>
            <td><code>{typeText(r.schema)}</code>{r.schema.default !== undefined && <div className="muted" style={{ fontSize: 12 }}>default {JSON.stringify(r.schema.default)}</div>}</td>
            <td>{r.description ?? r.schema.description ?? ""}{r.schema.properties && <div style={{ marginTop: 6 }}><Fields rows={Object.entries(r.schema.properties).map(([n, s]) => ({ name: n, schema: s, required: !!r.schema.required?.includes(n) }))} /></div>}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export default function Developers() {
  const [doc, setDoc] = useState<Doc | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    fetch(`${API_URL}/v1/openapi.json`).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`The reference didn't load (${r.status})`)))).then(setDoc).catch((e) => setError(e.message));
  }, []);
  if (error) return <main className="dev-page"><p>{error}</p></main>;
  if (!doc) return <main className="dev-page"><p className="muted">Loading the reference…</p></main>;
  const base = doc.servers[0]?.url ?? "";
  const ops = Object.entries(doc.paths).flatMap(([path, byMethod]) => Object.entries(byMethod).map(([method, op]) => ({ path, method: method.toUpperCase(), op })));
  return (
    <main className="dev-page">
      <nav className="dev-nav" aria-label="Sections">
        <strong>Crewdesk API</strong>
        <a href="#start">Getting started</a>
        <a href="#scopes">Scopes</a>
        {doc.tags.map((t) => (
          <div key={t.name}>
            <div className="dev-nav-group">{t.name}</div>
            {ops.filter((o) => o.op.tags[0] === t.name).map((o) => <a key={slug(o.method, o.path)} href={`#${slug(o.method, o.path)}`}><span className={`dev-m ${o.method}`}>{o.method}</span> {o.path}</a>)}
          </div>
        ))}
        <a href="#webhooks">Webhooks</a>
        <a href={`${API_URL}/v1/openapi.json`}>OpenAPI document</a>
      </nav>
      <div className="dev-body">
        <h1>{doc.info.title}</h1>
        <section id="start">
          <p>{doc.info.description.replace(/`/g, "")}</p>
          <p>Every address below starts with <code>{base}</code>.</p>
          <h2>Getting started</h2>
          <ol>
            <li>An admin makes a key in Crewdesk under <strong>Settings → Integrations → API</strong>, ticking only what the program needs. Copy it then: it&apos;s shown once.</li>
            <li>Send it with every request: <code>Authorization: Bearer cdk_…</code></li>
            <li>Try it: <pre className="dev-code">{`curl ${base}/me \\\n  -H "Authorization: Bearer cdk_…"`}</pre></li>
          </ol>
          <p>
            Answers are JSON. Amounts are whole cents (<code>4675</code> is $46.75); dates are <code>YYYY-MM-DD</code>; times are ISO 8601 in UTC. Lists take <code>limit</code> and
            <code> offset</code> and say the <code>total</code>. A problem answers 400 (with <code>issues</code> saying which field), 401 (no key, or it&apos;s revoked or expired),
            403 (the key may not do that), 404 or 429 (more than 120 calls a minute with one key), always as <code>{`{ "error": "…" }`}</code>.
            A key acts as the admin who made it: it stops working if they stop being an admin, and every change made with it is listed in Settings → Integrations → API.
          </p>
          <p className="muted">For Claude, use the Claude connector instead (Settings → Integrations → Claude): it signs in as each person, with no key to copy.</p>
        </section>
        <section id="scopes">
          <h2>Scopes</h2>
          <table className="dev-table">
            <thead><tr><th>Scope</th><th>Allows</th></tr></thead>
            <tbody>{doc["x-scopes"].map((s) => <tr key={s.key}><td><code>{s.key}</code></td><td>{s.label}</td></tr>)}</tbody>
          </table>
        </section>
        {doc.tags.map((t) => (
          <section key={t.name}>
            <h2>{t.name}</h2>
            {ops.filter((o) => o.op.tags[0] === t.name).map(({ path, method, op }) => {
              const ok = Object.entries(op.responses).find(([code]) => code.startsWith("2"));
              const body = op.requestBody?.content["application/json"].schema;
              const example = ok?.[1].content?.["application/json"].example;
              return (
                <article key={slug(method, path)} id={slug(method, path)} className="dev-op">
                  <h3><span className={`dev-m ${method}`}>{method}</span> <code>{path}</code> <span className="dev-summary">{op.summary}</span></h3>
                  {op.description && op.description.split("\n\n").map((p, i) => <p key={i}>{p.replace(/`/g, "")}</p>)}
                  <Fields rows={op.parameters.map((p) => ({ name: p.name, schema: p.schema, required: p.required, where: p.in === "path" ? "in the address" : "query", description: p.description }))} />
                  {body?.properties && (<><h4>Body (JSON)</h4><Fields rows={Object.entries(body.properties).map(([n, s]) => ({ name: n, schema: s, required: !!body.required?.includes(n) }))} /></>)}
                  {example !== undefined && (<><h4>Answer ({ok![0]})</h4><pre className="dev-code">{JSON.stringify(example, null, 2)}</pre></>)}
                </article>
              );
            })}
          </section>
        ))}
        <section id="webhooks">
          <h2>Webhooks</h2>
          <p>
            Crewdesk posts each event to the addresses that asked for it, a minute or so after it happens. Add webhooks under Settings → Integrations → API, or from a program with a key that has
            <code> webhooks:manage</code> (<code>POST /webhooks</code>; Zapier&apos;s way). Answer with any 2xx within 10 seconds. Anything else is tried again after 1 minute, 5, 30,
            then 2, 6, 12 and 24 hours, then given up; a webhook still failing after 3 days is turned off. Each event is sent once to each webhook (the <code>id</code> stays the same on retries).
          </p>
          <h3>Headers</h3>
          <ul>
            <li><code>Crewdesk-Event</code>: the event, such as <code>customer.created</code></li>
            <li><code>Crewdesk-Delivery</code>: the delivery&apos;s id (also <code>id</code> in the body)</li>
            <li><code>Crewdesk-Signature</code>: <code>t=&lt;unix seconds&gt;,v1=&lt;hex HMAC-SHA256&gt;</code> of <code>&lt;t&gt;.&lt;body&gt;</code>, keyed with the webhook&apos;s signing secret</li>
          </ul>
          <h3>Checking the signature (Node.js)</h3>
          <pre className="dev-code">{`import { createHmac, timingSafeEqual } from "node:crypto";

function fromCrewdesk(rawBody, header, secret) {
  const [, t, v1] = /^t=(\\d+),v1=([0-9a-f]+)$/.exec(header ?? "") ?? [];
  if (!t || Math.abs(Date.now() / 1000 - Number(t)) > 300) return false; // older than 5 minutes
  const expected = createHmac("sha256", secret).update(\`\${t}.\${rawBody}\`).digest("hex");
  return timingSafeEqual(Buffer.from(v1), Buffer.from(expected));
}`}</pre>
          <h3>Events</h3>
          {Object.entries(doc.webhooks).map(([name, w]) => (
            <article key={name} className="dev-op" id={`event-${name}`}>
              <h4><code>{name}</code> <span className="dev-summary">{w.post.summary}</span></h4>
              <pre className="dev-code">{JSON.stringify(w.post.requestBody.content["application/json"].example, null, 2)}</pre>
            </article>
          ))}
        </section>
        <p className="muted"><Link href="/">Back to Crewdesk</Link></p>
      </div>
    </main>
  );
}
