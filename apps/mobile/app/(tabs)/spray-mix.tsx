import { useEffect, useState } from "react";
import { Pressable, View } from "react-native";
import { router } from "expo-router";
import { describeRate, formatAmount, formatEntered, formatRateAmount, productForTank, tankCoversSqFt, totalsByUnit, type EnteredRate } from "@crewdesk/shared";
import { store } from "@/lib/store";
import { useApi } from "@/lib/hooks";
import { Button, Card, Divider, ErrorText, Input, Row, Screen, Txt, useTheme } from "@/components/ui";
import { Chips } from "@/components/chips";

interface Rate { id: string; name: string; ratePer1000: number; entered: EnteredRate | null; methodId: string | null }
interface Product { id: string; name: string; unit: string; applied: "spray" | "dry"; labelId: string | null; rates: Rate[] }
interface MixItem { productId: string; productName: string; unit: string; ratePer1000: number; entered: EnteredRate | null }
interface Mix { id: string; name: string; notes: string | null; methodId: string | null; items: MixItem[] }
interface Data { methods: { id: string; name: string; galPer1000: number | null }[]; products: Product[]; mixes: Mix[]; canOpenOriginal: boolean }
type Row = { key: string; name: string; unit: string; ratePer1000: number; entered: EnteredRate | null };

const PICK_PRODUCTS = "products";
const short = (unit: string) => formatRateAmount(1, unit).replace(/^1 /, "");
const num = (v: string) => (v.trim() === "" ? NaN : Number(v.replace(/,/g, "")));
const tankKey = (methodId: string) => `tank-calculator.tank.${methodId}`;

/**
 * The Spray Mix tab, built on Chemical Tracking: pick a mix (or products), how it's sprayed (each spray method) and
 * the gallons in the tank, and it shows the ground the tank covers and how much of each product goes in, from the
 * same rates per 1,000 sq ft techs record with. The original calculator (its own sheets and per-acre rates) is a
 * button for the owner and the people ticked on the Permissions page.
 */
export default function SprayMix() {
  const t = useTheme();
  const { data, loading, reload, error } = useApi<Data>("/tank-calculator");
  const [pick, setPick] = useState("");
  const [methodId, setMethodId] = useState("");
  const [tank, setTank] = useState("");
  const [chosen, setChosen] = useState<Record<string, string>>({});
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
  if (!data.products.length) {
    return (
      <Screen refreshing={loading} onRefresh={reload}>
        <Card title="Spray Mix Calculator"><Txt muted>No products with rates yet. The office adds them in Chemical Tracking → Products, and tank mixes under Mixes.</Txt></Card>
        {labels}
        {original}
      </Screen>
    );
  }

  const method = spray.find((m) => m.id === methodId) ?? null;
  const sprayProducts = data.products.filter((p) => p.applied === "spray");
  const rateOf = (p: Product, rateId?: string) => p.rates.find((r) => r.id === rateId) ?? p.rates.find((r) => r.methodId === methodId) ?? p.rates[0];
  const rows: Row[] = mix
    ? mix.items.map((i) => ({ key: i.productId, name: i.productName, unit: i.unit, ratePer1000: i.ratePer1000, entered: i.entered }))
    : sprayProducts.filter((p) => chosen[p.id] !== undefined).map((p) => { const r = rateOf(p, chosen[p.id]); return { key: p.id, name: p.name, unit: p.unit, ratePer1000: r.ratePer1000, entered: r.entered }; });
  const gallons = num(tank);
  const covers = tankCoversSqFt(gallons, method?.galPer1000);
  const needed = rows.map((r) => (covers == null ? NaN : productForTank(r.ratePer1000, covers)));
  const totals = totalsByUnit(rows.map((r, i) => ({ product: { unit: short(r.unit) }, needed: needed[i] })));
  const changeTank = (v: string) => {
    setTank(v);
    if (num(v) > 0 && methodId) store.setItemAsync(tankKey(methodId), String(num(v))).catch(() => {});
  };

  return (
    <Screen refreshing={loading} onRefresh={reload}>
      {labels}
      <Txt muted style={{ fontSize: 13 }}>What you&apos;re mixing</Txt>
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
          {sprayProducts.map((p) => {
            const on = chosen[p.id] !== undefined;
            return (
              <View key={p.id} style={{ gap: 6 }}>
                <Divider />
                <Pressable onPress={() => setChosen((c) => { const n = { ...c }; if (on) delete n[p.id]; else n[p.id] = rateOf(p).id; return n; })}
                  accessibilityRole="checkbox" accessibilityState={{ checked: on }} accessibilityLabel={`Mix ${p.name}`} style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 4 }}>
                  <View style={{ width: 22, height: 22, borderRadius: 5, borderWidth: 2, borderColor: on ? t.primary : t.muted, backgroundColor: on ? t.primary : "transparent", alignItems: "center", justifyContent: "center" }}>
                    {on ? <Txt style={{ color: "#fff", fontWeight: "800", fontSize: 13, lineHeight: 15 }}>✓</Txt> : null}
                  </View>
                  <Txt style={{ flex: 1, fontWeight: "600" }}>{p.name}</Txt>
                </Pressable>
                {on && p.rates.length > 1 ? <Chips label={`${p.name} rate`} value={chosen[p.id]} onChange={(id) => setChosen((c) => ({ ...c, [p.id]: id }))} options={p.rates.map((r) => ({ value: r.id, label: r.name }))} /> : null}
              </View>
            );
          })}
        </Card>
      )}
      <Card title={covers != null ? `In ${formatEntered(gallons)} gal` : "In the tank"}>
        {mix?.notes ? <Txt muted>{mix.notes}</Txt> : null}
        {!rows.length ? <Txt muted>{mix ? "This mix has no active products." : "Tick the products you're mixing."}</Txt> : null}
        {rows.map((r, i) => (
          <View key={r.key} style={{ gap: 4, backgroundColor: i % 2 ? t.stripe : "transparent", marginHorizontal: -14, paddingHorizontal: 14, paddingBottom: 6 }}>
            <Divider />
            <Row style={{ alignItems: "flex-start" }}>
              <View style={{ flex: 1 }}>
                <Txt style={{ fontWeight: "600" }}>{r.name}</Txt>
                <Txt muted style={{ fontSize: 12 }}>{describeRate({ amountPer1000: r.ratePer1000, entered: r.entered }, r.unit)}</Txt>
              </View>
              <View style={{ alignItems: "flex-end" }}>
                <Txt style={{ fontSize: 22, fontWeight: "800" }}>{Number.isFinite(needed[i]) ? formatAmount(needed[i]) : "—"}</Txt>
                <Txt muted style={{ fontSize: 12 }}>{short(r.unit)}</Txt>
              </View>
            </Row>
          </View>
        ))}
        {covers != null && rows.length > 1 ? (
          <>
            <Divider />
            <Row><Txt style={{ fontWeight: "700", flex: 1 }}>Total</Txt><View style={{ alignItems: "flex-end" }}>{totals.map((x) => <Txt key={x.unit}><Txt style={{ fontSize: 18, fontWeight: "800" }}>{formatAmount(x.amount)}</Txt> <Txt muted style={{ fontSize: 12 }}>{x.unit}</Txt></Txt>)}</View></Row>
          </>
        ) : null}
      </Card>
      <Txt muted style={{ fontSize: 12 }}>Rates come from Chemical Tracking, the same ones you record with. The office changes them there.</Txt>
      {original}
    </Screen>
  );
}
