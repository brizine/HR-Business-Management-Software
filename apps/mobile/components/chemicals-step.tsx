import { useState } from "react";
import { Alert, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, View } from "react-native";
import {
  TREATED_AREAS, TREATED_AREA_LABELS, amountInSpray, amountOn, checkApplied, fmtGallons, fmtStepAmount, fmtStepRate, formatRateAmount,
  methodsFor, perGallonOf, sprayFor, type TreatedArea,
} from "@crewdesk/shared";
import { useAuth } from "@/lib/auth";
import { openLabel } from "@/lib/labels";
import { Chips } from "./chips";
import { Button, Divider, Input, Row, Txt, useTheme } from "./ui";

/** What GET /visits/:id/chemicals returns. */
export interface ChemicalOptions {
  chemical: boolean;
  areaSqFt: number | null;
  site: string | null;
  /** Each treated area the chemicals go on (Lawn, Trees & Shrubs, Bare Ground): its size and site. Each makes its own record. */
  areas?: { treatedArea: TreatedArea; label: string; areaSqFt: number | null; site: string | null }[];
  methods: { id: string; name: string; galPer1000: number | null }[];
  items: { productId: string; productName: string; unit: string; used: boolean; methodId: string | null; ratePer1000: number; amount: number | null; mixName?: string | null; treatedArea?: TreatedArea }[];
  /**
   * labelId: its current label, to open from the step. applied: sprayed or spread (its methods show first).
   * labelMaxPer1000: the most the label allows, to warn before an over-rate is saved. byMethod: a method's own rate
   * (older servers send every method, falling back to the first rate). Older servers leave the newer ones out.
   */
  products: { id: string; name: string; unit: string; ratePer1000: number | null; defaultMethodId: string | null; byMethod: Record<string, number | null>; labelId?: string | null; applied?: "spray" | "dry"; labelMaxPer1000?: number | null }[];
  /** Products that go in one tank together: added in one tap. */
  mixes?: { id: string; name: string; notes: string | null; methodId: string | null; items: { productId: string; ratePer1000: number }[] }[];
  /** The work order's services and how many products and mixes each brings today (older servers leave it out). */
  services?: { name: string; attached: number }[];
}
/** base: the rate it started at (the service's, the mix's), which it goes back to when it leaves a method with its own rate. spray: gallons of spray, as shown or typed. */
interface Item { productId: string; name: string; unit: string; used: boolean; methodId: string; rate: string; base: number; amount: string; spray: string; edited: boolean; mixName: string | null; treatedArea: TreatedArea; allMethods: boolean }
type AreaDraft = { size: string; site: string };
/** The Used / Not used switch on each product and mix: solid green when used, solid red when not, with white words in both themes. */
const USED_GREEN = "#15803d";
const NOT_USED_RED = "#b91c1c";
const AREA_CHOICES = TREATED_AREAS.map((a) => ({ value: a, label: TREATED_AREA_LABELS[a] }));
const OTHER = "__other";

const num = (v: string) => (v.trim() === "" ? NaN : Number(v.replace(/,/g, "")));
const short = (unit: string) => formatRateAmount(1, unit).replace(/^1 /, "");

/**
 * The tech's chemicals step when completing a chemical work order. The area treated comes first (every amount is
 * worked out from it), then each product prefilled as used, with how it was applied (the spray volumes for a sprayed
 * product: Other shows the rest), its rate per 1,000 sq ft, the amount used and, when sprayed, the gallons of spray.
 * Typing the gallons sprayed works the amount out from the mix strength. If nothing changed, Mark completed is the only
 * tap. Any product can be added (spot treatments). A rate over the label maximum is shown in red and asked about.
 */
/** What the step records: the areas treated and each product as applied (sent with Completed). */
export type ChemicalsRecord = {
  areaSqFt: number | null; site: string | null; areas: { treatedArea: TreatedArea; areaSqFt: number | null; site: string | null }[];
  items: { productId: string; used: boolean; methodId: string; ratePer1000: number; amount: number; mixName: string | null; treatedArea: TreatedArea }[];
};

