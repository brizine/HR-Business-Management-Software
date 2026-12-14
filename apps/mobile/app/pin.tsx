import { useState } from "react";
import { Alert, Platform } from "react-native";
import { api } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { Button, Card, ErrorText, Input, Screen, Txt } from "@/components/ui";

/**
 * Your tablet PIN: 4 to 6 digits for signing in on a truck tablet while you're clocked in (you clock in on your own
 * phone first). Not 1111 or 1234. Five wrong tries lock PIN sign-in for 15 minutes; your password still works.
 */
export default function PinScreen() {
  const mine = useApi<{ hasPin: boolean }>("/tablets/my-pin");
  const [pin, setPin] = useState("");
  const [again, setAgain] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const save = async () => {
    setError(null); setDone(null);
    if (pin !== again) { setError("The two PINs don't match"); return; }
    setBusy(true);
    try {
      await api("/tablets/my-pin", { method: "PUT", body: { pin } });
      setPin(""); setAgain(""); setDone("Saved. Use it on a truck tablet once you've clocked in.");
      await mine.reload();
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const remove = async () => {
    const go = async () => { await api("/tablets/my-pin", { method: "DELETE" }); setDone("PIN removed."); await mine.reload(); };
    if (Platform.OS === "web") { if (globalThis.confirm?.("Remove your PIN? You won't be able to sign in on a truck tablet with it.")) await go(); return; }
    Alert.alert("Remove your PIN?", "You won't be able to sign in on a truck tablet with it.", [{ text: "Cancel", style: "cancel" }, { text: "Remove", style: "destructive", onPress: go }]);
  };
  return (
    <Screen refreshing={mine.loading} onRefresh={mine.reload}>
      <Card title={mine.data?.hasPin ? "Change your tablet PIN" : "Set a tablet PIN"}>
        <Txt muted>For signing in on a truck tablet: clock in on your phone, then pick your name on the tablet and type this PIN. 4 to 6 digits, not 1111 or 1234.</Txt>
        <Input label="New PIN" value={pin} onChangeText={(v) => setPin(v.replace(/\D/g, ""))} keyboardType="number-pad" secureTextEntry maxLength={6} />
        <Input label="The same PIN again" value={again} onChangeText={(v) => setAgain(v.replace(/\D/g, ""))} keyboardType="number-pad" secureTextEntry maxLength={6} />
        <ErrorText error={error} />
        {done ? <Txt>{done}</Txt> : null}
        <Button title="Save PIN" onPress={save} busy={busy} disabled={pin.length < 4 || again.length < 4} />
        {mine.data?.hasPin ? <Button title="Remove my PIN" kind="secondary" onPress={remove} /> : null}
      </Card>
    </Screen>
  );
}
