import { useEffect, useMemo, useState } from "react";
import { Alert, Platform, Pressable, View } from "react-native";
import { api, fmtDate } from "@/lib/api";
import { money } from "@/lib/field";
import { askAgreement } from "@/lib/confirm";
import { Chips } from "./chips";
import { NewCardField, cardEntryAvailable, confirmCard, startCardSetup, type CardSetup } from "./new-card";
import { Button, Divider, ErrorText, Input, Row, Txt, useTheme } from "./ui";

interface PayContext {
  customer: { id: string; name: string };
  invoices: { id: string; number: number | null; address: string | null; dueDate: string; balanceCents: number; pastDue: boolean; here: boolean }[];
  dueHereCents: number;
  methods: { id: string; label: string; isDefault: boolean; forThisProperty: boolean }[];
  online: boolean;
  textPayLink: { ok: boolean; why: string | null };
  /** Whether the customer agreed to texts, and whether the company requires it (older servers leave it out). */
  textAgreement?: { agreed: boolean; held: boolean };
}

type Way = "cash" | "check" | "onfile" | "newcard" | "link";

const dollars = (cents: number) => (cents / 100).toFixed(2);
const toCents = (s: string) => Math.round(Number(s.replace(/[$,\s]/g, "")) * 100);

/** Asks first (the browser preview has no alert buttons, so it asks the browser's way). */
function confirmThen(title: string, message: string, go: () => void) {
  if (Platform.OS === "web") { if (globalThis.confirm?.(`${title}\n\n${message}`)) go(); return; }
  Alert.alert(title, message, [{ text: "Cancel", style: "cancel" }, { text: "Yes", onPress: go }]);
}

/**
 * Take a payment at a property (Admin in "Customers in the app"): cash, a check, the card or bank account on file, or
 * the pay link texted to the customer. It goes on the invoices ticked, oldest first; anything over stays on their
 * account. A new card goes into Stripe's card box (the number never touches Crewdesk), and can be kept for the property.
 */
