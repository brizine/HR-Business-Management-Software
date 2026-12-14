"use client";
import { BringBackPicker, useBringBack } from "@/components/bring-back";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import {
  DEFAULT_TODO_COLOR, PRIORITIES, PRIORITY_LABELS, TODO_COLORS, VISIT_BILLING, VISIT_BILLING_LABELS, VISIT_SCHEDULING, VISIT_SCHEDULING_LABELS, WORK_ORDER_TYPE_LABELS, TRIP_CHARGE_LABEL, tripChargeFor,
  formatMoney, formatTodoTime, isInactive, lineAmount, lineTaxRate, priceFor, rewordForArea, taxFor as taxForLines, taxRateFor, visitLineHours, visitNumber, withAreaNote,
  asTreatedArea, type CustomValues, type Priority, type TreatedArea, type VisitBilling, type VisitScheduling,
  workOrderBilling,
} from "@crewdesk/shared";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useAction, useApi } from "@/lib/hooks";
import { VisitFormsPicker, type WorkOrderForm } from "./visit-forms";
import { LineAreaPicker, TreatedAreaPicker, areaDraft, areaValue, draftSqFt, serviceArea, useSizes, usesLawnArea, type AreaDraft } from "./line-area";
import { CustomerPicker, TagChip, TagPicker, useTags } from "./customers";
import { Icon } from "./icons";
import { ServiceOptions, useBillingSettings } from "./invoices";
import { CustomFieldInputs } from "./custom-fields";
import { ChemicalsStep, loadChemicalOptions, type ChemicalOptions } from "@/components/chemicals-step";
import { PropertyPackageRows } from "./packages";
import { RepeatRuleFields, draftToRule, followStart, ruleDraft, rulePreview, type RuleDraft } from "./repeat-rule";
import { ErrorBox } from "./ui";
import { TechNotesPopup, type CrewTechNote } from "./tech-notes";
import { BoxTools } from "@/components/box-tools";
import { currentProperties } from "@/lib/properties";

export interface VisitLine { id?: string; serviceTypeId: string | null; description: string; quantity: number; budgetedHours: number | null; unitPriceCents: number | null; amountCents: number | null; taxRate?: number; lawnArea?: string | null; lawnAreaSqFt?: number | null; treatedArea?: string | null; covered?: boolean }
export interface Visit {
  id: string; number: number; title: string; color: string; location: string | null; billing: VisitBilling;
  /** "callback": a return visit at no charge, to put right a service already done. */
  kind?: string;
  /** On level billing: the agreement, and what the work order invoices itself (the lines it doesn't cover). */
  levelAgreementId?: string | null; levelAgreement?: { id: string; number: number; label: string; name: string; status: string } | null; billableCents?: number | null;
  date: string | null; endDate: string | null; startTime: string | null; endTime: string | null; budgetedHours: number | null; totalCents: number | null;
  status: "open" | "on_site" | "completed" | "skipped" | "cancelled" | "held"; statusLabel: string; startedAt: string | null; completedAt: string | null; skippedAt: string | null;
  skipReason: string | null; notes: string | null; completionNotes: string | null; seriesId: string | null; repeatLabel: string | null;
  /** A round of a package on its property. */
  propertyPackageId?: string | null;
  customerId: string; propertyId: string | null; invoiceId: string | null; invoiced: boolean | null; trackedMinutes: number | null; timedMinutes?: number | null;
  /** Started, then stopped for now (not finished): when, and why if the crew said. workedMinutes: the time worked so far, without the time it stood stopped. */
  pausedAt?: string | null; pauseReason?: string | null; resumedAt?: string | null; workedMinutes?: number | null;
  crewId: string | null; crew: { id: string; name: string; color: string } | null;
  tagIds: string[]; tags: { id: string; name: string; color: string }[]; fileCount: number; custom: CustomValues;
  customer: { id: string; name: string; phone: string | null; /** They'd rather be phoned than sent a message. */ prefersCall?: boolean };
  /** "On my way": when it was tapped today and by whom; and whether the button is offered (it's switched on, a stop of today's still open, not tapped yet). */
  onTheWay?: { at: string; by: string | null } | null; canOnMyWay?: boolean;
  property: { id: string; name: string | null; address: string; gateCode: string | null; pets: string | null; accessNotes: string | null; lawnSqFt: number | null; frontSqFt?: number | null; backSqFt?: number | null; otherSqFt?: number | null; contacts?: { name: string; nickname: string | null; relation: string; phone: string | null; cellPhone: string | null; homePhone: string | null; workPhone: string | null; otherPhone: string | null; email: string | null; formOfContact: string | null; notes: string | null }[]; lat: number | null; lng: number | null; custom?: CustomValues } | null;
  invoice: { id: string; number: number | null; status: string; billedTo?: { id: string; name: string } | null; /** Managers: still owed on it, and whether a prepayment paid towards it. */ balanceCents?: number | null; prepaid?: boolean } | null;
  lines: VisitLine[]; assignees: { id: string; firstName: string; lastName: string }[];
  finishedBy: string | null; createdBy: string | null;
  /** Its visit forms (Resources → Visit Forms), and whether each has been submitted. */
  forms?: WorkOrderForm[];
  /** Notes for the tech in effect today: they pop up on Arrived. */
  techNotes?: CrewTechNote[];
  /** The waiting-list window (see the Waiting list page). */
  releaseOn?: string | null; dueBy?: string | null; minDaysAfterLast?: number | null; priority?: Priority; windowStart?: string | null; windowEnd?: string | null;
  earlyReason?: string | null; backReason?: string | null;
  /** A cancelled one: why, from when, the day it had, and what it comes back with (its package, its repeating work order, or by itself). */
  cancelled?: { at: string | null; wasOn: string | null; reason: string | null; effectiveDate: string | null; comment: string | null; by: string | null; with: "package" | "series" | null } | null;
  /** One on hold (a paused package's round): its package, whether that's still paused, and whether the round's months have gone by. */
  held?: { packageName: string | null; paused: boolean; passed: boolean } | null;
}

