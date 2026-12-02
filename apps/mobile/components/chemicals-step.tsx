import { useState } from "react";
import { Alert, Pressable, View } from "react-native";
import { TREATED_AREAS, TREATED_AREA_LABELS, formatRateAmount, type TreatedArea } from "@crewdesk/shared";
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
  /** labelId: its current label, to open from the step (older servers leave it out). */
  products: { id: string; name: string; unit: string; ratePer1000: number | null; defaultMethodId: string | null; byMethod: Record<string, number | null>; labelId?: string | null }[];
  /** Products that go in one tank together: added in one tap. */
  mixes?: { id: string; name: string; notes: string | null; methodId: string | null; items: { productId: string; ratePer1000: number }[] }[];
}
interface Item { productId: string; name: string; unit: string; used: boolean; methodId: string; rate: string; amount: string; edited: boolean; mixName: string | null; treatedArea: TreatedArea }
type AreaDraft = { size: string; site: string };
const AREA_CHOICES = TREATED_AREAS.map((a) => ({ value: a, label: TREATED_AREA_LABELS[a] }));

const num = (v: string) => (v.trim() === "" ? NaN : Number(v.replace(/,/g, "")));
const fmt = (n: number | null | undefined, d = 3) => (n == null || !Number.isFinite(n) ? "" : String(Math.round(n * 10 ** d) / 10 ** d));

/**
 * The tech's chemicals step when completing a chemical work order: each product is prefilled as used,
 * with how it was applied (an application method from Chemical Tracking) and the amount for this lawn. If nothing
 * changed, Save is the only tap. Any product can be added (spot treatments).
 */