export function PaymentBox({ propertyId, onDone, onClose }: { propertyId: string; onDone: () => void; onClose: () => void }) {
  const t = useTheme();
  const [ctx, setCtx] = useState<PayContext | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [amount, setAmount] = useState("");
  const [way, setWay] = useState<Way>("cash");
  const [checkNo, setCheckNo] = useState("");
  const [methodId, setMethodId] = useState<string | null>(null);
  const [linkFor, setLinkFor] = useState<string | null>(null);
  const [setup, setSetup] = useState<CardSetup | null>(null);
  const [cardDone, setCardDone] = useState(false);
  const [keepCard, setKeepCard] = useState(true);
  // Stripe accepted the card (a retry after a failed charge doesn't send it again).
  const [cardSaved, setCardSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);

  useEffect(() => {
    api<PayContext>(`/field/properties/${propertyId}/pay`).then((c) => {
      setCtx(c);
      const here = c.invoices.filter((i) => i.here);
      setPicked(here.map((i) => i.id));
      setAmount(dollars(here.reduce((s, i) => s + i.balanceCents, 0)));
      setMethodId((c.methods.find((m) => m.forThisProperty) ?? c.methods.find((m) => m.isDefault) ?? c.methods[0])?.id ?? null);
      setLinkFor(here[0]?.id ?? c.invoices[0]?.id ?? null);
    }, (e) => setError((e as Error).message));
  }, [propertyId]);

  const pickedTotal = useMemo(() => (ctx?.invoices ?? []).filter((i) => picked.includes(i.id)).reduce((s, i) => s + i.balanceCents, 0), [ctx, picked]);
  const toggle = (id: string) => {
    const next = picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id];
    setPicked(next);
    setAmount(dollars((ctx?.invoices ?? []).filter((i) => next.includes(i.id)).reduce((s, i) => s + i.balanceCents, 0)));
  };
  if (!ctx) return <View style={{ paddingVertical: 6 }}>{error ? <ErrorText error={error} /> : <Txt muted>Loading…</Txt>}</View>;

  const cents = toCents(amount);
  const ways: { value: Way; label: string }[] = [
    { value: "cash", label: "Cash" }, { value: "check", label: "Check" },
    ...(ctx.online && ctx.methods.length ? [{ value: "onfile" as Way, label: "Card on file" }] : []),
    ...(ctx.online && cardEntryAvailable ? [{ value: "newcard" as Way, label: "New card" }] : []),
    ...(ctx.invoices.length ? [{ value: "link" as Way, label: "Text pay link" }] : []),
  ];
  const card = ctx.methods.find((m) => m.id === methodId);

  const take = () => {
    const words = way === "onfile" ? `Charge ${money(cents)} to ${card?.label ?? "the card on file"}?`
      : way === "newcard" ? `Charge ${money(cents)} to the card typed in${keepCard ? " and keep it on file for this property" : ""}?`
      : `Record ${money(cents)} ${way === "check" ? `by check${checkNo ? ` #${checkNo}` : ""}` : "in cash"} from ${ctx.customer.name}?`;
    confirmThen("Take the payment", words, async () => {
      setBusy(true); setError(null);
      try {
        // The typed card goes to Stripe first (never to Crewdesk); Crewdesk then charges it.
        if (way === "newcard" && !cardSaved) { if (!setup) throw new Error("The card box isn't ready yet"); await confirmCard(setup); setCardSaved(true); }
        const r = await api<{ status: string; onInvoicesCents: number; onAccountCents: number; warning: string | null }>(`/field/properties/${propertyId}/pay`, {
          body: {
            method: way, amountCents: cents, reference: way === "check" ? checkNo || undefined : undefined, paymentMethodId: way === "onfile" ? methodId : undefined, invoiceIds: picked,
            ...(way === "newcard" && setup ? { newCard: { setupIntentId: setup.setupIntentId, save: keepCard } } : {}),
          },
        });
        setDone([
          r.status === "pending" ? `${money(cents)} is processing (a bank payment takes a few days).` : `Took ${money(cents)}.`,
          r.onInvoicesCents ? `${money(r.onInvoicesCents)} paid on the invoice${picked.length === 1 ? "" : "s"}.` : null,
          r.onAccountCents ? `${money(r.onAccountCents)} is on their account for the next invoices.` : null,
          r.warning,
        ].filter(Boolean).join(" "));
        onDone();
      } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
    });
  };
  const sendLink = () => {
    const inv = ctx.invoices.find((i) => i.id === linkFor);
    if (!inv) return;
    confirmThen("Text the pay link", `Text ${ctx.customer.name} the link to pay invoice ${inv.number ?? ""} (${money(inv.balanceCents)})?`, async () => {
      // Agreed to texts switched off: asked first, and their yes is recorded before it goes.
      const a = ctx.textAgreement;
      const c = await askAgreement(a ? { agreed: a.agreed, name: ctx.customer.name } : null, { held: a?.held });
      if (!c) return;
      setBusy(true); setError(null);
      try { await api(`/field/properties/${propertyId}/invoices/${inv.id}/text`, { method: "POST", body: c === "agreed" ? { agreed: true } : {} }); setDone(`Texted the pay link for invoice ${inv.number ?? ""}.`); onDone(); }
      catch (e) { setError((e as Error).message); } finally { setBusy(false); }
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
      <Txt style={{ fontWeight: "700", fontSize: 16 }}>Take a payment from {ctx.customer.name}</Txt>
      {ctx.invoices.length ? (
        <View style={{ gap: 4 }}>
          <Txt muted>Open invoices (tick what it pays):</Txt>
          {ctx.invoices.map((i) => (
            <Pressable key={i.id} onPress={() => toggle(i.id)} accessibilityRole="checkbox" accessibilityState={{ checked: picked.includes(i.id) }}
              style={{ flexDirection: "row", gap: 8, paddingVertical: 6, alignItems: "center" }}>
              <Txt style={{ fontSize: 20 }}>{picked.includes(i.id) ? "☑" : "☐"}</Txt>
              <View style={{ flex: 1 }}>
                <Txt>Invoice {i.number ?? ""} · {money(i.balanceCents)}{i.pastDue ? <Txt style={{ color: t.bad }}> · past due</Txt> : null}</Txt>
                <Txt muted style={{ fontSize: 12 }}>Due {fmtDate(i.dueDate)}{i.here ? "" : i.address ? ` · ${i.address}` : ""}</Txt>
              </View>
            </Pressable>
          ))}
        </View>
      ) : <Txt muted>Nothing owed right now. A payment goes on their account for the next invoices.</Txt>}
      <Chips label="How" options={ways} value={way} onChange={(w) => {
        setWay(w);
        if (w === "newcard" && !setup) startCardSetup(propertyId).then(setSetup, (e) => setError((e as Error).message));
      }} />
      {way === "link" ? (
        <>
          {ctx.invoices.length > 1 ? (
            <Chips label="Which invoice" options={ctx.invoices.map((i) => ({ value: i.id, label: `#${i.number ?? ""} ${money(i.balanceCents)}` }))} value={linkFor ?? ""} onChange={setLinkFor} />
          ) : null}
          {ctx.textPayLink.ok ? <Txt muted>Texts the customer the link to pay online, from the company's number.</Txt> : <Txt style={{ color: t.bad }}>{ctx.textPayLink.why}</Txt>}
          <ErrorText error={error} />
          <Row>
            <View style={{ flex: 1 }}><Button title="Text the pay link" onPress={sendLink} busy={busy} disabled={!ctx.textPayLink.ok || !linkFor} /></View>
            <View style={{ flex: 1 }}><Button title="Cancel" kind="secondary" onPress={onClose} /></View>
          </Row>
        </>
      ) : (
        <>
          <Input label="Amount ($)" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" />
          {cents > pickedTotal && pickedTotal > 0 ? <Txt muted>{money(cents - pickedTotal)} more than the invoices ticked: it stays on their account.</Txt> : null}
          {way === "check" ? <Input label="Check number" value={checkNo} onChangeText={setCheckNo} keyboardType="number-pad" /> : null}
          {way === "onfile" ? (
            <Chips label="Card" options={ctx.methods.map((m) => ({ value: m.id, label: m.label }))} value={methodId ?? ""} onChange={setMethodId} />
          ) : null}
          {way === "newcard" ? (setup ? (
            <View style={{ gap: 6 }}>
              <NewCardField onComplete={setCardDone} />
              <Pressable onPress={() => setKeepCard(!keepCard)} accessibilityRole="checkbox" accessibilityState={{ checked: keepCard }} style={{ flexDirection: "row", gap: 8, alignItems: "center", paddingVertical: 4 }}>
                <Txt style={{ fontSize: 20 }}>{keepCard ? "☑" : "☐"}</Txt>
                <Txt style={{ flex: 1 }}>Keep this card on file for this property</Txt>
              </Pressable>
            </View>
          ) : <Txt muted>Opening the card box…</Txt>) : null}
          <ErrorText error={error} />
          <Row>
            <View style={{ flex: 1 }}><Button title={way === "onfile" || way === "newcard" ? `Charge ${money(cents || 0)}` : `Record ${money(cents || 0)}`} onPress={take} busy={busy}
              disabled={!(cents > 0) || (way === "onfile" && !methodId) || (way === "newcard" && (!setup || !cardDone))} /></View>
            <View style={{ flex: 1 }}><Button title="Cancel" kind="secondary" onPress={onClose} /></View>
          </Row>
          {!ctx.online ? <Txt muted style={{ fontSize: 12 }}>Card payments need Stripe set up (Settings → Integrations).</Txt> : null}
        </>
      )}
    </View>
  );
}
