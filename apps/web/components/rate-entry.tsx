"use client";
import {
  ENTRY_UNITS, entryUnitOf, entryUnitsFor, enteredProblem, formatRateAmount, per1000From, round3, toUseUnit,
  type EnteredAmount, type EnteredRate, type EntryUnit, type RatePer,
} from "@crewdesk/shared";

/**
 * A rate typed the way the label prints it: an amount, its unit (pints, quarts, fl oz; lb, oz) and per acre or per
 * 1,000 sq ft. Crewdesk keeps it as product per 1,000 sq ft in the product's unit ("Measured in"), shown underneath
 * when that's different from what was typed. `initial` keeps an older rate (no typed form) exactly as it was until
 * it's changed.
 */
export interface RateDraft { amount: string; unit: EntryUnit; per: RatePer; initial?: { amount: string; unit: EntryUnit; per: RatePer; per1000: number } }

const num = (v: string) => (v.trim() === "" ? NaN : Number(v.replace(/[,\s]/g, "")));
const short = (unit: string) => formatRateAmount(1, unit).replace(/^1 /, "");

/** A draft from a saved rate: as it was typed, else per 1,000 sq ft in the product's own unit. */
export function draftFrom(entered: EnteredRate | null | undefined, per1000: number | null | undefined, useUnit: string): RateDraft {
  if (entered) return { amount: String(entered.amount), unit: entered.unit, per: entered.per };
  if (per1000 == null) return { amount: "", unit: entryUnitOf(useUnit), per: "1000" };
  const d = { amount: String(round3(per1000)), unit: entryUnitOf(useUnit), per: "1000" as RatePer };
  return { ...d, initial: { ...d, per1000 } };
}
/** Nothing typed. */
export const blankDraft = (useUnit: string): RateDraft => ({ amount: "", unit: entryUnitOf(useUnit), per: "1000" });
const untouched = (d: RateDraft) => !!d.initial && d.amount === d.initial.amount && d.unit === d.initial.unit && d.per === d.initial.per;
/** What to send for a draft: the rate as typed (the server works out the rest), or an untouched older rate as it was. */
export function rateBody(d: RateDraft): { entered: EnteredRate | null; per1000: number | null } {
  if (untouched(d)) return { entered: null, per1000: d.initial!.per1000 };
  const amount = num(d.amount);
  return amount > 0 ? { entered: { amount, unit: d.unit, per: d.per }, per1000: null } : { entered: null, per1000: null };
}
/** A draft's rate per 1,000 sq ft in the product's unit (null: nothing typed, or units that don't convert). */
export function draftPer1000(d: RateDraft, useUnit: string): number | null {
  if (untouched(d)) return d.initial!.per1000;
  const amount = num(d.amount);
  return amount > 0 ? per1000From({ amount, unit: d.unit, per: d.per }, useUnit) : null;
}
/**
 * A draft after "Measured in" changes: sent as typed from now on (an older rate's number meant the old unit), and a
 * unit the new one can't take (liquid to dry) moved to the product's own.
 */
export const fitDraft = (d: RateDraft, useUnit: string): RateDraft => ({ ...d, initial: undefined, unit: toUseUnit(1, d.unit, useUnit) == null ? entryUnitOf(useUnit) : d.unit });

