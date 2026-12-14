import { useState } from "react";
import { Alert, Platform } from "react-native";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { saveTablet, useTablet } from "@/lib/tablet";
import { Button, Card, ErrorText, Input, Screen, Txt } from "@/components/ui";

/**
 * Truck tablet (Time clock admins): makes this device a truck's tablet. After that, signing out shows "Who's using this
 * tablet?": the people on the clock with a PIN, each signing in with it. Stopping it here (or removing it on the
 * website's Time Clock page) turns it back into an ordinary device.
 */
export default function TabletSetup() {
  const { signOut } = useAuth();
  const tablet = useTablet();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const make = async () => {
    setBusy(true); setError(null);
    try {
      const t = await api<{ id: string; name: string; token: string }>("/tablets", { body: { name } });
      await saveTablet(t);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const stop = async () => {
    const go = async () => {
      if (tablet) await api(`/tablets/${tablet.id}`, { method: "DELETE" }).catch(() => {});
      await saveTablet(null);
    };
    if (Platform.OS === "web") { if (globalThis.confirm?.("Stop using this as a truck tablet?")) await go(); return; }
    Alert.alert("Stop using this as a truck tablet?", "It goes back to signing in with an email and password.", [{ text: "Cancel", style: "cancel" }, { text: "Stop", style: "destructive", onPress: go }]);
  };
  if (tablet === undefined) return <Screen><Txt muted>Loading…</Txt></Screen>;
  return (
    <Screen>
      {tablet ? (
        <Card title={`This is truck tablet "${tablet.name}"`}>
          <Txt muted>When you sign out, it shows the people on the clock with a PIN. Each taps their name and types their PIN.</Txt>
          <Button title="Sign out now" onPress={signOut} />
          <Button title="Stop using as a truck tablet" kind="danger" onPress={stop} />
        </Card>
      ) : (
        <Card title="Make this a truck tablet">
          <Txt muted>For a tablet that stays in a truck. Whoever runs the truck clocks in on their own phone, then signs in here with a short PIN instead of their password. They set the PIN under More → Tablet PIN.</Txt>
          <Input label="Name (the truck)" value={name} onChangeText={setName} placeholder="Truck 12" />
          <ErrorText error={error} />
          <Button title="Make this a truck tablet" onPress={make} busy={busy} disabled={!name.trim()} />
        </Card>
      )}
    </Screen>
  );
}
