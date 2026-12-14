import { useState } from "react";
import { Alert, Platform } from "react-native";
import { api } from "@/lib/api";
import { refreshLockStatus, type LockStatus } from "@/lib/app-lock";
import { useApi } from "@/lib/hooks";
import { Button, Card, ErrorText, Input, Screen, Txt } from "@/components/ui";

/**
 * Your tablet PIN: 4 to 6 digits that open the truck tablet again while you're on the clock (it locks when it's left
 * alone). Not 1111 or 1234. Five wrong tries and the tablet goes back to the usual sign-in. On a tablet opened with a
 * PIN, changing it asks you to confirm it's you first.
 */
export default function PinScreen() {
  const mine = useApi<LockStatus>("/app-lock/status");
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
      await api("/app-lock/pin", { method: "PUT", body: { pin } });
      setPin(""); setAgain(""); setDone("Saved. On a truck tablet, it opens the app again while you're on the clock.");
      await Promise.all([mine.reload(), refreshLockStatus()]);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const remove = async () => {
    const go = async () => {
      try { await api("/app-lock/pin", { method: "DELETE" }); setDone("PIN removed. The tablet will ask for your password instead."); await Promise.all([mine.reload(), refreshLockStatus()]); }
      catch (e) { setError((e as Error).message); }
    };
    if (Platform.OS === "web") { if (globalThis.confirm?.("Remove your PIN? A locked tablet will ask for your password instead.")) await go(); return; }
    Alert.alert("Remove your PIN?", "A locked tablet will ask for your password instead.", [{ text: "Cancel", style: "cancel" }, { text: "Remove", style: "destructive", onPress: go }]);
  };
  return (
    <Screen refreshing={mine.loading} onRefresh={mine.reload}>
      <Card title={mine.data?.hasPin ? "Change your tablet PIN" : "Set a tablet PIN"}>
        <Txt muted>The truck's tablet locks when it's left alone while you're on the clock. This PIN opens it again. Once you clock out, it signs you out, and you sign in the usual way next time. 4 to 6 digits, not 1111 or 1234.</Txt>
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
