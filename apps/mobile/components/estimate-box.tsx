import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, Platform, Pressable, View } from "react-native";
import { router, useFocusEffect } from "expo-router";
import { api } from "@/lib/api";
import { money } from "@/lib/field";
import { askAgreement } from "@/lib/confirm";
import { Chips } from "./chips";
import { mapAvailable } from "./stop-map";
import { Button, Divider, ErrorText, Input, Row, Txt, useTheme } from "./ui";

type Yard = "whole" | "front" | "back";
type Send = "text" | "email" | "both" | "none";
interface Options {
  customer: { id: string; name: string; lead: boolean };
  address: string;
  sizes: { lawnSqFt: number | null; frontSqFt: number | null; backSqFt: number | null; otherSqFt: number | null };
  measured: boolean;
  templates: { id: string; name: string }[];
  packages: { id: string; name: string }[];
  services: { id: string; name: string; followsYard: boolean }[];
  yards: { key: Yard; label: string }[];
  /** A text also says whether the customer agreed to texts and whether that's required (older servers leave them out). */
  send: { text: { ok: boolean; why: string | null; to: string | null; agreed?: boolean; held?: boolean }; email: { ok: boolean; why: string | null; to: string | null } };
}
interface Preview {
  lines: { description: string; quantity: number; visits: number; unitPriceCents: number | null; optional: boolean; recommended: boolean; packageName: string | null }[];
  missing: string[];
  leftOff: string[];
  why: string | null;
  subtotalCents: number;
  discountCents: number;
  taxCents: number;
  totalCents: number;
  optionalCount: number;
}

const sqft = (n: number | null) => (n ? `${n.toLocaleString()} sq ft` : null);
const toNum = (s: string) => { const n = Math.round(Number(s.replace(/[,\s]/g, ""))); return Number.isFinite(n) && n > 0 ? n : null; };

/** Asks first (the browser preview has no alert buttons, so it asks the browser's way). */
function confirmThen(title: string, message: string, go: () => void) {
  if (Platform.OS === "web") { if (globalThis.confirm?.(`${title}\n\n${message}`)) go(); return; }
  Alert.alert(title, message, [{ text: "Cancel", style: "cancel" }, { text: "Yes", onPress: go }]);
}

/** Tick any number of choices (packages, services). */
function Picks({ label, options, picked, onChange }: { label: string; options: { id: string; name: string }[]; picked: string[]; onChange: (ids: string[]) => void }) {
  const t = useTheme();
  return (
    <Row style={{ justifyContent: "flex-start", flexWrap: "wrap", gap: 6 }}>
      {options.map((o) => {
        const on = picked.includes(o.id);
        return (
          <Pressable key={o.id} onPress={() => onChange(on ? picked.filter((x) => x !== o.id) : [...picked, o.id])} accessibilityRole="checkbox" accessibilityState={{ checked: on }} accessibilityLabel={`${label}: ${o.name}`}
            style={{ paddingHorizontal: 12, paddingVertical: 7, borderRadius: 8, borderWidth: 1, borderColor: on ? t.primary : t.border, backgroundColor: on ? t.primary : "transparent" }}>
            <Txt style={{ color: on ? "#fff" : t.text, fontSize: 14 }}>{on ? "✓ " : ""}{o.name}</Txt>
          </Pressable>
        );
      })}
    </Row>
  );
}

/**
 * A new estimate at a property (Manager in "Customers in the app"): start from a template, or pick packages and
 * services; the whole lawn, or the front or back yard only. It's priced from the lawn the way the website's estimate
 * form prices it; a property with no lawn size yet takes one typed here. Then it's texted or emailed to the customer
 * (or saved for the office to send). Measuring the lawn on the map comes with app version 1.2.0.
 */