/**
 * `saveLabel` and `askNotes`: the Chemicals button records them before the stop is finished ("Save chemicals", no
 * notes); finishing asks for the notes then. `initial`: what was recorded before, to look over or change.
 */
export function ChemicalsStep({ options, busy, onSave, onCancel, saveLabel = "Mark completed", askNotes = true, initial }: {
  options: ChemicalOptions; busy: boolean;
  onSave: (notes: string, chemicals: ChemicalsRecord) => void;
  onCancel: () => void;
  saveLabel?: string; askNotes?: boolean; initial?: ChemicalsRecord | null;
}) {
  const t = useTheme();
  // Older servers send one area and site; it's the lawn's.
  const given = options.areas?.length ? options.areas : [{ treatedArea: "lawn" as TreatedArea, label: TREATED_AREA_LABELS.lawn, areaSqFt: options.areaSqFt, site: options.site }];
  const first = given[0].treatedArea;
  const [areas, setAreas] = useState<Record<string, AreaDraft>>(() => Object.fromEntries([
    ...given.map((a) => [a.treatedArea, { size: a.areaSqFt == null ? "" : String(Math.round(a.areaSqFt)), site: a.site ?? "" }] as const),
    ...(initial?.areas ?? []).map((a) => [a.treatedArea, { size: a.areaSqFt == null ? "" : String(Math.round(a.areaSqFt)), site: a.site ?? "" }] as const),
  ]));
  const sizeOf = (k: TreatedArea) => areas[k]?.size ?? "";
  const [notes, setNotes] = useState("");
  const product = (id: string) => options.products.find((x) => x.id === id);
  const galOf = (methodId: string) => options.methods.find((m) => m.id === methodId)?.galPer1000 ?? null;
  /** An item with its amount (and the gallons of spray that carried it) worked out from its rate and area. */
  const worked = (x: Item, size = sizeOf(x.treatedArea)): Item => {
    if (x.edited) return { ...x, spray: fmtGallons(sprayFor(num(x.amount), num(x.rate), galOf(x.methodId))) };
    const amount = Number.isFinite(num(size)) ? amountOn(num(x.rate), num(size)) : NaN;
    return { ...x, amount: fmtStepAmount(amount), spray: fmtGallons(sprayFor(amount, num(x.rate), galOf(x.methodId))) };
  };
  const make = (p: { productId: string; name: string; unit: string; methodId: string; rate: number; mixName: string | null; treatedArea: TreatedArea; amount?: number | null }, size: string): Item => {
    const it: Item = { productId: p.productId, name: p.name, unit: p.unit, used: true, methodId: p.methodId, rate: fmtStepRate(p.rate), base: p.rate, amount: "", spray: "", edited: false, mixName: p.mixName, treatedArea: p.treatedArea, allMethods: false };
    return worked(it, size);
  };
  const [items, setItems] = useState<Item[]>(() => initial?.items.length ? initial.items.map((r) => {
    // Recorded before: each product as it was entered (the amounts as typed or worked out then).
    const o = options.items.find((x) => x.productId === r.productId);
    const p = product(r.productId);
    const base = o?.ratePer1000 ?? p?.ratePer1000 ?? r.ratePer1000;
    const it: Item = { productId: r.productId, name: o?.productName ?? p?.name ?? "Product", unit: o?.unit ?? p?.unit ?? "", used: r.used, methodId: r.methodId, rate: fmtStepRate(r.used ? r.ratePer1000 : base), base,
      amount: r.used ? fmtStepAmount(r.amount) : "", spray: "", edited: r.used, mixName: r.mixName, treatedArea: r.treatedArea, allMethods: false };
    return worked(it, initial.areas.find((a) => a.treatedArea === r.treatedArea)?.areaSqFt == null ? "" : String(Math.round(initial.areas.find((a) => a.treatedArea === r.treatedArea)!.areaSqFt!)));
  }) : options.items.map((i) => {
    const treatedArea = i.treatedArea ?? first;
    const size = given.find((a) => a.treatedArea === treatedArea)?.areaSqFt;
    return make({ productId: i.productId, name: i.productName, unit: i.unit, methodId: i.methodId ?? options.methods[0]?.id ?? "", rate: i.ratePer1000, mixName: i.mixName ?? null, treatedArea }, size == null ? "" : String(size));
  }));
  const update = (n: number, patch: Partial<Item>) => setItems((list) => list.map((x, j) => (j === n ? { ...x, ...patch } : x)));
  /** A method with its own rate for the product changes the rate; leaving one goes back to the starting rate; others keep it. */
  const changeMethod = (n: number, methodId: string) => {
    if (methodId === OTHER) return update(n, { allMethods: true });
    setItems((list) => list.map((x, j) => {
      if (j !== n) return x;
      const own = product(x.productId)?.byMethod?.[methodId];
      const left = product(x.productId)?.byMethod?.[x.methodId];
      const rate = own ?? (left != null ? x.base : num(x.rate));
      return worked({ ...x, methodId, rate: fmtStepRate(rate) });
    }));
  };
  const changeSize = (k: TreatedArea, size: string) => {
    setAreas((a) => ({ ...a, [k]: { ...(a[k] ?? { site: "" }), size } }));
    setItems((list) => list.map((x) => (x.treatedArea !== k ? x : worked(x, size))));
  };
  /** Products moved to another treated area: that area's size works out their amounts (a new area starts blank, to fill in). */
  const moveTo = (pick: (x: Item) => boolean, treatedArea: TreatedArea) => {
    if (!areas[treatedArea]) setAreas((a) => ({ ...a, [treatedArea]: { size: "", site: "" } }));
    setItems((list) => list.map((x) => (pick(x) ? worked({ ...x, treatedArea }, sizeOf(treatedArea)) : x)));
  };
  /** Gallons sprayed: the product in that much spray, at the strength the tank was mixed for. */
  const changeSpray = (n: number, spray: string) => setItems((list) => list.map((x, j) => {
    if (j !== n) return x;
    const amount = amountInSpray(num(spray), num(x.rate), galOf(x.methodId));
    return { ...x, spray, amount: amount == null || !Number.isFinite(amount) ? x.amount : fmtStepAmount(amount), edited: true };
  }));
  const add = (id: string) => {
    const p = product(id)!;
    const methodId = p.defaultMethodId ?? options.methods[0]?.id ?? "";
    const rate = p.byMethod?.[methodId] ?? p.ratePer1000 ?? 0;
    setItems((list) => [...list, make({ productId: id, name: p.name, unit: p.unit, methodId, rate, mixName: null, treatedArea: first }, sizeOf(first))]);
  };
  /** A whole mix in one tap: each product at the mix's rate, applied the mix's way (a product already listed takes the mix's). */
  const addMix = (id: string) => {
    const m = options.mixes?.find((x) => x.id === id);
    if (!m) return;
    setItems((list) => {
      let next = [...list];
      for (const mi of m.items) {
        const p = product(mi.productId);
        if (!p) continue;
        const at = next.findIndex((x) => x.productId === p.id);
        const treatedArea = at >= 0 ? next[at].treatedArea : first;
        const row = make({ productId: p.id, name: p.name, unit: p.unit, methodId: m.methodId ?? p.defaultMethodId ?? options.methods[0]?.id ?? "", rate: mi.ratePer1000, mixName: m.name, treatedArea }, sizeOf(treatedArea));
        next = at >= 0 ? next.map((x, j) => (j === at ? row : x)) : [...next, row];
      }
      return next;
    });
  };
  const setMixUsed = (mixName: string, used: boolean) => setItems((list) => list.map((x) => (x.mixName === mixName ? { ...x, used } : x)));
  const removeMix = (mixName: string) => setItems((list) => list.filter((x) => x.mixName !== mixName));
  // What the two menus offer: every active product and mix, with the ones already here marked.
  const productChoices: PickOption[] = options.products.map((p) => ({
    id: p.id, name: p.name, added: items.some((i) => i.productId === p.id && !i.mixName),
    detail: p.ratePer1000 != null ? `${fmtStepRate(p.ratePer1000)} ${short(p.unit)} per 1,000 sq ft` : short(p.unit),
  }));
  const mixChoices: PickOption[] = (options.mixes ?? []).map((m) => ({
    id: m.id, name: m.name, added: items.some((i) => i.mixName === m.name),
    detail: m.items.map((i) => product(i.productId)?.name).filter(Boolean).join(", "),
  }));
  const isTest = !!useAuth().me?.company.isTest;
  // Nothing came in from the work order's services: say which services were looked at, and where products are attached.
  const nothingAttached = !initial?.items.length && !options.items.length;
  const serviceNames = (options.services ?? []).map((x) => x.name);
  const bad = items.some((i) => i.used && (!i.methodId || !Number.isFinite(num(i.amount)) || !Number.isFinite(num(i.rate))));
  const mixNames = [...new Set(items.filter((i) => i.mixName).map((i) => i.mixName!))];
  // The areas with something on them (or the work order's own, when nothing's used yet), in the usual order.
  const inUse = TREATED_AREAS.filter((k) => items.some((i) => i.used && i.treatedArea === k) || (given.some((a) => a.treatedArea === k) && !items.some((i) => i.used)));
  const shown = inUse.length ? inUse : [first];
  const sizeValue = (k: TreatedArea) => (Number.isFinite(num(sizeOf(k))) && num(sizeOf(k)) > 0 ? num(sizeOf(k)) : null);
  const labelOf = (productId: string) => product(productId)?.labelId ?? null;
  const showLabel = (labelId: string) => openLabel(labelId).catch((e) => Alert.alert("Couldn't open the label", (e as Error).message));
  const checkOf = (it: Item) => checkApplied({ ratePer1000: num(it.rate), amount: num(it.amount), areaSqFt: sizeValue(it.treatedArea), labelMaxPer1000: product(it.productId)?.labelMaxPer1000 });
  const overList = items.filter((i) => i.used && checkOf(i).over);

  const save = () => onSave(notes, {
    areaSqFt: sizeValue(shown[0]), site: areas[shown[0]]?.site.trim() || null,
    areas: shown.map((k) => ({ treatedArea: k, areaSqFt: sizeValue(k), site: areas[k]?.site.trim() || null })),
    items: items.map((i) => ({ productId: i.productId, used: i.used, methodId: i.methodId, ratePer1000: i.used ? num(i.rate) : 0, amount: i.used ? num(i.amount) : 0, mixName: i.mixName, treatedArea: i.treatedArea })),
  });
  /** Over the label maximum: said plainly and asked once; the record keeps what was really applied. */
  const markCompleted = () => {
    if (!overList.length) return save();
    const names = overList.map((i) => i.name).join(", ");
    const msg = `${names} ${overList.length === 1 ? "is" : "are"} over the label's maximum rate. Save what was applied anyway?`;
    if (Platform.OS === "web") { if ((globalThis as { confirm?: (m: string) => boolean }).confirm?.(msg)) save(); return; }
    Alert.alert("Over the label max", msg, [{ text: "Go back", style: "cancel" }, { text: "Save anyway", style: "destructive", onPress: save }]);
  };

  const productRow = (it: Item, n: number, inMix = false) => {
    const unit = short(it.unit);
    const p = product(it.productId);
    const { main, other } = methodsFor(options.methods, p?.applied);
    const choices = it.allMethods || !other.length ? options.methods : [...main, ...other.filter((m) => m.id === it.methodId)];
    const methodOptions = [...choices.map((m) => ({ value: m.id, label: m.name })), ...(choices.length < options.methods.length ? [{ value: OTHER, label: "Other…" }] : [])];
    const gal = galOf(it.methodId);
    const check = checkOf(it);
    const perGal = perGallonOf(num(it.rate), gal);
    return (
        <View key={`${it.productId}-${n}`} style={{ gap: 6 }}>
          <Divider />
          <Row>
            {/* A product not used is faded; its red Not used switch stays at full strength. */}
            <Txt style={{ fontWeight: "600", flex: 1, opacity: it.used ? 1 : 0.55 }}>{it.name}</Txt>
            {labelOf(it.productId) ? (
              <Pressable onPress={() => showLabel(labelOf(it.productId)!)} accessibilityRole="button" accessibilityLabel={`Open the label for ${it.name}`} hitSlop={8} style={{ paddingHorizontal: 6, paddingVertical: 6 }}>
                <Txt style={{ color: t.primary, fontWeight: "600" }}>📄 Label</Txt>
              </Pressable>
            ) : null}
            <Pressable accessibilityRole="switch" accessibilityState={{ checked: it.used }} accessibilityLabel={`${it.name} used`}
              onPress={() => update(n, { used: !it.used })} style={{ paddingHorizontal: 10, paddingVertical: 6, borderRadius: 14, backgroundColor: it.used ? USED_GREEN : NOT_USED_RED }}>
              <Txt style={{ color: "#fff", fontWeight: "600" }}>{it.used ? "Used" : "Not used"}</Txt>
            </Pressable>
          </Row>
          {it.used ? (
            <>
              {!inMix ? <Chips label={`${it.name} treated area`} options={AREA_CHOICES} value={it.treatedArea} onChange={(a) => moveTo((x) => x === it, a)} /> : null}
              <Txt muted style={{ fontSize: 13 }}>How it was applied</Txt>
              <Chips label={`${it.name} how it was applied`} options={methodOptions} value={it.methodId} onChange={(m) => changeMethod(n, m)} />
              <Row>
                <View style={{ flex: 1 }}><Input label={`Rate per 1,000 sq ft (${unit})`} keyboardType="decimal-pad" value={it.rate}
                  onChangeText={(v) => setItems((list) => list.map((x, j) => (j === n ? worked({ ...x, rate: v }) : x)))} /></View>
                <View style={{ flex: 1 }}><Input label={`Amount used (${unit})`} keyboardType="decimal-pad" value={it.amount}
                  onChangeText={(v) => setItems((list) => list.map((x, j) => (j === n ? { ...x, amount: v, edited: true, spray: fmtGallons(sprayFor(num(v), num(x.rate), galOf(x.methodId))) } : x)))} /></View>
              </Row>
              {gal ? (
                <Row>
                  <View style={{ flex: 1 }}><Input label="Spray used (gal)" keyboardType="decimal-pad" value={it.spray} onChangeText={(v) => changeSpray(n, v)} /></View>
                  <View style={{ flex: 1, justifyContent: "flex-end", paddingBottom: 10 }}>
                    <Txt muted style={{ fontSize: 13 }}>{perGal != null && Number.isFinite(perGal) ? `Mix ${fmtStepRate(perGal)} ${unit} per gal of water (${gal} gal per 1,000)` : ""}</Txt>
                  </View>
                </Row>
              ) : null}
              {check.differs && check.actual != null ? <Txt muted style={{ fontSize: 13 }}>Works out to {fmtStepRate(check.actual)} {unit} per 1,000 sq ft on {sizeOf(it.treatedArea)} sq ft.</Txt> : null}
              {check.over ? <Txt style={{ color: t.bad, fontWeight: "700", fontSize: 13 }}>Over the label max of {fmtStepRate(p?.labelMaxPer1000)} {unit} per 1,000 sq ft.</Txt> : null}
            </>
          ) : null}
        </View>
    );
  };

  return (
    <View style={{ gap: 8 }}>
      <Txt style={{ fontWeight: "600" }}>Chemicals applied</Txt>
      <Txt muted>Check the area, then what you applied and how. Change anything that was different.</Txt>
      {shown.map((k) => (
        <View key={k} style={{ gap: 4 }}>
          {shown.length > 1 ? <Txt style={{ fontWeight: "600" }}>{TREATED_AREA_LABELS[k]}</Txt> : null}
          <Row>
            <View style={{ flex: 1 }}><Input label="Area treated (sq ft)" keyboardType="number-pad" value={sizeOf(k)} onChangeText={(v) => changeSize(k, v)} /></View>
            <View style={{ flex: 1 }}><Input label="Site" value={areas[k]?.site ?? ""} onChangeText={(v) => setAreas((a) => ({ ...a, [k]: { ...(a[k] ?? { size: "" }), site: v } }))} placeholder={TREATED_AREA_LABELS[k]} /></View>
          </Row>
        </View>
      ))}
      {nothingAttached ? (
        <View style={{ gap: 4, padding: 10, borderRadius: 8, backgroundColor: t.warnBg, borderWidth: 1, borderColor: t.warn }}>
          <Txt style={{ fontWeight: "700", color: t.warn }}>
            {serviceNames.length ? `Nothing is attached to ${serviceNames.join(", ")} in ${isTest ? "the test company's" : "the"} Price List.` : "No products came in from this work order's services."}
          </Txt>
          <Txt style={{ fontSize: 13 }}>Use Add a product or Add a mix below for what you applied. The office attaches a service's products and mixes on the website: Chemical Tracking → Services.</Txt>
        </View>
      ) : null}
      {items.map((it, n) => (it.mixName ? null : productRow(it, n)))}
      {mixNames.map((mixName) => {
        const used = items.some((i) => i.mixName === mixName && i.used);
        const mixNotes = options.mixes?.find((m) => m.name === mixName)?.notes;
        return (
          <View key={mixName} style={{ gap: 6 }}>
            <Divider />
            <Row>
              <Txt style={{ fontWeight: "700", flex: 1 }}>Mix: {mixName}</Txt>
              <Pressable accessibilityRole="switch" accessibilityState={{ checked: used }} accessibilityLabel={`${mixName} used`}
                onPress={() => setMixUsed(mixName, !used)} style={{ paddingHorizontal: 10, paddingVertical: 6, borderRadius: 14, backgroundColor: used ? USED_GREEN : NOT_USED_RED }}>
                <Txt style={{ color: "#fff", fontWeight: "600" }}>{used ? "Used" : "Not used"}</Txt>
              </Pressable>
            </Row>
            {mixNotes ? <Txt muted>{mixNotes}</Txt> : null}
            {used ? <Chips label={`Mix ${mixName} treated area`} options={AREA_CHOICES} value={items.find((i) => i.mixName === mixName)!.treatedArea} onChange={(a) => moveTo((x) => x.mixName === mixName, a)} /> : null}
            <View style={{ paddingLeft: 10, borderLeftWidth: 3, borderLeftColor: t.border, gap: 6 }}>
              {items.map((it, n) => (it.mixName === mixName ? productRow(it, n, true) : null))}
            </View>
            <Pressable onPress={() => removeMix(mixName)} accessibilityRole="button" accessibilityLabel={`Remove ${mixName}`}><Txt style={{ color: t.primary }}>Remove this mix</Txt></Pressable>
          </View>
        );
      })}
      <Divider />
      <Row style={{ alignItems: "flex-start" }}>
        <View style={{ flex: 1 }}>
          <PickMenu label="Add a product" options={productChoices} onPick={add}
            empty={`${isTest ? "The test company" : "This company"} has no products yet. The office adds them on the website: Chemical Tracking → Products.`} />
        </View>
        <View style={{ flex: 1 }}>
          <PickMenu label="Add a mix" options={mixChoices} onPick={addMix}
            empty={`${isTest ? "The test company" : "This company"} has no mixes yet. The office makes them on the website: Chemical Tracking → Mixes.`} />
        </View>
      </Row>
      {askNotes ? <Input label="Notes about the work (optional)" value={notes} onChangeText={setNotes} multiline placeholder="Applied round 3; gate was open" /> : null}
      {overList.length ? <Txt style={{ color: t.bad, fontWeight: "600" }}>Over the label max: {overList.map((i) => i.name).join(", ")}. You'll be asked before it's saved.</Txt> : null}
      <Row>
        <View style={{ flex: 1 }}><Button title={saveLabel} busy={busy} disabled={bad} onPress={markCompleted} /></View>
        <View style={{ flex: 1 }}><Button title="Cancel" kind="secondary" onPress={onCancel} /></View>
      </Row>
      {bad ? <Txt muted>Pick how each product was applied and enter its rate and amount.</Txt> : null}
    </View>
  );
}