export function ChemicalsStep({ options, busy, onSave, onCancel }: {
  options: ChemicalOptions; busy: boolean;
  onSave: (notes: string, chemicals: {
    areaSqFt: number | null; site: string | null; areas: { treatedArea: TreatedArea; areaSqFt: number | null; site: string | null }[];
    items: { productId: string; used: boolean; methodId: string; ratePer1000: number; amount: number; mixName: string | null; treatedArea: TreatedArea }[];
  }) => void;
  onCancel: () => void;
}) {
  const t = useTheme();
  // Older servers send one area and site; it's the lawn's.
  const given = options.areas?.length ? options.areas : [{ treatedArea: "lawn" as TreatedArea, label: TREATED_AREA_LABELS.lawn, areaSqFt: options.areaSqFt, site: options.site }];
  const first = given[0].treatedArea;
  const [areas, setAreas] = useState<Record<string, AreaDraft>>(() => Object.fromEntries(given.map((a) => [a.treatedArea, { size: fmt(a.areaSqFt, 0), site: a.site ?? "" }])));
  const sizeOf = (k: TreatedArea) => areas[k]?.size ?? "";
  const [notes, setNotes] = useState("");
  const [search, setSearch] = useState("");
  const rateFor = (productId: string, methodId: string | null, fallback: number | null) => {
    const p = options.products.find((x) => x.id === productId);
    return ((methodId ? p?.byMethod[methodId] : null) ?? p?.ratePer1000 ?? fallback) ?? 0;
  };
  const amountFor = (rate: number, a: string) => (Number.isFinite(num(a)) ? (rate * num(a)) / 1000 : NaN);
  const [items, setItems] = useState<Item[]>(() => options.items.map((i) => {
    const treatedArea = i.treatedArea ?? first;
    return {
      productId: i.productId, name: i.productName, unit: i.unit, used: true, methodId: i.methodId ?? options.methods[0]?.id ?? "",
      rate: fmt(i.ratePer1000), amount: fmt(i.amount ?? amountFor(i.ratePer1000, fmt(given.find((a) => a.treatedArea === treatedArea)?.areaSqFt, 0))), edited: false, mixName: i.mixName ?? null, treatedArea,
    };
  }));
  const update = (n: number, patch: Partial<Item>) => setItems((list) => list.map((x, j) => (j === n ? { ...x, ...patch } : x)));
  const changeMethod = (n: number, methodId: string) => {
    const it = items[n];
    const rate = rateFor(it.productId, methodId, num(it.rate));
    update(n, { methodId, rate: fmt(rate), amount: it.edited ? it.amount : fmt(amountFor(rate, sizeOf(it.treatedArea))) });
  };
  const changeSize = (k: TreatedArea, size: string) => {
    setAreas((a) => ({ ...a, [k]: { ...(a[k] ?? { site: "" }), size } }));
    setItems((list) => list.map((x) => (x.edited || x.treatedArea !== k ? x : { ...x, amount: fmt(amountFor(num(x.rate), size)) })));
  };
  /** Products moved to another treated area: that area's size works out their amounts (a new area starts blank, to fill in). */
  const moveTo = (pick: (x: Item) => boolean, treatedArea: TreatedArea) => {
    if (!areas[treatedArea]) setAreas((a) => ({ ...a, [treatedArea]: { size: "", site: "" } }));
    setItems((list) => list.map((x) => (pick(x) ? { ...x, treatedArea, amount: x.edited ? x.amount : fmt(amountFor(num(x.rate), sizeOf(treatedArea))) } : x)));
  };
  const add = (id: string) => {
    const p = options.products.find((x) => x.id === id)!;
    const rate = rateFor(id, p.defaultMethodId, p.ratePer1000);
    setItems((list) => [...list, { productId: id, name: p.name, unit: p.unit, used: true, methodId: p.defaultMethodId ?? options.methods[0]?.id ?? "", rate: fmt(rate), amount: fmt(amountFor(rate, sizeOf(first))), edited: false, mixName: null, treatedArea: first }]);
    setSearch("");
  };
  /** A whole mix in one tap: each product at the mix's rate, applied the mix's way (a product already listed takes the mix's). */
  const addMix = (id: string) => {
    const m = options.mixes?.find((x) => x.id === id);
    if (!m) return;
    setItems((list) => {
      let next = [...list];
      for (const mi of m.items) {
        const p = options.products.find((x) => x.id === mi.productId);
        if (!p) continue;
        const at = next.findIndex((x) => x.productId === p.id);
        const treatedArea = at >= 0 ? next[at].treatedArea : first;
        const row: Item = { productId: p.id, name: p.name, unit: p.unit, used: true, methodId: m.methodId ?? p.defaultMethodId ?? options.methods[0]?.id ?? "",
          rate: fmt(mi.ratePer1000), amount: fmt(amountFor(mi.ratePer1000, sizeOf(treatedArea))), edited: false, mixName: m.name, treatedArea };
        next = at >= 0 ? next.map((x, j) => (j === at ? row : x)) : [...next, row];
      }
      return next;
    });
  };
  const setMixUsed = (mixName: string, used: boolean) => setItems((list) => list.map((x) => (x.mixName === mixName ? { ...x, used } : x)));
  const removeMix = (mixName: string) => setItems((list) => list.filter((x) => x.mixName !== mixName));
  const matches = search.trim().length >= 2
    ? options.products.filter((p) => p.name.toLowerCase().includes(search.trim().toLowerCase()) && !items.some((i) => i.productId === p.id)).slice(0, 6)
    : [];
  const bad = items.some((i) => i.used && (!i.methodId || !Number.isFinite(num(i.amount)) || !Number.isFinite(num(i.rate))));
  const methodOptions = options.methods.map((m) => ({ value: m.id, label: m.name }));
  const mixNames = [...new Set(items.filter((i) => i.mixName).map((i) => i.mixName!))];
  // The areas with something on them (or the work order's own, when nothing's used yet), in the usual order.
  const inUse = TREATED_AREAS.filter((k) => items.some((i) => i.used && i.treatedArea === k) || (given.some((a) => a.treatedArea === k) && !items.some((i) => i.used)));
  const shown = inUse.length ? inUse : [first];
  const sizeValue = (k: TreatedArea) => (Number.isFinite(num(sizeOf(k))) && num(sizeOf(k)) > 0 ? num(sizeOf(k)) : null);
  const labelOf = (productId: string) => options.products.find((p) => p.id === productId)?.labelId ?? null;
  const showLabel = (labelId: string) => openLabel(labelId).catch((e) => Alert.alert("Couldn't open the label", (e as Error).message));
  const productRow = (it: Item, n: number, inMix = false) => (
        <View key={`${it.productId}-${n}`} style={{ gap: 6, opacity: it.used ? 1 : 0.55 }}>
          <Divider />
          <Row>
            <Txt style={{ fontWeight: "600", flex: 1 }}>{it.name}</Txt>
            {labelOf(it.productId) ? (
              <Pressable onPress={() => showLabel(labelOf(it.productId)!)} accessibilityRole="button" accessibilityLabel={`Open the label for ${it.name}`} hitSlop={8} style={{ paddingHorizontal: 6, paddingVertical: 6 }}>
                <Txt style={{ color: t.primary, fontWeight: "600" }}>📄 Label</Txt>
              </Pressable>
            ) : null}
            <Pressable accessibilityRole="switch" accessibilityState={{ checked: it.used }} accessibilityLabel={`${it.name} used`}
              onPress={() => update(n, { used: !it.used })} style={{ paddingHorizontal: 10, paddingVertical: 6, borderRadius: 14, backgroundColor: it.used ? t.primary : t.border }}>
              <Txt style={{ color: it.used ? "#fff" : t.text, fontWeight: "600" }}>{it.used ? "Used" : "Not used"}</Txt>
            </Pressable>
          </Row>
          {it.used ? (
            <>
              {!inMix ? <Chips label={`${it.name} treated area`} options={AREA_CHOICES} value={it.treatedArea} onChange={(a) => moveTo((x) => x === it, a)} /> : null}
              <Chips label="How it was applied" options={methodOptions} value={it.methodId} onChange={(m) => changeMethod(n, m)} />
              <Row>
                <View style={{ flex: 1 }}><Input label={`Rate per 1,000 sq ft (${formatRateAmount(1, it.unit).replace(/^1 /, "")})`} keyboardType="decimal-pad" value={it.rate}
                  onChangeText={(v) => update(n, { rate: v, amount: it.edited ? it.amount : fmt(amountFor(num(v), sizeOf(it.treatedArea))) })} /></View>
                <View style={{ flex: 1 }}><Input label="Amount used" keyboardType="decimal-pad" value={it.amount} onChangeText={(v) => update(n, { amount: v, edited: true })} /></View>
              </Row>
            </>
          ) : null}
        </View>
  );

  return (
    <View style={{ gap: 8 }}>
      <Txt style={{ fontWeight: "600" }}>Chemicals applied</Txt>
      <Txt muted>Check what you applied, where and how. Change anything that was different.</Txt>
      {items.map((it, n) => (it.mixName ? null : productRow(it, n)))}
      {mixNames.map((mixName) => {
        const used = items.some((i) => i.mixName === mixName && i.used);
        const notes = options.mixes?.find((m) => m.name === mixName)?.notes;
        return (
          <View key={mixName} style={{ gap: 6 }}>
            <Divider />
            <Row>
              <Txt style={{ fontWeight: "700", flex: 1 }}>Mix: {mixName}</Txt>
              <Pressable accessibilityRole="switch" accessibilityState={{ checked: used }} accessibilityLabel={`${mixName} used`}
                onPress={() => setMixUsed(mixName, !used)} style={{ paddingHorizontal: 10, paddingVertical: 6, borderRadius: 14, backgroundColor: used ? t.primary : t.border }}>
                <Txt style={{ color: used ? "#fff" : t.text, fontWeight: "600" }}>{used ? "Used" : "Not used"}</Txt>
              </Pressable>
            </Row>
            {notes ? <Txt muted>{notes}</Txt> : null}
            {used ? <Chips label={`Mix ${mixName} treated area`} options={AREA_CHOICES} value={items.find((i) => i.mixName === mixName)!.treatedArea} onChange={(a) => moveTo((x) => x.mixName === mixName, a)} /> : null}
            <View style={{ paddingLeft: 10, borderLeftWidth: 3, borderLeftColor: t.border, gap: 6 }}>
              {items.map((it, n) => (it.mixName === mixName ? productRow(it, n, true) : null))}
            </View>
            <Pressable onPress={() => removeMix(mixName)} accessibilityRole="button" accessibilityLabel={`Remove ${mixName}`}><Txt style={{ color: t.primary }}>Remove this mix</Txt></Pressable>
          </View>
        );
      })}
      {(options.mixes?.length ?? 0) > 0 ? (
        <View style={{ gap: 4 }}>
          <Divider />
          <Txt style={{ fontWeight: "600" }}>Add a mix</Txt>
          {options.mixes!.filter((m) => !mixNames.includes(m.name)).map((m) => (
            <Pressable key={m.id} onPress={() => addMix(m.id)} accessibilityRole="button" accessibilityLabel={`Add the ${m.name} mix`} style={{ paddingVertical: 8 }}>
              <Txt style={{ color: t.primary }}>+ {m.name} <Txt muted>({m.items.length} product{m.items.length === 1 ? "" : "s"})</Txt></Txt>
            </Pressable>
          ))}
        </View>
      ) : null}
      <Divider />
      <Input label="Add a product" value={search} onChangeText={setSearch} placeholder="Type a product name" />
      {matches.map((p) => (
        <Pressable key={p.id} onPress={() => add(p.id)} accessibilityRole="button" accessibilityLabel={`Add ${p.name}`} style={{ paddingVertical: 8 }}>
          <Txt style={{ color: t.primary }}>+ {p.name}</Txt>
        </Pressable>
      ))}
      {shown.map((k) => (
        <View key={k} style={{ gap: 4 }}>
          {shown.length > 1 ? <Txt style={{ fontWeight: "600" }}>{TREATED_AREA_LABELS[k]}</Txt> : null}
          <Row>
            <View style={{ flex: 1 }}><Input label="Area treated (sq ft)" keyboardType="number-pad" value={sizeOf(k)} onChangeText={(v) => changeSize(k, v)} /></View>
            <View style={{ flex: 1 }}><Input label="Site" value={areas[k]?.site ?? ""} onChangeText={(v) => setAreas((a) => ({ ...a, [k]: { ...(a[k] ?? { size: "" }), site: v } }))} placeholder={TREATED_AREA_LABELS[k]} /></View>
          </Row>
        </View>
      ))}
      <Input label="Notes about the work (optional)" value={notes} onChangeText={setNotes} multiline placeholder="Applied round 3; gate was open" />
      <Row>
        <View style={{ flex: 1 }}><Button title="Mark completed" busy={busy} disabled={bad}
          onPress={() => onSave(notes, {
            areaSqFt: sizeValue(shown[0]), site: areas[shown[0]]?.site.trim() || null,
            areas: shown.map((k) => ({ treatedArea: k, areaSqFt: sizeValue(k), site: areas[k]?.site.trim() || null })),
            items: items.map((i) => ({ productId: i.productId, used: i.used, methodId: i.methodId, ratePer1000: i.used ? num(i.rate) : 0, amount: i.used ? num(i.amount) : 0, mixName: i.mixName, treatedArea: i.treatedArea })),
          })} /></View>
        <View style={{ flex: 1 }}><Button title="Cancel" kind="secondary" onPress={onCancel} /></View>
      </Row>
      {bad ? <Txt muted>Pick how each product was applied and enter its rate and amount.</Txt> : null}
    </View>
  );
}