export function EstimateBox({ propertyId, onDone, onClose }: { propertyId: string; onDone: () => void; onClose: () => void }) {
  const t = useTheme();
  const [o, setO] = useState<Options | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [templateId, setTemplateId] = useState("");
  const [packageIds, setPackageIds] = useState<string[]>([]);
  const [serviceIds, setServiceIds] = useState<string[]>([]);
  const [yard, setYard] = useState<Yard>("whole");
  const [total, setTotal] = useState("");
  const [front, setFront] = useState("");
  const [back, setBack] = useState("");
  const [filter, setFilter] = useState("");
  const [send, setSend] = useState<Send>("none");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [pricing, setPricing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const seq = useRef(0);

  const first = useRef(true);
  // Loaded again on coming back to the screen (after measuring the lawn, say), keeping what was picked.
  useFocusEffect(useCallback(() => {
    api<Options>(`/field/properties/${propertyId}/estimate`).then((r) => {
      setO(r);
      if (first.current) setSend(r.send.text.ok ? "text" : r.send.email.ok ? "email" : "none");
      first.current = false;
    }, (e) => setError((e as Error).message));
  }, [propertyId]));

  const sizes = o && !o.measured && (toNum(total) || toNum(front) || toNum(back)) ? { lawnSqFt: toNum(total), frontSqFt: toNum(front), backSqFt: toNum(back) } : null;
  const picks = { templateId: templateId || null, packageIds, serviceIds, yard, sizes };
  const key = JSON.stringify(picks);
  const anything = !!templateId || packageIds.length > 0 || serviceIds.length > 0;
  // Priced again a moment after each change; the newest answer wins.
  useEffect(() => {
    if (!o || !anything) { setPreview(null); return; }
    const n = ++seq.current;
    setPricing(true);
    const timer = setTimeout(() => {
      api<Preview>(`/field/properties/${propertyId}/estimate`, { body: { ...picks, preview: true } })
        .then((r) => { if (n === seq.current) { setPreview(r); setError(null); } }, (e) => { if (n === seq.current) { setPreview(null); setError((e as Error).message); } })
        .finally(() => { if (n === seq.current) setPricing(false); });
    }, 350);
    return () => clearTimeout(timer);
  }, [key, o]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!o) return <View style={{ paddingVertical: 6 }}>{error ? <ErrorText error={error} /> : <Txt muted>Loading…</Txt>}</View>;

  const via = send === "both" ? ["text", "email"] : send === "none" ? [] : [send];
  const sendOptions: { value: Send; label: string }[] = [
    ...(o.send.text.ok ? [{ value: "text" as Send, label: "Text" }] : []),
    ...(o.send.email.ok ? [{ value: "email" as Send, label: "Email" }] : []),
    ...(o.send.text.ok && o.send.email.ok ? [{ value: "both" as Send, label: "Text and email" }] : []),
    { value: "none", label: "Don't send yet" },
  ];
  const shown = filter.trim() ? o.services.filter((s) => s.name.toLowerCase().includes(filter.trim().toLowerCase())) : o.services;
  const ready = !!preview && !preview.why && preview.lines.length > 0;
  const where = [via.includes("text") && o.send.text.to ? `texted to ${o.send.text.to}` : null, via.includes("email") && o.send.email.to ? `emailed to ${o.send.email.to}` : null].filter(Boolean).join(" and ");

  const save = () => {
    if (!preview) return;
    const words = via.length ? `Send ${o.customer.name} an estimate for ${money(preview.totalCents)}? It will be ${where}.` : `Save an estimate for ${money(preview.totalCents)} for the office to send?`;
    confirmThen(via.length ? "Send the estimate" : "Save the estimate", words, async () => {
      // Texted to a customer whose Agreed to texts is off: asked first, and their yes is recorded before it goes.
      const c = via.includes("text") ? await askAgreement(o.send.text.agreed === false ? { agreed: false, name: o.customer.name } : null, { held: o.send.text.held }) : "send";
      if (!c) return;
      setBusy(true); setError(null);
      try {
        const r = await api<{ number: number; totalCents: number; sent: string[]; sendError: string | null }>(`/field/properties/${propertyId}/estimate`, { body: { ...picks, preview: false, send: via, ...(c === "agreed" ? { agreed: true } : {}) } });
        setDone([
          `Estimate ${r.number} for ${money(r.totalCents)} is saved${r.sent.length ? ` and ${r.sent.map((v) => (v === "text" ? "texted" : "emailed")).join(" and ")} to ${o.customer.name}` : " for the office to send"}.`,
          r.sendError ? `It wasn't sent: ${r.sendError}. The office can send it from Estimates.` : null,
        ].filter(Boolean).join(" "));
        onDone();
      } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
    });
  };

  if (done) return (
    <View style={{ gap: 8, paddingVertical: 6 }}>
      <Txt style={{ fontWeight: "600" }}>✓ {done}</Txt>
      <Button title="Close" kind="secondary" onPress={onClose} />
    </View>
  );
  return (
    <View style={{ gap: 10, paddingVertical: 6 }}>
      <Divider />
      <Txt style={{ fontWeight: "700", fontSize: 16 }}>New estimate for {o.customer.name}</Txt>
      {o.templates.length ? (
        <>
          <Txt muted>Start from a template</Txt>
          <Chips label="Template" options={[{ value: "", label: "None" }, ...o.templates.map((x) => ({ value: x.id, label: x.name }))]} value={templateId} onChange={setTemplateId} />
        </>
      ) : null}
      {o.packages.length ? (
        <>
          <Txt muted>{templateId ? "Add packages" : "Packages"}</Txt>
          <Picks label="Package" options={o.packages} picked={packageIds} onChange={setPackageIds} />
        </>
      ) : null}
      <Txt muted>{templateId || packageIds.length ? "Add services" : "Services"}</Txt>
      {o.services.length > 12 ? <Input label="Find a service" value={filter} onChangeText={setFilter} placeholder="Type part of the name" autoCorrect={false} /> : null}
      <Picks label="Service" options={shown} picked={serviceIds} onChange={setServiceIds} />
      <Txt muted>Where</Txt>
      <Chips label="Yard" options={o.yards.map((y) => ({ value: y.key, label: y.label }))} value={yard} onChange={setYard} />
      {yard !== "whole" ? <Txt muted style={{ fontSize: 12 }}>Whole-lawn services go on the {yard} yard only. One that's already for its own part (flea and tick in the back) keeps it.</Txt> : null}

      {o.measured ? (
        <Txt muted>Lawn: {[sqft(o.sizes.lawnSqFt), o.sizes.frontSqFt ? `front ${sqft(o.sizes.frontSqFt)}` : null, o.sizes.backSqFt ? `back ${sqft(o.sizes.backSqFt)}` : null].filter(Boolean).join(" · ")}</Txt>
      ) : (
        <View style={{ gap: 6 }}>
          <Txt style={{ fontWeight: "600" }}>This property has no lawn size yet</Txt>
          {mapAvailable ? <Button title="📐 Measure it on the map" kind="secondary" onPress={() => router.push(`/measure/${propertyId}` as never)} /> : null}
          <Txt muted style={{ fontSize: 12 }}>{mapAvailable ? "Or type" : "Type"} it in square feet to price by size. It&apos;s saved on the property with the estimate, marked as typed in the app (the office can measure it later).</Txt>
          <Row>
            <View style={{ flex: 1 }}><Input label="Whole lawn" value={total} onChangeText={setTotal} keyboardType="number-pad" /></View>
            <View style={{ flex: 1 }}><Input label="Front" value={front} onChangeText={setFront} keyboardType="number-pad" /></View>
            <View style={{ flex: 1 }}><Input label="Back" value={back} onChangeText={setBack} keyboardType="number-pad" /></View>
          </Row>
        </View>
      )}

      {preview ? (
        <View style={{ gap: 4 }}>
          <Divider />
          {preview.lines.map((l, i) => (
            <Row key={i}>
              <Txt style={{ flex: 1 }}>{l.description}{l.optional ? <Txt muted> · optional{l.recommended ? ", recommended" : ""}</Txt> : null}</Txt>
              <Txt style={{ color: l.unitPriceCents == null ? t.bad : t.text }}>
                {l.unitPriceCents == null ? "No price" : `${money(Math.round(l.quantity * l.unitPriceCents))}${l.visits > 1 ? ` × ${l.visits}` : ""}`}
              </Txt>
            </Row>
          ))}
          <Divider />
          {preview.discountCents ? <Row><Txt muted>Discount</Txt><Txt muted>−{money(preview.discountCents)}</Txt></Row> : null}
          {preview.taxCents ? <Row><Txt muted>Tax</Txt><Txt muted>{money(preview.taxCents)}</Txt></Row> : null}
          <Row><Txt style={{ fontWeight: "700" }}>Total</Txt><Txt style={{ fontWeight: "700" }}>{money(preview.totalCents)}</Txt></Row>
          {preview.optionalCount ? <Txt muted style={{ fontSize: 12 }}>The customer ticks the optional add-ons they want; the total counts the ones that start ticked.</Txt> : null}
          {preview.leftOff.length ? <Txt muted style={{ fontSize: 12 }}>Left off (this lawn has no size for {preview.leftOff.length === 1 ? "it" : "them"}): {preview.leftOff.join(", ")}.</Txt> : null}
          {preview.why ? <Txt style={{ color: t.bad }}>{preview.why}.</Txt> : null}
        </View>
      ) : anything && pricing ? <Txt muted>Pricing…</Txt> : null}

      <Txt muted>Send it</Txt>
      <Chips label="Send" options={sendOptions} value={send} onChange={setSend} />
      {!o.send.text.ok && o.send.text.why ? <Txt muted style={{ fontSize: 12 }}>Not by text: {o.send.text.why}.</Txt> : null}
      {!o.send.email.ok && o.send.email.why ? <Txt muted style={{ fontSize: 12 }}>Not by email: {o.send.email.why}.</Txt> : null}
      <ErrorText error={error} />
      <Row>
        <View style={{ flex: 1 }}><Button title={via.length ? "Send the estimate" : "Save for the office"} onPress={save} busy={busy} disabled={!ready || pricing} /></View>
        <View style={{ flex: 1 }}><Button title="Cancel" kind="secondary" onPress={onClose} /></View>
      </Row>
    </View>
  );
}
