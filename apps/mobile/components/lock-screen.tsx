import { useEffect, useState } from "react";
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, View } from "react-native";
import { useAuth } from "@/lib/auth";
import { canCheckOffline, unlock, useAppLock } from "@/lib/app-lock";
import { refreshClock } from "@/lib/clock";
import { Button, Card, ErrorText, Input, Txt, useTheme } from "./ui";

/**
 * A truck tablet locked while its person is on the clock: their PIN opens it again (or their password, with no PIN).
 * Clocked out in the meantime, too many wrong PINs, or "Not you? Sign out" go back to the usual sign-in.
 */
export function LockScreen() {
  const { me, signOut } = useAuth();
  const lock = useAppLock();
  const t = useTheme();
  const [usePassword, setUsePassword] = useState(false);
  const [entry, setEntry] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [offlinePin, setOfflinePin] = useState(false);
  const visible = !!me && lock.locked;
  useEffect(() => {
    if (!visible) { setEntry(""); setError(null); setUsePassword(false); return; }
    if (me) canCheckOffline(me.user.id).then(setOfflinePin);
  }, [visible, me]);
  // No PIN set (as far as we know, or as the server says): the password it is.
  const hasPin = lock.status ? lock.status.hasPin : offlinePin;
  const password = usePassword || !hasPin;
  const first = me?.user.firstName ?? "";

  const open = async () => {
    if (!me) return;
    setBusy(true); setError(null);
    const r = await unlock(me.user.id, password ? { password: entry } : { pin: entry });
    setBusy(false);
    setEntry("");
    if (r.ok) { refreshClock(); return; }
    if (r.code === "clocked_out") return signOut("You've clocked out, so sign in the usual way.");
    if (r.code === "pin_locked") return signOut("Too many wrong PINs. Sign in with your email and password.");
    if (r.code === "no_pin") { setUsePassword(true); setError("You haven't set a PIN. Use your password."); return; }
    setError(r.error);
  };

  return (
    <Modal visible={visible} animationType="fade" presentationStyle="fullScreen" onRequestClose={() => {}} supportedOrientations={["portrait", "landscape"]}>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1, backgroundColor: t.bg }}>
        <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: "center", padding: 20, gap: 16, width: "100%", maxWidth: 460, alignSelf: "center" }} keyboardShouldPersistTaps="handled">
          <View style={{ alignItems: "center", gap: 4 }}>
            <Txt style={{ fontSize: 44 }} accessibilityLabel="Locked">🔒</Txt>
            <Txt style={{ fontSize: 26, fontWeight: "800" }}>Locked</Txt>
            <Txt muted>{me ? `${me.user.firstName} ${me.user.lastName} · on the clock` : ""}</Txt>
          </View>
          <Card>
            {password ? (
              <Input label="Your password" value={entry} onChangeText={setEntry} secureTextEntry autoFocus autoCapitalize="none" onSubmitEditing={open} returnKeyType="go" />
            ) : (
              <Input label="Your PIN" value={entry} onChangeText={(v) => setEntry(v.replace(/\D/g, ""))} keyboardType="number-pad" secureTextEntry maxLength={6} autoFocus onSubmitEditing={open} returnKeyType="go"
                style={{ fontSize: 28, letterSpacing: 8, textAlign: "center", paddingVertical: 12, borderWidth: 1, borderColor: t.border, borderRadius: 10, color: t.text, backgroundColor: t.surface }} />
            )}
            <ErrorText error={error} />
            <Button title="Open" onPress={open} busy={busy} disabled={password ? !entry : entry.length < 4} />
            {hasPin ? (
              <Pressable onPress={() => { setUsePassword(!usePassword); setEntry(""); setError(null); }} accessibilityRole="button">
                <Txt style={{ color: t.primary, textAlign: "center" }}>{usePassword ? "Use my PIN" : "Use my password instead"}</Txt>
              </Pressable>
            ) : (
              <Txt muted style={{ fontSize: 12, textAlign: "center" }}>Set a PIN under More → Tablet PIN to open it faster.</Txt>
            )}
          </Card>
          <Button title={`Not ${first}? Sign out`} kind="secondary" onPress={() => signOut()} />
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}
