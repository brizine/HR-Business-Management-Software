"use client";
import Link from "next/link";
import { useState } from "react";
import { defaultPrepayWording } from "@crewdesk/shared";
import { api } from "@/lib/api";
import { useAction, useApi } from "@/lib/hooks";
import { ErrorBox } from "@/components/ui";
import { LayoutPicks } from "@/components/estimate-layout-editor";

export type OfferEstimate = {
  id: string; number: number; customer: { id: string; name: string }; address: string | null;
  state: "prepaid" | "pay_as_we_go" | "waiting" | "not_sent" | "expired"; viewed: boolean; totalCents: number; prepaidCents: number; sentVia: string[];
};
export type Offer = {
  id: string; name: string; seasonYear: number; templateId: string | null; discountKind: "percent" | "amount"; discountValue: number; deadline: string;
  via: ("email" | "text")[]; tagName: string; emailSubject: string; emailBody: string; textBody: string; layoutId?: string | null; textLayoutId?: string | null;
  recipients: { tagIds: string[]; packageId?: string | null } | null; sendingAt: string | null; sentDoneAt: string | null;
  problems: { estimateId: string; customer: string; error: string }[]; createdAt: string;
  expired: boolean; today: string; savings: string; sending: boolean; estimates: OfferEstimate[];
  counts: { sent: number; viewed: number; prepaid: number; payAsWeGo: number; waiting: number; notSent: number; expired: number };
  money: { prepaidCents: number; payAsWeGoCents: number };
};

export const OFFER_STATES: Record<OfferEstimate["state"], [string, string]> = {
  prepaid: ["Prepaid", "ok"], pay_as_we_go: ["Pay As We Go", "ok"], waiting: ["Waiting", "warn"], not_sent: ["Not sent", "bad"], expired: ["Ended", ""],
};

const FILL_INS = ["CUSTOMER_FIRST_NAME", "COMPANY_NAME", "ESTIMATE_PRICES", "PREPAY_SAVINGS", "ESTIMATE_VALID_UNTIL", "ESTIMATE_LINK"];

/**
 * Setting up a prepay offer: the season, the estimate template (the package plus add-ons), the discount, the deadline,
 * how it's sent, the tag for those who prepay, and the wording. New ones start with Crewdesk's wording for the year.
 */
