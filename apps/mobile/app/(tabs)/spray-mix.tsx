import { useEffect, useState } from "react";
import { Pressable, View } from "react-native";
import { router } from "expo-router";
import {
  ENTRY_UNITS, TYPED_RATE, describeRate, entryUnitOf, entryUnitsFor, formatAmount, formatEntered, formatRateAmount, productForTank, round3,
  tankCoversSqFt, tankRate, tankRateChoices, totalsByUnit, type EnteredRate, type EntryUnit, type RatePer, type SavedTankRate, type TankRate,
} from "@crewdesk/shared";
import { store } from "@/lib/store";
import { useApi } from "@/lib/hooks";
import { Button, Card, Divider, ErrorText, Input, Panes, Row, Screen, Txt, useSplit, useTheme } from "@/components/ui";
import { Chips } from "@/components/chips";

interface Product { id: string; name: string; unit: string; applied: "spray" | "dry"; tank?: boolean; labelId: string | null; labelMaxPer1000: number | null; labelMaxEntered: EnteredRate | null; rates: SavedTankRate[] }
interface MixItem { productId: string; productName: string; unit: string; ratePer1000: number; entered: EnteredRate | null }
interface Mix { id: string; name: string; notes: string | null; methodId: string | null; items: MixItem[] }
interface Data { methods: { id: string; name: string; galPer1000: number | null }[]; products: Product[]; noRates?: Product[]; mixes: Mix[]; canOpenOriginal: boolean }
type Row = { key: string; name: string; unit: string; product: Product | null; mix: { ratePer1000: number; entered: EnteredRate | null } | null; rate: TankRate };
/** A rate being typed: amount, unit and per acre or per 1,000 sq ft. */
type Draft = { amount: string; unit: EntryUnit; per: RatePer };

const PICK_PRODUCTS = "products";
const short = (unit: string) => formatRateAmount(1, unit).replace(/^1 /, "");
const num = (v: string) => (v.trim() === "" ? NaN : Number(v.replace(/,/g, "")));
const tankKey = (methodId: string) => `tank-calculator.tank.${methodId}`;
const enteredOf = (d: Draft | undefined): EnteredRate | null => (d && num(d.amount) > 0 ? { amount: num(d.amount), unit: d.unit, per: d.per } : null);
/** A rate to start typing from: the one in use, as it was typed, else per 1,000 in the product's unit. */
const draftOf = (r: TankRate, unit: string): Draft =>
  r.entered ? { amount: String(r.entered.amount), unit: r.entered.unit, per: r.entered.per }
    : { amount: r.ratePer1000 != null ? String(round3(r.ratePer1000)) : "", unit: entryUnitOf(unit), per: "1000" };

/**
 * The Spray Mix tab, built on Chemical Tracking: pick a saved mix (or products), how it's sprayed (each spray method)
 * and the gallons in the tank, and it shows the ground the tank covers and how much of each product goes in. Each
 * product's rate can be picked for this tank: the mix's, any rate saved on the product, or one typed per acre or per
 * 1,000 sq ft (labels often give a range). Nothing is saved. The original calculator (its own sheets and per-acre
 * rates) is a button for the owner and the people ticked on the Permissions page. On a tablet held sideways the choices
 * sit on the left and what goes in the tank on the right, so the amounts stay in view while picking.
 */