type PickOption = { id: string; name: string; detail?: string; added?: boolean };

/**
 * A menu for adding to the step: looks like a drop-down, and opens a list of every choice with a box to type the
 * name in (it narrows as you type, names starting with what's typed first). Tap one to add it; one already here is
 * marked. The list opens near the top of the screen so the keyboard doesn't cover it.
 */
function PickMenu({ label, options, onPick, empty }: { label: string; options: PickOption[]; onPick: (id: string) => void; empty: string }) {
  const t = useTheme();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const words = q.trim().toLowerCase();
  const shown = options
    .filter((o) => !words || o.name.toLowerCase().includes(words))
    .sort((a, b) => Number(!a.name.toLowerCase().startsWith(words)) - Number(!b.name.toLowerCase().startsWith(words)) || a.name.localeCompare(b.name));
  return (
    <>
      <Pressable onPress={() => { setQ(""); setOpen(true); }} accessibilityRole="button" accessibilityLabel={label}
        style={{ flexDirection: "row", alignItems: "center", gap: 6, borderWidth: 1.5, borderColor: t.text, borderRadius: 10, paddingHorizontal: 12, minHeight: 46, backgroundColor: t.surface }}>
        <Txt style={{ flex: 1, fontWeight: "600" }} numberOfLines={1}>＋ {label}</Txt>
        <Txt muted>▾</Txt>
      </Pressable>
      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)} supportedOrientations={["portrait", "landscape"]}>
        <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.45)", padding: 16, paddingTop: 56 }}>
          <View style={{ width: "100%", maxWidth: 520, alignSelf: "center", flexShrink: 1, backgroundColor: t.surface, borderRadius: 14, borderWidth: 1, borderColor: t.border, padding: 14, gap: 8 }}
            accessibilityLabel={label}>
            <Txt style={{ fontWeight: "700", fontSize: 17 }}>{label}</Txt>
            {options.length ? (
              <Input label="Type the name" value={q} onChangeText={setQ} placeholder="Start typing…" autoFocus autoCorrect={false} autoCapitalize="none" returnKeyType="done"
                onSubmitEditing={() => { const first = shown.find((o) => !o.added); if (words && first) { onPick(first.id); setOpen(false); } }} />
            ) : null}
            <ScrollView keyboardShouldPersistTaps="handled" style={{ flexShrink: 1 }}>
              {!options.length ? <Txt muted>{empty}</Txt> : !shown.length ? <Txt muted>Nothing matches "{q.trim()}".</Txt> : shown.map((o) => (
                <Pressable key={o.id} disabled={o.added} onPress={() => { onPick(o.id); setOpen(false); }} accessibilityRole="button"
                  accessibilityLabel={o.added ? `${o.name}, already added` : `Add ${o.name}`} accessibilityState={{ disabled: !!o.added }}
                  style={({ pressed }) => ({ paddingVertical: 10, paddingHorizontal: 4, borderBottomWidth: 1, borderBottomColor: t.border, opacity: o.added ? 0.5 : 1, backgroundColor: pressed ? t.bg : "transparent" })}>
                  <Txt style={{ fontWeight: "600" }}>{o.name}{o.added ? <Txt muted>  ✓ added</Txt> : null}</Txt>
                  {o.detail ? <Txt muted style={{ fontSize: 13 }}>{o.detail}</Txt> : null}
                </Pressable>
              ))}
            </ScrollView>
            <Button title="Cancel" kind="secondary" onPress={() => setOpen(false)} />
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </>
  );
}
