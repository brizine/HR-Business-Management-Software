import { useState } from "react";
import { Linking, Pressable, View } from "react-native";
import { router } from "expo-router";
import { api, fmtDate } from "@/lib/api";
import { askAgreement } from "@/lib/confirm";
import { money, type FieldPhone, type FieldProperty, type FieldVisit } from "@/lib/field";
import { openMap } from "./my-work-orders";
import { EstimateBox } from "./estimate-box";
import { LawnThumb } from "./lawn-picture";
import { PaymentBox } from "./payment-box";
import { mapAvailable } from "./stop-map";
import { Badge, Button, Card, Divider, ErrorText, Input, Row, Txt, useTheme } from "./ui";

const STATUS_WORDS: Record<string, string> = { completed: "Done", skipped: "Skipped", open: "To do", on_site: "On site", cancelled: "Cancelled" };

/** One visit: when, what, who, and the chemicals put down. */
function VisitRow({ v }: { v: FieldVisit }) {
  return (
    <View style={{ gap: 2, paddingVertical: 4 }}>
      <Row>
        <Txt style={{ fontWeight: "600", flex: 1 }}>{v.date ? fmtDate(v.date) : "No date"} · {v.title}</Txt>
        <Badge value={v.status === "completed" ? "completed" : v.status === "on_site" ? "in_progress" : v.status} />
      </Row>
      <Txt muted>WO-{v.number}{v.techs.length ? ` · ${v.techs.join(", ")}` : ""}{v.photos ? ` · ${v.photos} photo${v.photos === 1 ? "" : "s"}` : ""}</Txt>
      {v.services.length ? <Txt muted>{v.services.join(", ")}</Txt> : null}
      {v.chemicals.map((c, i) => <Txt key={i}>🧪 {c.product}: {c.amount}{c.area ? ` (${c.area})` : ""}</Txt>)}
      {v.notes ? <Txt muted>“{v.notes}”</Txt> : null}
    </View>
  );
}

/** Text the customer from the company's number; it lands in the office's Text Messages like any other. */
function TextBox({ propertyId, phone, onDone }: { propertyId: string; phone: FieldPhone; onDone: () => void }) {
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const send = async () => {
    // Agreed to texts switched off for them: asked first, and their yes is recorded as it goes.
    const c = await askAgreement(phone.agreed === false ? { agreed: false, name: phone.who } : null);
    if (!c) return;
    setBusy(true); setError(null);
    try { await api(`/field/properties/${propertyId}/text`, { body: { to: phone.number, body, ...(c === "agreed" ? { agreed: true } : {}) } }); setSent(true); setBody(""); }
    catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <View style={{ gap: 8, paddingVertical: 6 }}>
      <Txt muted>To {phone.who} at {phone.number}, from the company&apos;s number. The office sees it in Text Messages.</Txt>
      <Input label="Message" value={body} onChangeText={(v) => { setBody(v); setSent(false); }} multiline placeholder="Hi, this is your Pro Spray tech. I'm at your property now…" />
      <ErrorText error={error} />
      {sent ? <Txt>Sent.</Txt> : null}
      <Row>
        <View style={{ flex: 1 }}><Button title="Send text" onPress={send} busy={busy} disabled={!body.trim()} /></View>
        <View style={{ flex: 1 }}><Button title="Close" kind="secondary" onPress={onDone} /></View>
      </Row>
    </View>
  );
}

/**
 * A property in the app's Customers tab: where it is and how to get in, the customer to call or text, its notes, what's
 * what's still to do and every visit before (with the chemicals put down). With Manager in "Customers in the app" (Permissions),
 * also the contacts, packages and estimates (and a new estimate); with Admin, the account: balance, invoices and payments.
 */
