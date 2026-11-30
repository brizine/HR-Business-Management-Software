"use client";
import Link from "next/link";
import { useState } from "react";
import { PREPAY_OFFER_TEMPLATE_KEYS } from "@crewdesk/shared";
import { api } from "@/lib/api";
import { useAction, useApi } from "@/lib/hooks";
import { ErrorBox } from "@/components/ui";
import { LayoutPicks } from "@/components/estimate-layout-editor";

export type OfferEstimate = {
  id: string; number: number; customer: { id: string; name: string }; address: string | null;
  state: "prepaid" | "pay_as_we_go" | "waiting" | "not_sent" | "expired"; viewed: boolean; totalCents: number; prepaidCents: number; sentVia: string[];
};
export type Offer = {
  id: string; name: string; seasonYear: number; templateId: string | null; discountKind: "percent" | "amount"; discountValue: number; deadline: string; discountUntil?: string | null;
  via: ("email" | "text")[]; tagName: string; emailSubject: string; emailBody: string; textBody: string; layoutId?: string | null; textLayoutId?: string | null;
  emailTemplateId?: string | null; textTemplateId?: string | null;
  recipients: { tagIds: string[]; packageId?: string | null } | null; sendingAt: string | null; sentDoneAt: string | null;
  problems: { estimateId: string; customer: string; error: string }[]; createdAt: string;
  expired: boolean; today: string; savings: string; sending: boolean; estimates: OfferEstimate[];
  counts: { sent: number; viewed: number; prepaid: number; payAsWeGo: number; waiting: number; notSent: number; expired: number };
  money: { prepaidCents: number; payAsWeGoCents: number };
};

export const OFFER_STATES: Record<OfferEstimate["state"], [string, string]> = {
  prepaid: ["Prepaid", "ok"], pay_as_we_go: ["Pay As We Go", "ok"], waiting: ["Waiting", "warn"], not_sent: ["Not sent", "bad"], expired: ["Ended", ""],
};

type Tpl = { id: string; channel: "email" | "text"; name: string; systemKey: string | null };

/**
 * Setting up a prepay offer: the season, the estimate template (the package plus add-ons), the discount, the deadline,
 * how it's sent, the tag for those who prepay, and the wording. New ones start with Crewdesk's wording for the year.
 */
export function OfferForm({ offer, onDone, onCancel }: { offer: Offer | null; onDone: (o: Offer) => void; onCancel: () => void }) {
  const templates = useApi<{ id: string; name: string; active: boolean; package: { name: string } | null; lines: unknown[] }[]>("/estimate-templates");
  const thisYear = new Date().getFullYear();
  const [year, setYear] = useState(String(offer?.seasonYear ?? thisYear + 1));
  const y = Number(year) || thisYear + 1;
  const [name, setName] = useState(offer?.name ?? "");
  const [templateId, setTemplateId] = useState(offer?.templateId ?? "");
  const [kind, setKind] = useState<"percent" | "amount">(offer?.discountKind ?? "percent");
  const [value, setValue] = useState(offer ? (offer.discountKind === "amount" ? (offer.discountValue / 100).toFixed(2) : String(offer.discountValue)) : "5");
  const [deadline, setDeadline] = useState(offer?.deadline ?? `${thisYear + 1}-01-31`);
  // New offers: the discount covers the season's services (to the end of the season's year).
  const [discountUntil, setDiscountUntil] = useState<string>(offer ? offer.discountUntil ?? "" : `${thisYear + 1}-12-31`);
  const [via, setVia] = useState<("email" | "text")[]>(offer?.via ?? ["email", "text"]);
  // Until they're changed, the name, tag and wording follow the season.
  const [tagName, setTagName] = useState<string | null>(offer?.tagName ?? null);
  // The email and text it goes out with (Resources → Templates): Crewdesk's prepay offer ones unless others are picked.
  const tpls = useApi<Tpl[]>("/templates");
  const sys = (k: string) => tpls.data?.find((t) => t.systemKey === k)?.id ?? "";
  const [emailTpl, setEmailTpl] = useState<string | null>(offer?.emailTemplateId ?? null);
  const [textTpl, setTextTpl] = useState<string | null>(offer?.textTemplateId ?? null);
  const emailId = emailTpl ?? sys(PREPAY_OFFER_TEMPLATE_KEYS.email), textId = textTpl ?? sys(PREPAY_OFFER_TEMPLATE_KEYS.text);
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
          deadline, discountUntil: discountUntil || null, via, tagName: tagName ?? `PrePay${y}`, layoutId: looks.layoutId || null, textLayoutId: looks.textLayoutId || null, emailTemplateId: emailId || null, textTemplateId: textId || null,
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
        <label>Discount ends<input type="date" value={discountUntil} onChange={(e) => setDiscountUntil(e.target.value)} />
          <span className="muted field-hint">The prepay discount covers services invoiced up to this day (e.g. the end of the season). After it, what they prepaid still pays, at full price. Blank: it never ends.</span>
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
      <div className="grid cols-2">
        <label>Email template
          <select value={emailId} onChange={(e) => setEmailTpl(e.target.value)}>
            {(tpls.data ?? []).filter((t) => t.channel === "email").map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
          <span className="muted field-hint">Design it in <Link href="/templates" target="_blank">Templates</Link> with the email builder. {"{{PREPAY_SAVINGS}}"}, {"{{ESTIMATE_PRICES}}"} and {"{{ESTIMATE_LINK}}"} fill in for each customer.</span>
        </label>
        <label>Text template
          <select value={textId} onChange={(e) => setTextTpl(e.target.value)}>
            {(tpls.data ?? []).filter((t) => t.channel === "text").map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
          <span className="muted field-hint">{ESTIMATE_PRICES_HINT}</span>
        </label>
      </div>
      {offer && !offer.emailTemplateId && !offer.textTemplateId && <p className="muted" style={{ margin: 0, fontSize: 13 }}>This offer was set up with its own words before templates. Saving it sends what&apos;s picked above from now on.</p>}
      <ErrorBox error={act.error} />
      <div className="row">
        <button className="btn primary" disabled={act.busy || !via.length}>{act.busy ? "Saving…" : offer ? "Save Changes" : "Save Offer"}</button>
        <button type="button" className="btn" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

const ESTIMATE_PRICES_HINT = "In a text, {{ESTIMATE_PRICES}} lists the price of each application (not the package total) and the add-ons.";
