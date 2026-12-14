import { useState } from "react";
import { Pressable, View } from "react-native";
import { router } from "expo-router";
import { api } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { Chips } from "@/components/chips";
import { Button, Card, ErrorText, Input, Row, Screen, Txt, useTheme } from "@/components/ui";

type Match = { propertyId: string; address: string; customerName: string; why: string };
const blank = { firstName: "", lastName: "", phone: "", email: "", street: "", city: "", state: "OK", zip: "", source: "", note: "" };

/** "(405) 555-1234" as it's typed. */
function phoneTyping(v: string) {
  const d = v.replace(/\D/g, "").slice(0, 10);
  if (d.length < 4) return d;
  if (d.length < 7) return `(${d.slice(0, 3)}) ${d.slice(3)}`;
  return `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;
}

/**
 * A new lead from the field (Manager in "Customers in the app"): their name, a phone number or an email, and the
 * service address. It goes on the Customers list as a lead with the property, and the New estimate box opens on it.
 * Someone already on file at that street or with that number is shown first, so the same person isn't added twice.
 */
export default function NewLead() {
  const t = useTheme();
  const sources = useApi<{ leadSources?: string[] }>("/employees/menus").data?.leadSources ?? [];
  const [f, setF] = useState(blank);
  const [textOk, setTextOk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [matches, setMatches] = useState<Match[] | null>(null);
  const set = (k: keyof typeof blank) => (v: string) => { setF({ ...f, [k]: k === "phone" ? phoneTyping(v) : v }); setMatches(null); };

  const add = async (anyway: boolean) => {
    setError(null);
    if (!f.firstName.trim() && !f.lastName.trim()) return setError("Enter their name");
    if (!f.phone.trim() && !f.email.trim()) return setError("Enter a phone number or an email, so the estimate can be sent");
    if (!f.street.trim()) return setError("Enter the service address");
    setBusy(true);
    try {
      const r = await api<{ matches?: Match[]; propertyId?: string }>("/field/leads", { body: { ...f, textConsent: textOk, anyway } });
      if (r.matches) { setMatches(r.matches); return; }
      router.replace({ pathname: "/property/[id]", params: { id: r.propertyId!, estimate: "1" } } as never);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <Screen>
      <Card title="New lead">
        <Txt muted>They go on the Customers list as a lead, with this address as their property. They become a customer when they accept an estimate.</Txt>
        <Row>
          <View style={{ flex: 1 }}><Input label="First name" value={f.firstName} onChangeText={set("firstName")} autoCapitalize="words" /></View>
          <View style={{ flex: 1 }}><Input label="Last name" value={f.lastName} onChangeText={set("lastName")} autoCapitalize="words" /></View>
        </Row>
        <Input label="Cell phone" value={f.phone} onChangeText={set("phone")} keyboardType="phone-pad" />
        <Input label="Email" value={f.email} onChangeText={set("email")} keyboardType="email-address" autoCapitalize="none" autoCorrect={false} />
        <Input label="Service address *" value={f.street} onChangeText={set("street")} autoCapitalize="words" />
        <Row>
          <View style={{ flex: 2 }}><Input label="City" value={f.city} onChangeText={set("city")} autoCapitalize="words" /></View>
          <View style={{ flex: 1 }}><Input label="State" value={f.state} onChangeText={(v) => set("state")(v.toUpperCase().slice(0, 2))} autoCapitalize="characters" /></View>
          <View style={{ flex: 1.3 }}><Input label="ZIP" value={f.zip} onChangeText={set("zip")} keyboardType="number-pad" /></View>
        </Row>
        {sources.length ? (
          <>
            <Txt muted style={{ fontSize: 13 }}>How they heard about us</Txt>
            <Chips label="How they heard about us" options={[{ value: "", label: "Not asked" }, ...sources.map((s) => ({ value: s, label: s }))]} value={f.source} onChange={set("source")} />
          </>
        ) : null}
        <Input label="Note for the office (optional)" value={f.note} onChangeText={set("note")} multiline placeholder="Wants it before spring, dog in the back yard…" />
        <Pressable onPress={() => setTextOk(!textOk)} accessibilityRole="checkbox" accessibilityState={{ checked: textOk }} style={{ flexDirection: "row", gap: 8, alignItems: "center", paddingVertical: 4 }}>
          <Txt style={{ fontSize: 20 }}>{textOk ? "☑" : "☐"}</Txt>
          <Txt style={{ flex: 1 }}>They said yes to texts about their service at this number</Txt>
        </Pressable>
        <ErrorText error={error} />
        {matches ? (
          <View style={{ gap: 8, padding: 10, borderRadius: 8, borderWidth: 1, borderColor: t.border }}>
            <Txt style={{ fontWeight: "600" }}>Already on file?</Txt>
            {matches.map((m) => (
              <Pressable key={m.propertyId} onPress={() => router.replace(`/property/${m.propertyId}` as never)} accessibilityRole="link">
                <Txt style={{ color: t.primary }}>{m.customerName} · {m.address}</Txt>
                <Txt muted style={{ fontSize: 12 }}>{m.why}. Tap to open it.</Txt>
              </Pressable>
            ))}
            <Button title="Not them: add the new lead" kind="secondary" onPress={() => add(true)} busy={busy} />
          </View>
        ) : (
          <Button title="Add the lead and start an estimate" onPress={() => add(false)} busy={busy} />
        )}
      </Card>
    </Screen>
  );
}