export default function SprayMix() {
  const t = useTheme();
  const split = useSplit();
  const { data, loading, reload, error } = useApi<Data>("/tank-calculator");
  const [pick, setPick] = useState("");
  const [methodId, setMethodId] = useState("");
  const [tank, setTank] = useState("");
  const [ticked, setTicked] = useState<Record<string, boolean>>({});
  const [choice, setChoice] = useState<Record<string, string>>({});
  const [typed, setTyped] = useState<Record<string, Draft>>({});
  const spray = (data?.methods ?? []).filter((m) => m.galPer1000 != null);
  const mix = data?.mixes.find((m) => `mix:${m.id}` === pick) ?? null;

  useEffect(() => {
    if (!data || pick) return;
    setPick(data.mixes[0] ? `mix:${data.mixes[0].id}` : PICK_PRODUCTS);
  }, [data, pick]);
  useEffect(() => {
    if (!data || !pick) return;
    const own = mix?.methodId && spray.some((m) => m.id === mix.methodId) ? mix.methodId : null;
    setMethodId(own ?? (spray.some((m) => m.id === methodId) ? methodId : spray[0]?.id ?? ""));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, pick]);
  // The tank last used with this method, on this phone.
  useEffect(() => {
    if (!methodId) return;
    store.getItemAsync(tankKey(methodId)).then((v) => setTank(Number(v) > 0 ? String(Number(v)) : ""), () => setTank(""));
  }, [methodId]);

  const original = data?.canOpenOriginal ? <Button title="Original calculator" kind="secondary" onPress={() => router.push("/spray-mix-original" as never)} /> : null;
  const labels = <Button title="📄  Product labels" kind="secondary" onPress={() => router.push("/labels" as never)} />;
  if (!data) return <Screen><ErrorText error={error} /></Screen>;
  const all = [...data.products, ...(data.noRates ?? [])].sort((a, b) => a.name.localeCompare(b.name));
  if (!all.length) {
    return (
      <Screen refreshing={loading} onRefresh={reload}>
        <Card title="Spray Mix Calculator"><Txt muted>No products yet. The office adds them in Chemical Tracking → Products, and tank mixes under Mixes.</Txt></Card>
        {labels}
        {original}
      </Screen>
    );
  }

  const method = spray.find((m) => m.id === methodId) ?? null;
  const byId = new Map(all.map((p) => [p.id, p]));
  const tankProducts = all.filter((p) => p.tank ?? p.applied === "spray");
  const rateFor = (productId: string, unit: string, mixRate: Row["mix"]): TankRate => {
    const p = byId.get(productId);
    return tankRate(choice[productId], { unit, mix: mixRate, rates: p?.rates ?? [], typed: enteredOf(typed[productId]), methodId, labelMaxPer1000: p?.labelMaxPer1000 ?? null });
  };
  const rows: Row[] = mix
    ? mix.items.map((i) => { const m = { ratePer1000: i.ratePer1000, entered: i.entered }; return { key: i.productId, name: i.productName, unit: i.unit, product: byId.get(i.productId) ?? null, mix: m, rate: rateFor(i.productId, i.unit, m) }; })
    : tankProducts.filter((p) => ticked[p.id]).map((p) => ({ key: p.id, name: p.name, unit: p.unit, product: p, mix: null, rate: rateFor(p.id, p.unit, null) }));
  const gallons = num(tank);
  const covers = tankCoversSqFt(gallons, method?.galPer1000);
  const needed = rows.map((r) => (covers == null || r.rate.ratePer1000 == null ? NaN : productForTank(r.rate.ratePer1000, covers)));
  const totals = totalsByUnit(rows.map((r, i) => ({ product: { unit: short(r.unit) }, needed: needed[i] })).filter((x) => Number.isFinite(x.needed)));
  const changeTank = (v: string) => {
    setTank(v);
    if (num(v) > 0 && methodId) store.setItemAsync(tankKey(methodId), String(num(v))).catch(() => {});
  };
  const pickRate = (r: Row, value: string) => {
    setChoice((c) => ({ ...c, [r.key]: value }));
    if (value === TYPED_RATE && !typed[r.key]) setTyped((x) => ({ ...x, [r.key]: draftOf(r.rate, r.unit) }));
  };
  const setDraft = (key: string, d: Draft) => setTyped((x) => ({ ...x, [key]: d }));
  const maxText = (p: Product | null) => (p?.labelMaxPer1000 != null ? describeRate({ amountPer1000: p.labelMaxPer1000, entered: p.labelMaxEntered }, p.unit) : "");

  const choices = (
    <>
      {labels}
      <Txt muted style={{ fontSize: 13 }}>What you&apos;re mixing: a saved tank mix brings in its products, rates and spray method, or pick products yourself.</Txt>
      <Chips label="What you're mixing" value={pick} onChange={(v) => setPick(v)}
        options={[...data.mixes.map((m) => ({ value: `mix:${m.id}`, label: m.name })), { value: PICK_PRODUCTS, label: "Pick products" }]} />
      <Txt muted style={{ fontSize: 13 }}>How it&apos;s sprayed</Txt>
      <Chips label="How it's sprayed" value={methodId} onChange={setMethodId} options={spray.map((m) => ({ value: m.id, label: m.name }))} />
      <Card>
        <Input label="Gallons in the tank" value={tank} onChangeText={changeTank} keyboardType="decimal-pad" placeholder="e.g. 100" />
        <Txt muted accessibilityLiveRegion="polite">
          {covers != null ? `${formatEntered(gallons)} gal covers ${Math.round(covers).toLocaleString("en-US")} sq ft (${(covers / 43_560).toFixed(2)} acre) at ${method?.galPer1000} gal per 1,000.` : "Enter the gallons you're mixing."}
        </Txt>
      </Card>
      {!mix && (
        <Card title="Products">
          {tankProducts.map((p) => {
            const on = !!ticked[p.id];
            return (
              <View key={p.id}>
                <Divider />
                <Pressable onPress={() => setTicked((c) => ({ ...c, [p.id]: !on }))}
                  accessibilityRole="checkbox" accessibilityState={{ checked: on }} accessibilityLabel={`Mix ${p.name}`} style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 6 }}>
                  <View style={{ width: 22, height: 22, borderRadius: 5, borderWidth: 2, borderColor: on ? t.primary : t.muted, backgroundColor: on ? t.primary : "transparent", alignItems: "center", justifyContent: "center" }}>
                    {on ? <Txt style={{ color: "#fff", fontWeight: "800", fontSize: 13, lineHeight: 15 }}>✓</Txt> : null}
                  </View>
                  <Txt style={{ flex: 1, fontWeight: "600" }}>{p.name}</Txt>
                </Pressable>
              </View>
            );
          })}
        </Card>
      )}
    </>
  );
  const inTank = (
      <Card title={covers != null ? `In ${formatEntered(gallons)} gal` : "In the tank"}>
        {mix?.notes ? <Txt muted>{mix.notes}</Txt> : null}
        {!rows.length ? <Txt muted>{mix ? "This mix has no active products." : "Tick the products you're mixing."}</Txt> : null}
        {rows.map((r, i) => {
          const d = typed[r.key] ?? draftOf(r.rate, r.unit);
          return (
            // Every other product in yellow, as on the original calculator.
            <View key={r.key} style={{ gap: 6, backgroundColor: i % 2 ? t.stripe : "transparent", marginHorizontal: -14, paddingHorizontal: 14, paddingBottom: 8 }}>
              <Divider />
              <Row style={{ alignItems: "flex-start" }}>
                <View style={{ flex: 1 }}>
                  <Txt style={{ fontWeight: "600" }}>{r.name}</Txt>
                  <Txt muted style={{ fontSize: 12 }}>
                    {r.rate.ratePer1000 != null ? describeRate({ amountPer1000: r.rate.ratePer1000, entered: r.rate.entered }, r.unit) : "Type a rate"}
                    {r.rate.choice === TYPED_RATE && r.rate.ratePer1000 != null ? " (typed for this tank)" : ""}
                  </Txt>
                </View>
                <View style={{ alignItems: "flex-end" }}>
                  <Txt style={{ fontSize: 22, fontWeight: "800" }}>{Number.isFinite(needed[i]) ? formatAmount(needed[i]) : "—"}</Txt>
                  <Txt muted style={{ fontSize: 12 }}>{short(r.unit)}</Txt>
                </View>
              </Row>
              <Chips light label={`${r.name} rate`} value={r.rate.choice} onChange={(v) => pickRate(r, v)} options={tankRateChoices({ unit: r.unit, mix: r.mix, rates: r.product?.rates ?? [] }, false)} />
              {r.rate.choice === TYPED_RATE ? (
                <View style={{ gap: 6 }}>
                  <Input label={`${r.name}: rate for this tank`} value={d.amount} onChangeText={(v) => setDraft(r.key, { ...d, amount: v })} keyboardType="decimal-pad" placeholder="e.g. 3.75" />
                  <Chips light label={`${r.name} unit`} value={d.unit} onChange={(u) => setDraft(r.key, { ...d, unit: u })} options={[...new Set([...entryUnitsFor(r.unit), d.unit])].map((u) => ({ value: u, label: ENTRY_UNITS[u].name }))} />
                  <Chips light label={`${r.name} per`} value={d.per} onChange={(p) => setDraft(r.key, { ...d, per: p })} options={[{ value: "acre" as RatePer, label: "per acre" }, { value: "1000" as RatePer, label: "per 1,000 sq ft" }]} />
                </View>
              ) : null}
              {r.rate.over ? <Txt style={{ color: t.bad, fontWeight: "600" }} accessibilityRole="alert">Over the label maximum of {maxText(r.product)}</Txt>
                : r.product?.labelMaxPer1000 != null ? <Txt muted style={{ fontSize: 12 }}>Label maximum: {maxText(r.product)}</Txt> : null}
            </View>
          );
        })}
        {covers != null && rows.length > 1 ? (
          <>
            <Divider />
            <Row><Txt style={{ fontWeight: "700", flex: 1 }}>Total</Txt><View style={{ alignItems: "flex-end" }}>{totals.map((x) => <Txt key={x.unit}><Txt style={{ fontSize: 18, fontWeight: "800" }}>{formatAmount(x.amount)}</Txt> <Txt muted style={{ fontSize: 12 }}>{x.unit}</Txt></Txt>)}</View></Row>
          </>
        ) : null}
      </Card>
  );
  const footnote = <Txt muted style={{ fontSize: 12 }}>Saved rates come from Chemical Tracking, the same ones you record with; the office changes them there. A rate picked or typed here is for this tank only.</Txt>;
  if (split) return <Panes leftWidth={420} refreshing={loading} onRefresh={reload} left={<>{choices}{footnote}{original}</>} right={inTank} />;
  return (
    <Screen refreshing={loading} onRefresh={reload}>
      {choices}
      {inTank}
      {footnote}
      {original}
    </Screen>
  );
}
