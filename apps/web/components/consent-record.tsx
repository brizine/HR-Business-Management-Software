"use client";
import { consentSummary, formatPhone, type ConsentView } from "@crewdesk/shared";

/**
 * The record of what a customer agreed to (automatic payments, offers by text): each change with its date and
 * time, how it was done, the words they agreed to and their device. Closed until someone opens it.
 */
export function ConsentRecord({ label, consents, none }: { label: string; consents: ConsentView[]; none?: string | null }) {
  const when = (at: string) => new Date(at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
  // "Agreed by Olive Office (office)" reads on after the label with a small first letter; names keep theirs.
  const lead = (t: string) => t.charAt(0).toLowerCase() + t.slice(1);
  const last = consents[0];
  if (!last) return none ? <p className="muted" style={{ margin: "6px 0 0", fontSize: 13 }}>{label}: {none}</p> : null;
  return (
    <details className="consent-record" style={{ marginTop: 6, fontSize: 13 }}>
      <summary className="muted">{label}: {lead(consentSummary(last))}, {when(last.at)}{consents.length > 1 ? ` (${consents.length} entries)` : ""}</summary>
      <ul className="plain-list" style={{ marginTop: 6 }}>
        {consents.map((c) => (
          <li key={c.id} style={{ display: "block" }}>
            {(c.contact || c.kind === "text_copy") && <span className="badge" style={{ marginRight: 6 }}>{c.kind === "text_copy" ? "One copy" : c.contact}</span>}
            <strong>{consentSummary(c)}</strong> <span className="muted">· {when(c.at)}{c.phone ? ` · ${formatPhone(c.phone)}` : ""}{c.method ? ` · ${c.method}` : ""}{c.property ? ` · ${c.property}` : ""}</span>
            {c.wording && <div className="muted">{c.granted && c.source !== "office" && c.source !== "crewdesk" && c.source !== "text" ? <>Agreed to: &ldquo;{c.wording}&rdquo;</> : c.wording}</div>}
            {c.ip && <div className="muted">From {c.ip}{c.userAgent ? ` · ${c.userAgent}` : ""}</div>}
          </li>
        ))}
      </ul>
    </details>
  );
}