export function RateEntry({ value, onChange, useUnit, label, name, perAcre = true }: {
  value: RateDraft; onChange: (v: RateDraft) => void; useUnit: string; label: React.ReactNode; name: string; perAcre?: boolean;
}) {
  const units = entryUnitsFor(useUnit);
  const per1000 = draftPer1000(value, useUnit);
  const problem = num(value.amount) > 0 ? enteredProblem(value, useUnit) : null;
  const plain = value.per === "1000" && toUseUnit(1, value.unit, useUnit) === 1;
  return (
    <div className="rate-entry">
      <span className="rate-entry-label">{label}</span>
      <div className="rate-entry-row">
        <input aria-label={`${name}: amount`} inputMode="decimal" value={value.amount} onChange={(e) => onChange({ ...value, amount: e.target.value })} />
        <select aria-label={`${name}: unit`} value={value.unit} onChange={(e) => onChange({ ...value, unit: e.target.value as EntryUnit })}>
          {[...new Set([...units, value.unit])].map((u) => <option key={u} value={u}>{ENTRY_UNITS[u].name}</option>)}
        </select>
        {perAcre && (
          <select aria-label={`${name}: per`} value={value.per} onChange={(e) => onChange({ ...value, per: e.target.value as RatePer })}>
            <option value="acre">per acre</option>
            <option value="1000">per 1,000 sq ft</option>
          </select>
        )}
      </div>
      {problem ? <span className="bad-text rate-entry-note">{problem}</span>
        : per1000 != null && !plain ? <span className="muted rate-entry-note">= {round3(per1000).toLocaleString("en-US")} {short(useUnit)} per 1,000 sq ft</span> : null}
    </div>
  );
}

/** What one jug, bag or box holds, typed in any unit of the product's kind ("2.5 gal"). */
export interface SizeDraft { amount: string; unit: EntryUnit; initial?: { amount: string; unit: EntryUnit; size: number } }
export function sizeDraftFrom(entered: EnteredAmount | null | undefined, size: number | null | undefined, useUnit: string): SizeDraft {
  if (entered) return { amount: String(entered.amount), unit: entered.unit };
  if (size == null) return { amount: "", unit: entryUnitOf(useUnit) };
  const d = { amount: String(round3(size)), unit: entryUnitOf(useUnit) };
  return { ...d, initial: { ...d, size } };
}
export function sizeBody(d: SizeDraft): { entered: EnteredAmount | null; size: number | null } {
  if (d.initial && d.amount === d.initial.amount && d.unit === d.initial.unit) return { entered: null, size: d.initial.size };
  const amount = num(d.amount);
  return amount > 0 ? { entered: { amount, unit: d.unit }, size: null } : { entered: null, size: null };
}
export function sizeInUseUnit(d: SizeDraft, useUnit: string): number | null {
  const b = sizeBody(d);
  return b.size ?? (b.entered ? toUseUnit(b.entered.amount, b.entered.unit, useUnit) : null);
}
export function SizeEntry({ value, onChange, useUnit, label }: { value: SizeDraft; onChange: (v: SizeDraft) => void; useUnit: string; label: React.ReactNode }) {
  const size = sizeInUseUnit(value, useUnit);
  const problem = num(value.amount) > 0 ? enteredProblem(value, useUnit) : null;
  const plain = toUseUnit(1, value.unit, useUnit) === 1;
  return (
    <div className="rate-entry">
      <span className="rate-entry-label">{label}</span>
      <div className="rate-entry-row">
        <input aria-label="What one holds: amount" inputMode="decimal" value={value.amount} onChange={(e) => onChange({ ...value, amount: e.target.value })} placeholder="e.g. 2.5" />
        <select aria-label="What one holds: unit" value={value.unit} onChange={(e) => onChange({ ...value, unit: e.target.value as EntryUnit })}>
          {[...new Set([...entryUnitsFor(useUnit), value.unit])].map((u) => <option key={u} value={u}>{ENTRY_UNITS[u].name}</option>)}
        </select>
      </div>
      {problem ? <span className="bad-text rate-entry-note">{problem}</span>
        : size != null && !plain ? <span className="muted rate-entry-note">= {round3(size).toLocaleString("en-US")} {short(useUnit)}</span> : null}
    </div>
  );
}
export const fitSize = (d: SizeDraft, useUnit: string): SizeDraft => ({ ...d, initial: undefined, unit: toUseUnit(1, d.unit, useUnit) == null ? entryUnitOf(useUnit) : d.unit });