export function PropertyView({ data, onChanged, startEstimate = false }: {
  data: FieldProperty;
  /** Something changed here (a payment, an estimate): load it again. */
  onChanged?: () => void;
  /** Open the New estimate box straight away (a lead just added). */
  startEstimate?: boolean;
}) {
  const t = useTheme();
  const [texting, setTexting] = useState<string | null>(null);
  const [paying, setPaying] = useState(false);
  const [estimating, setEstimating] = useState(startEstimate);
  const { property: p, customer } = data;
  const access = [p.gateCode ? `Gate code: ${p.gateCode}` : null, p.pets ? `Pets: ${p.pets}` : null, p.accessNotes].filter(Boolean) as string[];
  return (
    <View style={{ gap: 12 }}>
      <Card>
        {/* The customer's info, with the lawn picture (when the property is measured) at the right: tap it to see it full size. */}
        <View style={{ flexDirection: "row", gap: 12, alignItems: "flex-start" }}>
          <View style={{ flex: 1, gap: 4 }}>
            <Row>
              <Txt style={{ fontSize: 20, fontWeight: "700", flex: 1 }}>{customer?.name ?? "No customer"}</Txt>
              {p.inactive ? <Badge value="inactive" /> : null}
            </Row>
            <Pressable onPress={() => openMap(p.address, p.lat, p.lng)} accessibilityRole="link" accessibilityLabel={`Directions to ${p.address}`}>
              <Txt style={{ color: t.primary }}>{p.address}</Txt>
            </Pressable>
            {p.tags.length ? <Txt muted>Tags: {p.tags.map((x) => x.name).join(", ")}</Txt> : null}
            {p.lawnSqft ? <Txt muted>Lawn: {p.lawnSqft.toLocaleString()} sq ft</Txt> : null}
            {data.level !== "employee" && mapAvailable ? (
              <Pressable onPress={() => router.push(`/measure/${p.id}` as never)} accessibilityRole="link">
                <Txt style={{ color: t.primary }}>📐 {p.hasLawnPicture ? "Measure the lawn again" : "Measure the lawn"}</Txt>
              </Pressable>
            ) : null}
            {customer?.prefersCall ? <Txt style={{ fontWeight: "600" }}>Prefers a phone call</Txt> : null}
          </View>
          {p.hasLawnPicture ? <LawnThumb propertyId={p.id} /> : null}
        </View>
        {data.photoCount ? (
          <Row style={{ justifyContent: "flex-start", gap: 16 }}>
            {data.photoCount ? (
              <Pressable onPress={() => router.push({ pathname: "/property-photos/[id]", params: { id: p.id, address: p.address } } as never)} accessibilityRole="link">
                <Txt style={{ color: t.primary }}>📷 Photos at this property ({data.photoCount})</Txt>
              </Pressable>
            ) : null}
          </Row>
        ) : null}
      </Card>

      {data.phones.length ? (
        <Card title="Call or text">
          {data.phones.map((ph) => (
            <View key={`${ph.who}-${ph.number}`} style={{ gap: 6 }}>
              <Txt><Txt style={{ fontWeight: "600" }}>{ph.who}</Txt> · {ph.label}: {ph.number}</Txt>
              <Row>
                <View style={{ flex: 1 }}><Button title="📞 Call" kind="secondary" onPress={() => Linking.openURL(`tel:${ph.number.replace(/[^\d+]/g, "")}`)} /></View>
                <View style={{ flex: 1 }}><Button title="💬 Text" kind="secondary" disabled={!ph.canText} onPress={() => setTexting(ph.number)} /></View>
              </Row>
              {!ph.canText && ph.noTextReason ? <Txt muted style={{ fontSize: 12 }}>{ph.noTextReason}</Txt> : null}
              {texting === ph.number ? <TextBox propertyId={p.id} phone={ph} onDone={() => setTexting(null)} /> : null}
            </View>
          ))}
        </Card>
      ) : null}

      {access.length || p.notes || data.techNotes.length ? (
        <Card title="Getting in and notes">
          {access.map((a, i) => <Txt key={i}>{a}</Txt>)}
          {p.notes ? <Txt>{p.notes}</Txt> : null}
          {data.techNotes.map((n) => <Txt key={n.id}>📌 {n.body}{n.by ? <Txt muted> · {n.by}</Txt> : null}</Txt>)}
        </Card>
      ) : null}

      <Card title={`To do (${data.upcoming.length})`}>
        {data.upcoming.length ? data.upcoming.map((v, i) => <View key={v.id}>{i ? <Divider /> : null}<VisitRow v={v} /></View>) : <Txt muted>Nothing open.</Txt>}
      </Card>

      <Card title={`History (${data.history.length})`}>
        {data.history.length ? data.history.map((v, i) => <View key={v.id}>{i ? <Divider /> : null}<VisitRow v={v} /></View>) : <Txt muted>No visits yet.</Txt>}
      </Card>

      {data.packages ? (
        <Card title="Packages">
          {data.packages.length ? data.packages.map((k, i) => (
            <View key={i} style={{ gap: 2 }}>
              <Row><Txt style={{ fontWeight: "600", flex: 1 }}>{k.name}</Txt><Badge value={k.status} /></Row>
              {k.rounds.map((r, j) => <Txt key={j} muted>{r.name}: {STATUS_WORDS[r.status] ?? r.status}{r.date ? `, ${fmtDate(r.date)}` : ""}</Txt>)}
            </View>
          )) : <Txt muted>No packages.</Txt>}
        </Card>
      ) : null}

      {data.estimates ? (
        <Card title="Estimates">
          {data.estimates.map((e) => (
            <Row key={e.id}>
              <Txt style={{ flex: 1 }}>#{e.number}{e.title ? ` · ${e.title}` : ""}<Txt muted> · {fmtDate(e.date)}</Txt></Txt>
              <Txt muted>{money(e.totalCents)} · {e.status}</Txt>
            </Row>
          ))}
          {!data.estimates.length && !estimating ? <Txt muted>No estimates yet.</Txt> : null}
          {estimating
            ? <EstimateBox propertyId={p.id} onDone={() => onChanged?.()} onClose={() => setEstimating(false)} />
            : <Button title="📝 New estimate" onPress={() => setEstimating(true)} />}
        </Card>
      ) : null}

      {data.contacts ? (
        <Card title="Contacts">
          {data.contacts.length ? data.contacts.map((c, i) => (
            <View key={i} style={{ gap: 2 }}>
              <Txt style={{ fontWeight: "600" }}>{c.name}{c.role ? <Txt muted> · {c.role}</Txt> : null}</Txt>
              {c.phones.length ? <Txt muted>{c.phones.join(" · ")}</Txt> : null}
              {c.email ? <Txt muted>{c.email}</Txt> : null}
            </View>
          )) : <Txt muted>No other contacts.</Txt>}
        </Card>
      ) : null}

      {data.account ? (
        <Card title="Account">
          <Row><Txt>Balance</Txt><Txt style={{ fontWeight: "700" }}>{money(data.account.balanceCents)}</Txt></Row>
          <Row><Txt muted>Prepaid</Txt><Txt muted>{money(data.account.prepaidCents)}</Txt></Row>
          <Row><Txt muted>Not invoiced yet</Txt><Txt muted>{money(data.account.uninvoicedCents)}</Txt></Row>
          {data.account.invoices.length ? <Divider /> : null}
          {data.account.invoices.map((inv) => (
            <Row key={inv.id}>
              <Txt style={{ flex: 1 }}>{inv.number} · {fmtDate(inv.date)}</Txt>
              <Txt muted>{money(inv.totalCents)}{inv.balanceCents ? ` (${money(inv.balanceCents)} due)` : " paid"}</Txt>
            </Row>
          ))}
          {data.account.payments.length ? <Divider /> : null}
          {data.account.payments.map((pay) => (
            <Row key={pay.id}><Txt style={{ flex: 1 }}>Paid {fmtDate(pay.date)} · {pay.method}</Txt><Txt muted>{money(pay.amountCents)}</Txt></Row>
          ))}
          {paying
            ? <PaymentBox propertyId={p.id} onDone={() => onChanged?.()} onClose={() => setPaying(false)} />
            : <Button title="💵 Take a payment" onPress={() => setPaying(true)} />}
        </Card>
      ) : null}
    </View>
  );
}