export function OfferForm({ offer, onDone, onCancel }: { offer: Offer | null; onDone: (o: Offer) => void; onCancel: () => void }) {
  const templates = useApi<{ id: string; name: string; active: boolean; package: { name: string } | null; lines: unknown[] }[]>("/estimate-templates");
  const thisYear = new Date().getFullYear();
  const [year, setYear] = useState(String(offer?.seasonYear ?? thisYear + 1));
  const y = Number(year) || thisYear + 1;
  const words = defaultPrepayWording(y);
  const [name, setName] = useState(offer?.name ?? "");
  const [templateId, setTemplateId] = useState(offer?.templateId ?? "");
  const [kind, setKind] = useState<"percent" | "amount">(offer?.discountKind ?? "percent");
  const [value, setValue] = useState(offer ? (offer.discountKind === "amount" ? (offer.discountValue / 100).toFixed(2) : String(offer.discountValue)) : "5");
  const [deadline, setDeadline] = useState(offer?.deadline ?? `${thisYear + 1}-01-31`);
  const [via, setVia] = useState<("email" | "text")[]>(offer?.via ?? ["email", "text"]);
  // Until they're changed, the name, tag and wording follow the season.
  const [tagName, setTagName] = useState<string | null>(offer?.tagName ?? null);
  const [subject, setSubject] = useState<string | null>(offer?.emailSubject ?? null);
  const [body, setBody] = useState<string | null>(offer?.emailBody ?? null);
  const [text, setText] = useState<string | null>(offer?.textBody ?? null);
  // Blank: the template's layouts (else the company's defaults).
  const [looks, setLooks] = useState({ layoutId: offer?.layoutId ?? "", textLayoutId: offer?.textLayoutId ?? "" });
  const act = useAction();
  const toggle = (v: "email" | "text") => setVia((cur) => (cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v]));
  const usable = (templates.data ?? []).filter((t) => t.active || t.id === templateId);
  return (
    <form className="card stack" onSubmit={(e) => {
      e.preventDefault();
      act.run(async () => {
        const payload = {
          name: name.trim() || `${y} Prepay Offer`, seasonYear: y, templateId, discountKind: kind,
          discountValue: kind === "amount" ? Math.round((Number(value.replace(/[$,\s]/g, "")) || 0) * 100) : Number(value) || 0,
          deadline, via, tagName: tagName ?? `PrePay${y}`, layoutId: looks.layoutId || null, textLayoutId: looks.textLayoutId || null, emailSubject: subject ?? words.emailSubject, emailBody: body ?? words.emailBody, textBody: text ?? words.textBody,
        };
        onDone(await api<Offer>(offer ? `/prepay-offers/${offer.id}` : "/prepay-offers", { method: offer ? "PUT" : "POST", body: payload }));
      });
    }}>
      <h2 style={{ fontSize: 16, margin: 0 }}>{offer ? `Edit ${offer.name}` : "New Prepay Offer"}</h2>
      <div className="formgrid">
        <label>Season *<input required inputMode="numeric" value={year} onChange={(e) => setYear(e.target.value)} /></label>
        <label>Offer name<input maxLength={120} value={name} onChange={(e) => setName(e.target.value)} placeholder={`${y} Prepay Offer`} /></label>
        <label>Estimate template *
          <select required value={templateId} onChange={(e) => setTemplateId(e.target.value)}>
            <option value="">Pick one</option>
            {usable.map((t) => <option key={t.id} value={t.id}>{t.name}{t.package ? ` (${t.package.name}${t.lines.length ? ` + ${t.lines.length} add-on${t.lines.length === 1 ? "" : "s"}` : ""})` : ""}</option>)}
          </select>
          <span className="muted field-hint">The package (always included) and the add-ons they can tick. Make one in <Link href="/estimate-templates">Estimate Templates</Link>.</span>
        </label>
        <label>Prepay discount *
          <div className="row" style={{ gap: 4, flexWrap: "nowrap" }}>
            <select value={kind} onChange={(e) => setKind(e.target.value as "percent" | "amount")} aria-label="Discount type" style={{ width: "auto" }}><option value="percent">%</option><option value="amount">$</option></select>
            <input required inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} aria-label="Discount" />
          </div>
          <span className="muted field-hint">{kind === "percent" ? "Off everything they choose, add-ons too (before tax)." : "Off each customer's season (before tax)."}</span>
        </label>
        <label>Deadline *<input type="date" required value={deadline} onChange={(e) => setDeadline(e.target.value)} />
          <span className="muted field-hint">The whole offer ends after this day: Accept and Pay As We Go both close.</span>
        </label>
        <label>Tag for those who prepay *<input required maxLength={60} value={tagName ?? `PrePay${y}`} onChange={(e) => setTagName(e.target.value)} />
          <span className="muted field-hint">Added when they prepay, so next year&apos;s offer can go to them.</span>
        </label>
      </div>
      <div className="row" style={{ gap: 16 }}>
        <span className="todo-label">Send by</span>
        <label className="check"><input type="checkbox" checked={via.includes("email")} onChange={() => toggle("email")} /> Email</label>
        <label className="check"><input type="checkbox" checked={via.includes("text")} onChange={() => toggle("text")} /> Text</label>
        <span className="muted field-hint">Each customer gets it the ways they can (an email address, a mobile number that hasn&apos;t opted out).</span>
      </div>
      <div className="grid cols-2"><LayoutPicks layoutId={looks.layoutId} textLayoutId={looks.textLayoutId} onChange={setLooks} /></div>
      <p className="muted" style={{ margin: "-6px 0 0", fontSize: 13 }}>Left on the default, each estimate uses the template&apos;s layouts, else the company&apos;s defaults.</p>
      <label>Email subject *<input required maxLength={250} value={subject ?? words.emailSubject} onChange={(e) => setSubject(e.target.value)} /></label>
      <label>Email *<textarea required rows={9} maxLength={5000} value={body ?? words.emailBody} onChange={(e) => setBody(e.target.value)} /></label>
      <label>Text *<textarea required rows={3} maxLength={640} value={text ?? words.textBody} onChange={(e) => setText(e.target.value)} />
        <span className="muted field-hint">{ESTIMATE_PRICES_HINT}</span>
      </label>
      <p className="muted" style={{ margin: 0, fontSize: 13 }}>Fill-ins: {FILL_INS.map((f) => `{{${f}}}`).join(", ")}.</p>
      <ErrorBox error={act.error} />
      <div className="row">
        <button className="btn primary" disabled={act.busy || !via.length}>{act.busy ? "Saving…" : offer ? "Save Changes" : "Save Offer"}</button>
        <button type="button" className="btn" onClick={onCancel}>Cancel</button>
        {(subject != null || body != null || text != null) && <button type="button" className="btn" onClick={() => { setSubject(null); setBody(null); setText(null); }}>Use the Standard Wording</button>}
      </div>
    </form>
  );
}

const ESTIMATE_PRICES_HINT = "{{ESTIMATE_PRICES}} lists the price of each application (not the package total) and the add-ons.";