export const dayLabel = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" });
export const visitWhen = (v: Pick<Visit, "date" | "endDate" | "startTime" | "endTime"> & { status?: string; cancelled?: Visit["cancelled"] }) =>
  v.status === "cancelled" ? (v.cancelled?.wasOn ? `Was on ${dayLabel(v.cancelled.wasOn)}` : "Was on the waiting list")
  : v.status === "held" ? "Off the waiting list while it's on hold"
  : !v.date ? "Waitlist (no date yet)" : [v.endDate ? `${dayLabel(v.date)} – ${dayLabel(v.endDate)}` : dayLabel(v.date), formatTodoTime(v.startTime, v.endTime)].filter(Boolean).join(" · ");
export const crewNames = (v: Pick<Visit, "assignees"> & { crew?: Visit["crew"] }) => {
  const people = v.assignees.map((a) => `${a.firstName} ${a.lastName}`).join(", ");
  return v.crew ? `${v.crew.name}${people ? ` (${people})` : ""}` : people;
};
const TONE: Record<string, string> = { open: "", on_site: "warn", completed: "ok", skipped: "bad", cancelled: "bad", held: "warn" };
export function VisitStatus({ v }: { v: Pick<Visit, "status" | "statusLabel"> }) {
  return <span className={`badge ${TONE[v.status] ?? ""}`}>{v.statusLabel}</span>;
}
/** "Not finished: stopped at 10:40 AM (ran out of product) · 25 min done so far". */
export const stoppedSummary = (v: Pick<Visit, "pausedAt" | "pauseReason" | "workedMinutes">) => {
  if (!v.pausedAt) return "";
  const at = new Date(v.pausedAt);
  const when = at.toDateString() === new Date().toDateString() ? `at ${at.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : `on ${at.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" })} at ${at.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`;
  const done = v.workedMinutes != null && Math.round(v.workedMinutes) > 0 ? trackedLabel(Math.round(v.workedMinutes)) : null;
  return `Not finished: stopped ${when}${v.pauseReason ? ` (${v.pauseReason})` : ""}${done ? ` · ${done} done so far` : ""}`;
};
export const trackedLabel = (m: number | null) => (m == null ? null : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")} min`);
const plusDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const localToday = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10); };
const dollars = (c: number | null | undefined) => (c == null ? "" : (c / 100).toFixed(2));
const toCents = (s: string) => { const n = Number(String(s).replace(/[$,\s]/g, "")); return Number.isFinite(n) ? Math.round(n * 100) : NaN; };

