import { useCallback, useEffect, useState } from "react";
import { Pressable, View } from "react-native";
import { ApiError, api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { saveTablet, type TruckTablet } from "@/lib/tablet";
import { Button, Card, ErrorText, Input, Txt, useTheme } from "./ui";

/**
 * A truck tablet's sign-in: "Who's using this tablet?" lists the people on the clock with a PIN; tap your name and type
 * your PIN. `onEmail` switches to the ordinary email and password sign-in.
 */
export function TabletSignIn({ tablet, onEmail }: { tablet: TruckTablet; onEmail: () => void }) {
  const t = useTheme();
  const { completeSignIn } = useAuth();
  const [here, setHere] = useState<{ tablet: { name: string }; company: { name: string }; people: { id: string; name: string }[] } | null>(null);
  const [who, setWho] = useState<{ id: string; name: string } | null>(null);
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    try { setHere(await api("/tablets/here", { tablet: tablet.token })); setError(null); }
    catch (e) {
      // Removed on the website: back to an ordinary device.
      if (e instanceof ApiError && e.code === "tablet_removed") { await saveTablet(null); return; }
      setError((e as Error).message);
    }
  }, [tablet.token]);
  useEffect(() => { load(); const i = setInterval(load, 30_000); return () => clearInterval(i); }, [load]);
  const go = async () => {
    if (!who) return;
    setBusy(true); setError(null);
    try {
      const r = await api<{ token: string }>("/tablets/sign-in", { tablet: tablet.token, body: { token: tablet.token, employeeId: who.id, pin } });
      await completeSignIn(r.token);
    } catch (e) { setError((e as Error).message); setPin(""); } finally { setBusy(false); }
  };
  return (
    <View style={{ gap: 14 }}>
      <View>
        <Txt style={{ fontSize: 28, fontWeight: "800" }}>{who ? `Hi, ${who.name.split(" ")[0]}` : "Who's using this tablet?"}</Txt>
        <Txt muted>{here ? `${here.company.name} · ${here.tablet.name}` : tablet.name}</Txt>
      </View>
      <Card>
        {who ? (
          <>
            <Input label="Your PIN" value={pin} onChangeText={(v) => setPin(v.replace(/\D/g, ""))} keyboardType="number-pad" secureTextEntry maxLength={6} autoFocus />
            <ErrorText error={error} />
            <Button title="Sign in" onPress={go} busy={busy} disabled={pin.length < 4} />
            <Button title="Not me" kind="secondary" onPress={() => { setWho(null); setPin(""); setError(null); }} />
          </>
        ) : (
          <>
            {here?.people.length ? here.people.map((p) => (
              <Pressable key={p.id} onPress={() => setWho(p)} accessibilityRole="button" accessibilityLabel={`Sign in as ${p.name}`}
                style={{ borderWidth: 1, borderColor: t.border, borderRadius: 10, paddingVertical: 14, paddingHorizontal: 14 }}>
                <Txt style={{ fontSize: 18, fontWeight: "600" }}>{p.name}</Txt>
              </Pressable>
            )) : here ? (
              <Txt muted>Nobody can sign in here yet. Clock in on your own phone first, and set a PIN there under More → Tablet PIN.</Txt>
            ) : <Txt muted>Loading…</Txt>}
            <ErrorText error={error} />
            <Button title="Refresh" kind="secondary" onPress={load} />
          </>
        )}
      </Card>
      <Pressable onPress={onEmail} accessibilityRole="button"><Txt style={{ color: t.primary, textAlign: "center" }}>Sign in with email and password instead</Txt></Pressable>
    </View>
  );
}