/** Arrived / Done / Skip (and Undo) for the crew and the office. */
export function CrewButtons({ v, onChange, compact }: { v: Visit; onChange: (v: Visit) => void; compact?: boolean }) {
  const act = useAction();
  const [mode, setMode] = useState<null | "complete" | "skip" | "pause">(null);
  const [text, setText] = useState("");
  const [chem, setChem] = useState<ChemicalOptions | null>(null);
  // Arrived: the notes for this stop pop up (Got it closes them).
  const [popup, setPopup] = useState<CrewTechNote[] | null>(null);
  const arrive = () => act.run(async () => {
    const next = await api<Visit>(`/visits/${v.id}/start`, { method: "POST", body: {} });
    onChange(next);
    // Start again on a stopped job: the notes were shown at the first Arrived.
    if (next.techNotes?.length && !v.pausedAt) setPopup(next.techNotes);
  });
  const run = (path: string, body?: unknown) => act.run(async () => { onChange(await api<Visit>(`/visits/${v.id}/${path}`, { method: "POST", body: body ?? {} })); setMode(null); setText(""); setChem(null); });
  // On my way: the customer is told at once; what happened is said back (who was told, or why nobody was).
  const [told, setTold] = useState<string[] | null>(null);
  const onMyWay = () => act.run(async () => {
    const next = await api<Visit & { told?: string[] }>(`/visits/${v.id}/on-my-way`, { method: "POST", body: {} });
    setTold(next.told ?? []);
    onChange(next);
  });
  // Completed: a chemical work order asks what was applied (the same step as the phone's).
  const startComplete = () => act.run(async () => {
    const o = await loadChemicalOptions(v.id);
    setChem(o.chemical ? o : null);
    setMode("complete");
  });
  if (mode === "complete" && chem) {
    return (
      <ChemicalsStep options={chem} busy={act.busy} error={act.error}
        onSave={(notes, chemicals) => run("complete", { notes: notes.trim() || undefined, chemicals })}
        onCancel={() => { setMode(null); setChem(null); }} />
    );
  }
  if (mode) {
    return (
      <div className="stack" style={{ gap: 6 }}>
        <label>{mode === "complete" ? "Notes about the work (optional)" : mode === "pause" ? "Why is it stopping? (optional)" : "Why was it skipped?"}
          <textarea value={text} autoFocus onChange={(e) => setText(e.target.value)} placeholder={mode === "complete" ? "Applied round 3; back gate was open" : mode === "pause" ? "Ran out of product; back after lunch" : "Rain, locked gate, customer asked to wait…"} />
        </label>
        {mode === "pause" && <span className="muted" style={{ fontSize: 13 }}>It stays on the crew&apos;s list as Not finished, with the time worked so far. Start again carries on, today or another day; the time it stands stopped isn&apos;t counted.</span>}
        <div className="row">
          <button type="button" className="btn primary" disabled={act.busy || (mode === "skip" && !text.trim())} onClick={() => run(mode, mode === "complete" ? { notes: text } : { reason: text.trim() || undefined })}>{mode === "complete" ? "Mark completed" : mode === "pause" ? "Stop for now" : "Skip it"}</button>
          <button type="button" className="btn" onClick={() => setMode(null)}>Cancel</button>
        </div>
        <ErrorBox error={act.error} />
      </div>
    );
  }
  const stopped = v.status === "on_site" && !!v.pausedAt;
  // A form set as needed before Completed: say so here rather than after the notes are typed.
  const needed = v.status === "open" || v.status === "on_site" ? (v.forms ?? []).filter((f) => f.mustSubmit && !f.submitted) : [];
  return (
    <div className="row" style={{ gap: 6 }}>
      {popup && <TechNotesPopup visitId={v.id} notes={popup} onClose={() => setPopup(null)} />}
      {v.canOnMyWay && <button type="button" className="btn" disabled={act.busy} title="Tells the customer you're on the way (and anyone ticked for this property's service notifications)" onClick={onMyWay}>On my way</button>}
      {v.status === "open" && <button type="button" className={compact ? "btn" : "btn"} disabled={act.busy} onClick={arrive}>Arrived (on site)</button>}
      {stopped && <button type="button" className="btn primary" disabled={act.busy} title="Carry on with this job: the time from now counts again" onClick={arrive}>Start again</button>}
      {(v.status === "open" || v.status === "on_site") && <button type="button" className={stopped ? "btn" : "btn primary"} disabled={act.busy || needed.length > 0} title={needed.length ? `Submit ${needed.map((f) => f.name).join(", ")} first` : undefined} onClick={startComplete}>Completed</button>}
      {(v.status === "open" || v.status === "on_site") && <button type="button" className="btn" disabled={act.busy} onClick={() => setMode("skip")}>Skip</button>}
      {v.status === "on_site" && !stopped && <button type="button" className="btn" disabled={act.busy} title="Started but can't be finished now: keep it, with the time so far, and come back to it" onClick={() => setMode("pause")}>Stop for now</button>}
      {stopped && <span className="muted" style={{ fontSize: 13, flexBasis: "100%" }} data-stopped="">{stoppedSummary(v)}</span>}
      {(v.status === "completed" || v.status === "skipped") && !v.invoiced && <button type="button" className="btn" disabled={act.busy} onClick={() => run("reopen")}>Undo ({v.status === "completed" ? "not done" : "not skipped"})</button>}
      {needed.length > 0 && !compact && <span className="muted" style={{ fontSize: 13, flexBasis: "100%" }}>Before Completed, submit {needed.length === 1 ? "the form" : "the forms"}: {needed.map((f) => f.name).join(", ")}.</span>}
      {v.status === "open" && v.onTheWay && <span className="muted" style={{ fontSize: 13, flexBasis: "100%" }} data-on-the-way="">On the way since {new Date(v.onTheWay.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}{v.onTheWay.by ? ` (${v.onTheWay.by})` : ""}.</span>}
      {told && <span className="notice" role="status" style={{ fontSize: 13, flexBasis: "100%" }} data-on-my-way-told="">{told.join(". ")}.</span>}
      <ErrorBox error={act.error} />
    </div>
  );
}

/** `area`: the part of the lawn the line is for (its price comes from that size). `trip`: the map code's trip charge, added on its own. */
type LineDraft = { serviceTypeId: string | null; description: string; quantity: string; hours: string; price: string; tax: string; area: AreaDraft; treatedArea: TreatedArea; trip?: boolean };
const taxText = (r: number | null | undefined) => (r ? String(Number(r.toFixed(3))) : "");
const draftLine = (l?: VisitLine): LineDraft => ({ serviceTypeId: l?.serviceTypeId ?? null, description: l?.description ?? "", quantity: l ? String(l.quantity) : "1", hours: l?.budgetedHours != null ? String(l.budgetedHours) : "", price: dollars(l?.unitPriceCents), tax: taxText(l?.taxRate), area: areaDraft(l), treatedArea: asTreatedArea(l?.treatedArea) });

/**
 * New or changed work order, laid out like Homeworks' visit form: title; customer, property, color and
 * location; billing; line items from the price list (priced for the lawn); scheduling (one time,
 * recurring with an off-season, or the waiting list); crew; notes. `type` is the scheduling when it was
 * chosen before the form (Add work order asks first); the form then doesn't ask again.
 */
export function VisitForm({ visit, preset, type, onSaved, onCancel }: {
  visit?: Visit;
  type?: VisitScheduling;
  /** Starts filled in (from a customer or property page, a calendar day, or an accepted estimate). */
  preset?: { customer?: { id: string; name: string }; propertyId?: string; date?: string; title?: string; lines?: Partial<VisitLine>[]; estimateId?: string; notes?: string };
  onSaved: (v: Visit, created: number) => void; onCancel: () => void;
}) {
  const [title, setTitle] = useState(visit?.title ?? preset?.title ?? "");
  const [customer, setCustomer] = useState<{ id: string; name: string } | null>(visit ? { id: visit.customer.id, name: visit.customer.name } : preset?.customer ?? null);
  const [propertyId, setPropertyId] = useState(visit?.propertyId ?? preset?.propertyId ?? "");
  const [color, setColor] = useState(visit?.color ?? DEFAULT_TODO_COLOR);
  const [location, setLocation] = useState(visit?.location ?? "");
  const [billing, setBilling] = useState<VisitBilling>(visit?.billing ?? "invoice");
  const [levelId, setLevelId] = useState(visit?.levelAgreementId ?? "");
  const [lines, setLines] = useState<LineDraft[]>(visit?.lines.length ? visit.lines.map(draftLine) : preset?.lines?.length ? preset.lines.map((l) => draftLine(l as VisitLine)) : [draftLine()]);
  const [picked, setScheduling] = useState<VisitScheduling>(visit && !visit.date ? "waitlist" : "single");
  const scheduling = type ?? picked;
  const [date, setDate] = useState(visit?.date ?? preset?.date ?? localToday());
  const [multi, setMulti] = useState(!!visit?.endDate);
  const [endDate, setEndDate] = useState(visit?.endDate ?? plusDays(visit?.date ?? preset?.date ?? localToday(), 1));
  const [timed, setTimed] = useState(!!visit?.startTime);
  const [startTime, setStartTime] = useState(visit?.startTime ?? "08:00");
  const [endTime, setEndTime] = useState(visit?.endTime ?? "");
  const [hours, setHours] = useState(visit?.budgetedHours != null && visit.budgetedHours !== visitLineHours(visit.lines) ? String(visit.budgetedHours) : "");
  // How a recurring series repeats: weekdays, the Nth weekday, an end date, after N, or no end date.
  const [repeat, setRepeat] = useState<RuleDraft>(() => ruleDraft(visit?.date ?? preset?.date ?? localToday()));
  const [crew, setCrew] = useState<string[]>(visit?.assignees.map((a) => a.id) ?? []);
  const [crewId, setCrewId] = useState(visit?.crewId ?? "");
  const [tagIds, setTagIds] = useState<string[]>(visit?.tagIds ?? []);
  const { tags } = useTags();
  const [notes, setNotes] = useState(visit?.notes ?? preset?.notes ?? "");
  // The visit forms on it: on a new work order, null until the list says which attach automatically.
  const [formIds, setFormIds] = useState<string[] | null>(visit ? (visit.forms ?? []).map((f) => f.formId).filter((x): x is string => !!x) : null);
  const [custom, setCustom] = useState<CustomValues>(visit?.custom ?? {});
  const [applyTo, setApplyTo] = useState<"one" | "following">("one");
  const [releaseOn, setReleaseOn] = useState(visit?.releaseOn ?? "");
  const [dueBy, setDueBy] = useState(visit?.dueBy ?? "");
  const [minDays, setMinDays] = useState(visit?.minDaysAfterLast != null ? String(visit.minDaysAfterLast) : "");
  const [priority, setPriority] = useState<Priority>(visit?.priority ?? "normal");
  const [windowStart, setWindowStart] = useState(visit?.windowStart ?? "");
  const [windowEnd, setWindowEnd] = useState(visit?.windowEnd ?? "");
  const save = useAction();
  const services = useApi<any[]>("/service-types");
  const detail = useApi<any>(customer ? `/customers/${customer.id}` : null);
  // The customer's level billing agreements a work order can go on (running ones, for this property or any).
  const levelList = useApi<{ agreements: { id: string; label: string; name: string; propertyId: string | null; status: string; serviceTypeIds: string[] }[] }>(customer ? `/level-billing?customerId=${customer.id}&live=1` : null);
  const levels = (levelList.data?.agreements ?? []).filter((a) => !a.propertyId || !propertyId || a.propertyId === propertyId || a.id === visit?.levelAgreementId);
  const level = billing === "level" ? levels.find((a) => a.id === levelId) ?? null : null;
  useEffect(() => { if (billing === "level" && !levelId && levels.length === 1) setLevelId(levels[0].id); }, [billing, levels.length]); // eslint-disable-line react-hooks/exhaustive-deps
  // Another customer (or property): an agreement that isn't theirs goes.
  useEffect(() => { if (levelList.data && levelId && !levels.some((a) => a.id === levelId)) setLevelId(""); }, [levelList.data, propertyId]); // eslint-disable-line react-hooks/exhaustive-deps
  const covered = (l: { serviceTypeId: string | null }) => !!level && !!l.serviceTypeId && level.serviceTypeIds.includes(l.serviceTypeId);
  const staff = useApi<any[]>("/employees");
  const crews = useApi<{ id: string; name: string; color: string; memberIds: string[]; active: boolean }[]>("/crews?all=1");
  const properties: any[] = currentProperties(detail.data?.properties);
  const property = properties.find((p) => p.id === propertyId);
  useEffect(() => { if (detail.data && !propertyId && properties.length === 1) setPropertyId(properties[0].id); }, [detail.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const setLine = (i: number, patch: Partial<LineDraft>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  // The property sizes a line can be priced from (the company's number fields on properties).
  const sizes = useSizes();
  // Sales tax: the rate for this customer and property; taxable items get it.
  const billingSet = useBillingSettings();
  const taxSettings = billingSet.data ?? { taxEnabled: false, taxName: "Sales tax", defaultTaxRate: 0 };
  const rate = taxRateFor({ settings: taxSettings, customer: detail.data, property });
  const showTax = taxSettings.taxEnabled || lines.some((l) => Number(l.tax) > 0);
  const taxFor = (serviceTypeId: string | null) => taxText(lineTaxRate(services.data?.find((x) => x.id === serviceTypeId)?.taxable, rate));
  const pickService = (i: number, id: string) => {
    if (!id) return setLine(i, { serviceTypeId: null });
    const s = services.data?.find((x) => x.id === id);
    if (!s) return;
    // The service's own part of the lawn (whole, front or back) to start with.
    const area = serviceArea(s);
    const price = priceFor(s, draftSqFt(area, property));
    setLine(i, { serviceTypeId: s.id, area, treatedArea: asTreatedArea(s.treatedArea), description: lines[i].description && lines[i].serviceTypeId === null ? lines[i].description : withAreaNote(s.name, areaValue(area), sizes.names), price: price != null ? dollars(price) : lines[i].price, tax: taxFor(s.id) });
  };
  /** A line for another part of the lawn: priced from that size, and its wording says so (unless somebody reworded it). */
  const setArea = (i: number, area: AreaDraft) => {
    const l = lines[i];
    const s = services.data?.find((x) => x.id === l.serviceTypeId);
    const price = s ? priceFor(s, draftSqFt(area, property)) : null;
    setLine(i, { area, description: s ? rewordForArea(l.description, [s.name, s.invoiceDescription], areaValue(l.area), areaValue(area), sizes.names) : l.description, ...(s && s.pricing !== "flat" && price != null ? { price: dollars(price) } : {}) });
  };
  // A different customer or property: taxable lines take its rate.
  const lastRate = useRef<number | null>(null);
  useEffect(() => {
    if (!billingSet.data || !services.data || (customer && !detail.data)) return;
    if (lastRate.current !== null && lastRate.current !== rate) setLines((ls) => ls.map((l) => (services.data!.find((x) => x.id === l.serviceTypeId)?.taxable ? { ...l, tax: taxText(rate) } : l)));
    lastRate.current = rate;
  }, [rate, billingSet.data, services.data, detail.data]); // eslint-disable-line react-hooks/exhaustive-deps
  // A new work order for a property in a map code with a trip charge gets a Trip charge line (it can be changed or
  // removed like any line); a different property swaps it for that one's.
  // Only while trip charges are switched on for the company (Settings → Lists & Fields → Map Codes).
  const mapCodeCharges = useApi<{ tripCharges: boolean; codes: { code: string; tripChargeCents: number }[] }>(visit ? null : "/map-codes/summary");
  const trip = mapCodeCharges.data?.tripCharges ? tripChargeFor(mapCodeCharges.data.codes, property?.mapCode) : 0;
  useEffect(() => {
    if (visit || !mapCodeCharges.data || (customer && !detail.data)) return;
    setLines((ls) => {
      const rest = ls.filter((l) => !l.trip);
      if (!trip) return rest.length ? rest : [draftLine()];
      return [...rest, { ...draftLine(), description: TRIP_CHARGE_LABEL, price: dollars(trip), trip: true }];
    });
  }, [propertyId, trip, mapCodeCharges.data, detail.data]); // eslint-disable-line react-hooks/exhaustive-deps
  // Changing the property re-prices the lawn-size services.
  useEffect(() => {
    if (!property || !services.data) return;
    setLines((ls) => ls.map((l) => {
      const s = services.data!.find((x) => x.id === l.serviceTypeId);
      const p = s ? priceFor(s, draftSqFt(l.area, property)) : null;
      return s && s.pricing !== "flat" && p != null ? { ...l, price: dollars(p) } : l;
    }));
  }, [propertyId, services.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const parsed = lines.filter((l) => l.description.trim()).map((l) => ({ serviceTypeId: l.serviceTypeId, description: l.description.trim(), quantity: Number(l.quantity) || 0, budgetedHours: l.hours.trim() === "" ? null : Number(l.hours), unitPriceCents: toCents(l.price || "0"), taxRate: Number(l.tax) || 0, ...areaValue(l.area), ...(l.serviceTypeId ? { treatedArea: l.treatedArea } : {}) }));
  const total = parsed.reduce((s, l) => s + (Number.isFinite(l.unitPriceCents) ? lineAmount(l) : 0), 0);
  const tax = taxForLines(parsed.filter((l) => Number.isFinite(l.unitPriceCents)));
  const lineHours = visitLineHours(parsed);
  const repeatPreview = scheduling === "repeat" ? rulePreview(date, repeat) : null;
  // A new series: holidays are days off (more days to skip are set on the series afterwards).
  const [skipHolidays, setSkipHolidays] = useState(false);
  // A package round given another day (or a day past its window): its later rounds can move with it.
  const roundMoves = !!visit && !visit.seriesId && !!visit.propertyPackageId && scheduling !== "waitlist" && !!date
    && (visit.date ? date !== visit.date : !!visit.dueBy && date > visit.dueBy);
  const count = scheduling === "repeat" ? repeatPreview?.count ?? 0 : 1;
  const team = (staff.data ?? []).filter((e) => !isInactive(e.status) || crew.includes(e.id));

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    save.run(async () => {
      if (parsed.some((l) => !Number.isFinite(l.unitPriceCents))) throw new Error("Check the line item prices");
      const body = {
        title, customerId: customer?.id, propertyId, color, location, billing, levelAgreementId: billing === "level" ? levelId || null : null, lines: parsed, notes,
        date: scheduling === "waitlist" ? null : date, endDate: multi && scheduling === "single" ? endDate : null,
        startTime: timed && scheduling !== "waitlist" ? startTime : null, endTime: timed && scheduling !== "waitlist" ? endTime || null : null,
        budgetedHours: hours.trim() === "" ? null : Number(hours), assigneeIds: crew, crewId: crewId || null, tagIds, custom,
        ...(formIds ? { formIds } : {}),
        releaseOn: releaseOn || null, dueBy: dueBy || null, minDaysAfterLast: minDays ? Number(minDays) : null, priority, windowStart: windowStart || null, windowEnd: windowStart ? windowEnd || null : null,
        ...(visit ? {} : { scheduling, ...(scheduling === "repeat" ? { ...draftToRule(repeat), ...(skipHolidays ? { skipHolidays: true, skipMove: true } : {}) } : {}), estimateId: preset?.estimateId }),
      };
      const r = visit
        ? await api<Visit & { changed: number }>(`/visits/${visit.id}${(visit.seriesId || roundMoves) && applyTo === "following" ? "?applyTo=following" : ""}`, { method: "PUT", body })
        : await api<Visit & { created: number }>("/visits", { method: "POST", body });
      onSaved(r, "created" in r ? r.created : 1);
    });
  };

  return (
    <form className="card stack todo-form visit-form" data-lkey="new-work-order" onSubmit={submit}>
      <h2>{visit ? `Edit ${visitNumber(visit.number)}` : type ? `New ${WORK_ORDER_TYPE_LABELS[type]}` : "New Work Order"}</h2>
      <label>Work order title or description *<input required autoFocus={!visit} maxLength={300} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Round 3: fertilizer & weed control" /></label>

      <h3 className="todo-section">Customer</h3>
      <div className="formgrid">
        {customer ? (
          <div className="stack" style={{ gap: 4 }}>
            <span className="todo-label">Customer *</span>
            <div className="row"><strong>{customer.name}</strong><button type="button" className="linkbtn" onClick={() => { setCustomer(null); setPropertyId(""); }}>Change</button></div>
          </div>
        ) : <CustomerPicker label="Customer *" onPick={(c) => { setCustomer({ id: c.id, name: c.name }); setPropertyId(""); }} />}
        {customer && (
          <label>Property *
            <select required value={propertyId} onChange={(e) => setPropertyId(e.target.value)}>
              <option value="">Pick the property</option>
              {properties.map((p) => <option key={p.id} value={p.id}>{p.street}{p.name ? ` (${p.name})` : ""}{p.lawnSqFt ? ` · ${Math.round(p.lawnSqFt).toLocaleString()} sq ft` : ""}</option>)}
            </select>
          </label>
        )}
        <label>Location (optional)<input maxLength={300} value={location} onChange={(e) => setLocation(e.target.value)} placeholder="Back yard, the HOA entrance…" /></label>
      </div>
      <div className="stack" style={{ gap: 4 }}>
        <span className="todo-label">Color</span>
        <div className="todo-colors" role="radiogroup" aria-label="Color">
          {TODO_COLORS.map((c) => <button key={c.key} type="button" role="radio" aria-checked={color.toLowerCase() === c.key} aria-label={c.label} title={c.label} style={{ background: c.key }} onClick={() => setColor(c.key)} />)}
        </div>
      </div>

      <h3 className="todo-section">Billing and Line Items</h3>
      <div className="formgrid">
        <label>Billing
          <select value={billing} onChange={(e) => setBilling(e.target.value as VisitBilling)}>
            {VISIT_BILLING.filter((b) => b !== "level" || levels.length > 0 || billing === "level").map((b) => <option key={b} value={b}>{VISIT_BILLING_LABELS[b]}</option>)}
          </select>
          {billing !== "level" && levels.length > 0 && <span className="muted field-hint">This customer has a level billing agreement: pick Level billing agreement to bill its services by it.</span>}
        </label>
        {billing === "level" && (
          <label>Level billing agreement
            <select required value={levelId} onChange={(e) => setLevelId(e.target.value)}>
              {levels.length !== 1 && <option value="">Pick the agreement</option>}
              {levels.map((a) => <option key={a.id} value={a.id}>{a.label} {a.name}{a.status === "paused" ? " (paused)" : ""}</option>)}
            </select>
            <span className="muted field-hint">Its services aren&apos;t invoiced from this work order (its monthly invoices bill them). Anything else on it is invoiced as usual.</span>
          </label>
        )}
      </div>
      <div className="tablewrap">
        <table className="invoice-lines visit-lines">
          <thead><tr><th style={{ width: "34%" }}>Item / service</th><th style={{ width: 80 }}>Qty</th><th style={{ width: 100 }}>Budgeted hours</th><th style={{ width: 110 }}>Rate</th>{showTax && <th style={{ width: 90 }}>Tax %</th>}<th style={{ width: 100, textAlign: "right" }}>Total</th><th style={{ width: 40 }} /></tr></thead>
          <tbody>{lines.map((l, i) => {
            const s = services.data?.find((x) => x.id === l.serviceTypeId);
            const unpriced = s && priceFor(s, draftSqFt(l.area, property)) == null;
            const amount = { quantity: Number(l.quantity) || 0, unitPriceCents: toCents(l.price || "0") };
            return (
              <tr key={i}>
                <td>
                  <select aria-label={`Line ${i + 1} service`} value={l.serviceTypeId ?? ""} onChange={(e) => pickService(i, e.target.value)}>
                    <option value="">Custom item</option>
                    <ServiceOptions list={services.data ?? []} />
                  </select>
                  <input aria-label={`Line ${i + 1} description`} value={l.description} onChange={(e) => setLine(i, { description: e.target.value })} placeholder="Description" style={{ marginTop: 4 }} />
                  {usesLawnArea(s) && <LineAreaPicker label={`Line ${i + 1} lawn area`} value={l.area} onChange={(a) => setArea(i, a)} property={property} sizes={sizes} />}
                  {s && <TreatedAreaPicker label={`Line ${i + 1} chemical treated area`} value={l.treatedArea} onChange={(treatedArea) => setLine(i, { treatedArea })} />}
                  {s && unpriced && <div className="muted" style={{ fontSize: 12 }}>Add the lawn size to price it</div>}
                  {l.trip && <div className="muted" style={{ fontSize: 12 }}>Map Code {property?.mapCode}&apos;s trip charge (Settings → Lists &amp; Fields → Map Codes). Remove the line to leave it off.</div>}
                  {covered(l) && <div style={{ fontSize: 12 }}><span className="badge lb">{level!.label}</span> Included in level billing: not invoiced from this work order</div>}
                </td>
                <td><input aria-label={`Line ${i + 1} quantity`} inputMode="decimal" value={l.quantity} onChange={(e) => setLine(i, { quantity: e.target.value })} /></td>
                <td><input aria-label={`Line ${i + 1} budgeted hours`} inputMode="decimal" placeholder="0" value={l.hours} onChange={(e) => setLine(i, { hours: e.target.value })} /></td>
                <td><input aria-label={`Line ${i + 1} rate`} inputMode="decimal" placeholder="0.00" value={l.price} onChange={(e) => setLine(i, { price: e.target.value })} /></td>
                {showTax && <td><input aria-label={`Line ${i + 1} tax rate`} inputMode="decimal" placeholder="0" value={l.tax} onChange={(e) => setLine(i, { tax: e.target.value })} /></td>}
                <td style={{ textAlign: "right" }} className={covered(l) ? "line-covered" : undefined}>{Number.isFinite(amount.unitPriceCents) ? formatMoney(lineAmount(amount)) : "—"}</td>
                <td><button type="button" className="btn" aria-label={`Remove line ${i + 1}`} onClick={() => setLines((ls) => (ls.length > 1 ? ls.filter((_, j) => j !== i) : [draftLine()]))}>✕</button></td>
              </tr>
            );
          })}</tbody>
          <tfoot><tr><td colSpan={2}>
            <div className="row" style={{ gap: 6 }}>
              <button type="button" className="btn" onClick={() => setLines((ls) => [...ls, draftLine()])}><Icon name="plus" size={14} /> Add line</button>
            </div>
          </td>
            <td className="muted">{lineHours ? `${lineHours} h` : ""}</td><td style={{ textAlign: "right" }}><strong>Total</strong></td>
            {showTax && <td className="muted" style={{ fontSize: 12 }}>{tax ? `+${formatMoney(tax)} ${taxSettings.taxName.toLowerCase()}` : ""}</td>}
            <td style={{ textAlign: "right" }}><strong>{formatMoney(total + tax)}</strong></td><td /></tr></tfoot>
        </table>
      </div>

      {level && (
        <p className="muted" style={{ margin: 0 }}>
          Invoiced from this work order: <strong>{formatMoney(parsed.filter((l) => !covered(l) && Number.isFinite(l.unitPriceCents)).reduce((sum, l) => sum + lineAmount(l), 0))}</strong>. The rest is billed by <Link href={`/level-billing/${level.id}`}>{level.label}</Link>.
        </p>
      )}

      <h3 className="todo-section">Scheduling</h3>
      <div className="formgrid">
        {!visit ? !type && (
          <label>Type of work order
            <select value={scheduling} onChange={(e) => setScheduling(e.target.value as VisitScheduling)}>
              {VISIT_SCHEDULING.map((s) => <option key={s} value={s}>{VISIT_SCHEDULING_LABELS[s]}</option>)}
            </select>
          </label>
        ) : (
          <label>Scheduling
            <select value={scheduling} onChange={(e) => setScheduling(e.target.value as VisitScheduling)}>
              <option value="single">On a date</option><option value="waitlist">On the waitlist (no date)</option>
            </select>
          </label>
        )}
        {scheduling !== "waitlist" && <label>{scheduling === "repeat" ? "First date" : multi ? "First day" : "Date"}<input type="date" required value={date} onChange={(e) => { setDate(e.target.value); setRepeat((r) => followStart(r, e.target.value)); if (endDate <= e.target.value) setEndDate(plusDays(e.target.value, 1)); }} /></label>}
        {multi && scheduling === "single" && <label>Last day<input type="date" required min={date} value={endDate} onChange={(e) => setEndDate(e.target.value)} /></label>}
        <label title="Used to plan the day until this property has a timed visit (Start to Complete) of these services; after that, its real times are used">Budgeted hours<input inputMode="decimal" value={hours} onChange={(e) => setHours(e.target.value)} placeholder={lineHours ? `${lineHours} (from the line items)` : "0"} /></label>
      </div>
      {scheduling !== "waitlist" && (
        <div className="row" style={{ gap: 16 }}>
          {scheduling === "single" && <label className="check"><input type="checkbox" checked={multi} onChange={(e) => setMulti(e.target.checked)} /> More than one day</label>}
          <label className="check"><input type="checkbox" checked={timed} onChange={(e) => setTimed(e.target.checked)} /> Set a time</label>
        </div>
      )}
      {timed && scheduling !== "waitlist" && (
        <div className="formgrid">
          <label>Start time<input type="time" required value={startTime} onChange={(e) => setStartTime(e.target.value)} /></label>
          <label>End time (optional)<input type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} /></label>
        </div>
      )}
      {/* A Waiting List Work Order asked for by type opens on its window: when it's eligible and when it's due. */}
      <details className="visit-window" open={!!(releaseOn || dueBy || minDays || windowStart || priority !== "normal" || (!visit && type === "waitlist")) || undefined}>
        <summary>Window, priority and appointment time{scheduling === "waitlist" ? " (for the waiting list)" : ""}</summary>
        <div className="formgrid">
          {scheduling === "waitlist" && <label>Eligible from<input type="date" value={releaseOn} onChange={(e) => setReleaseOn(e.target.value)} /><span className="muted field-hint">Its release date; empty means now</span></label>}
          <label>Due by<input type="date" min={releaseOn || undefined} value={dueBy} onChange={(e) => setDueBy(e.target.value)} /><span className="muted field-hint">Flagged as closing 7 days before</span></label>
          <label>Minimum days since the last service<input inputMode="numeric" value={minDays} onChange={(e) => setMinDays(e.target.value.replace(/\D/g, "").slice(0, 3))} placeholder="e.g. 21" /><span className="muted field-hint">Warns before anyone schedules it sooner</span></label>
          <label>Priority<select value={priority} onChange={(e) => setPriority(e.target.value as Priority)}>{PRIORITIES.map((p) => <option key={p} value={p}>{PRIORITY_LABELS[p]}</option>)}</select></label>
          <label>Appointment window from<input type="time" value={windowStart} onChange={(e) => setWindowStart(e.target.value)} /><span className="muted field-hint">e.g. 13:00 for "after 1 pm"</span></label>
          {windowStart && <label>Until (optional)<input type="time" min={windowStart} value={windowEnd} onChange={(e) => setWindowEnd(e.target.value)} /></label>}
        </div>
      </details>
      {scheduling === "repeat" && (
        <div className="visit-repeat stack">
          <RepeatRuleFields value={repeat} onChange={setRepeat} start={date} />
          {!visit && (
            <label className="check" title="Your holiday list (Team → Time off → Holidays)"><input type="checkbox" checked={skipHolidays} onChange={(e) => setSkipHolidays(e.target.checked)} /> Skip holidays: a visit that lands on one moves to the next working day</label>
          )}
          {repeatPreview?.ok && <p className="muted" style={{ margin: 0 }}>{count} work order{count === 1 ? "" : "s"} made now{total ? `, ${formatMoney(total * count)} in all` : ""}{repeat.end === "never" ? "; more are added as time passes" : ""}.</p>}
        </div>
      )}

      <h3 className="todo-section">Visit Forms</h3>
      <VisitFormsPicker value={formIds} onChange={setFormIds} attached={visit?.forms} serviceIds={lines.map((l) => l.serviceTypeId).filter((x): x is string => !!x)} />

      <h3 className="todo-section">Crew</h3>
      <label style={{ maxWidth: 320 }}>Crew
        <select value={crewId} onChange={(e) => {
          setCrewId(e.target.value);
          const c = crews.data?.find((x) => x.id === e.target.value);
          if (c) setCrew(c.memberIds);
        }}>
          <option value="">No crew</option>
          {(crews.data ?? []).filter((c) => c.active || c.id === crewId).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        {!crews.data?.length && <span className="muted" style={{ fontSize: 12 }}>Set up crews on Team → Crews.</span>}
      </label>
      <span className="todo-label">People on it{crewId ? " (the crew's members; add or take off anyone)" : ""}</span>
      <div className="todo-people" role="group" aria-label="Crew">
        {team.map((e) => (
          <label key={e.id} className="check"><input type="checkbox" checked={crew.includes(e.id)} onChange={() => setCrew((c) => (c.includes(e.id) ? c.filter((x) => x !== e.id) : [...c, e.id]))} /> {e.firstName} {e.lastName}{e.title ? <span className="muted"> · {e.title}</span> : null}</label>
        ))}
      </div>
      <TagPicker value={tagIds} onChange={setTagIds} tags={tags} label="Tags (the company's tag list: Settings → Lists & Fields → Tags)" />
      <label>Notes for the crew (optional)<textarea maxLength={5000} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Gate code, where to start, what to watch for" /></label>
      <CustomFieldInputs target="workorder" values={custom} onChange={setCustom} fresh={!visit} />
      {roundMoves && (
        <label className="check" data-move-later title="A later round that's on the schedule changes its date; one still waiting keeps waiting, with its window moved. Rounds already started or done aren't touched">
          <input type="checkbox" checked={applyTo === "following"} onChange={(e) => setApplyTo(e.target.checked ? "following" : "one")} /> Also move this package&apos;s later rounds by as many days
        </label>
      )}
      {visit?.seriesId && (
        <div className="row" style={{ gap: 16 }}>
          <label className="check"><input type="radio" checked={applyTo === "one"} onChange={() => setApplyTo("one")} /> Change just this one</label>
          <label className="check"><input type="radio" checked={applyTo === "following"} onChange={() => setApplyTo("following")} /> This one and the later ones that aren&apos;t done</label>
        </div>
      )}
      <ErrorBox error={save.error} />
      <div className="row">
        <button className="btn primary" disabled={save.busy || (scheduling === "repeat" && !visit && !repeatPreview?.ok)}>{save.busy ? "Saving…" : visit ? "Save" : count > 1 ? `Create ${count} work orders` : "Create work order"}</button>
        <button type="button" className="btn" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

/**
 * Customer and property pages: their work orders coming up and done lately, with Add work order (which asks
 * the type: waiting list, package, one time or recurring). A property's packages are listed here too.
 */
export function LinkedVisits({ customerId, propertyId, onBroughtBack }: { customerId?: string; propertyId?: string; onBroughtBack?: (message: string) => void }) {
  const { can } = useAuth();
  // What was cancelled here (whoever it was for) and can be brought back.
  const kept = useBringBack(propertyId ? { propertyId } : customerId ? { customerId } : null);
  const [showKept, setShowKept] = useState(false);
  const cancelled = kept.data?.items.length ?? 0;
  const q = customerId ? `customerId=${customerId}` : `propertyId=${propertyId}`;
  const coming = useApi<{ today: string; items: Visit[] }>(`/visits?${q}&status=active`);
  const recent = useApi<{ items: Visit[] }>(`/visits?${q}&order=recent&limit=6`);
  if (!can("manager", "customers")) return null;
  const done = (recent.data?.items ?? []).filter((v) => v.status === "completed" || v.status === "skipped").slice(0, 5);
  const upcoming = coming.data?.items ?? [];
  const row = (v: Visit) => (
    <li key={v.id} className="visit-row" style={{ borderLeftColor: v.color }}>
      <div style={{ minWidth: 0 }}>
        <Link href={`/visits/${v.id}`}><strong>{visitNumber(v.number)}</strong> {v.title}</Link>
        <div className="muted" style={{ fontSize: 13 }}>{[visitWhen(v), crewNames(v) || "No crew", v.totalCents != null ? formatMoney(v.totalCents) : null].filter(Boolean).join(" · ")}</div>
      </div>
      {v.status === "completed" && v.invoiced !== undefined ? <BillingBadge v={v} /> : <VisitStatus v={v} />}
    </li>
  );
  return (
    <div className="card" data-lheight-default="medium">
      <div className="row box-head">
        <h2 style={{ margin: 0 }}>Work Orders</h2>{upcoming.length ? <span className="box-count"> · {upcoming.length} open</span> : null}
        <Link className="btn" href={`/visits/new?${customerId ? `customerId=${customerId}` : ""}${propertyId ? `&propertyId=${propertyId}` : ""}`} title="Asks what type to add: Waiting List, Package, One Time or Recurring"><Icon name="plus" size={14} /> Add work order</Link>
        <BoxTools name="Work Orders" />
      </div>
      {propertyId && <PropertyPackageRows propertyId={propertyId} onChanged={() => { coming.reload(); recent.reload(); }} />}
      {upcoming.length || done.length ? (
        <ul className="visit-list">
          {upcoming.slice(0, 8).map(row)}
          {upcoming.length > 8 && <li className="muted">and {upcoming.length - 8} more…</li>}
          {done.length > 0 && <li className="menu-heading" style={{ paddingLeft: 0 }}>Done lately</li>}
          {done.map(row)}
        </ul>
      ) : coming.data ? <p className="muted" style={{ margin: "8px 0 0" }}>No work orders yet.</p> : null}
      {cancelled > 0 && (
        <div style={{ marginTop: 10 }}>
          <button type="button" className="btn" aria-expanded={showKept} onClick={() => setShowKept(!showKept)}>{showKept ? "Hide" : "Show"} cancelled ({cancelled})</button>
          {showKept && (
            <div style={{ marginTop: 10 }}>
              <BringBackPicker bare scope={propertyId ? { propertyId } : { customerId: customerId! }}
                note="Cancelled work, kept with its prices and notes. Tick what should come back: packages restart with the rounds still to come, work orders go back on the waiting list. An inactive property is made active again."
                onDone={(m) => { kept.reload(); coming.reload(); recent.reload(); if (m) onBroughtBack?.(m); }} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** A done work order's billing as a badge, linked to its invoice: "Invoice 1042 · Paid", "Not invoiced yet" (skipped: Skipped). */
export function BillingBadge({ v }: { v: Visit }) {
  if (v.status === "skipped") return <span className="muted">Skipped</span>;
  const b = workOrderBilling(v);
  if (!b) return <span className="muted">{v.statusLabel}</span>;
  const badge = <span className={`badge ${b.tone}`} data-billing={b.tone || "none"}>{b.text}</span>;
  return b.invoiceId ? <Link href={`/invoices/${b.invoiceId}`} title="Open the invoice">{badge}</Link> : badge;
}

/** A work order's tags as colored chips. */
export function VisitTags({ v }: { v: Pick<Visit, "tags"> }) {
  if (!v.tags?.length) return null;
  return <span className="tag-list">{v.tags.map((t) => <TagChip key={t.id} tag={t as any} />)}</span>;
}

