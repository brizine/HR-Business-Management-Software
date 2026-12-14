import { useEffect, useRef, useState } from "react";
import { KeyboardAvoidingView, Modal, Platform, Pressable, View } from "react-native";
import { api, setConfirmNeededHandler, setConfirmedSession } from "@/lib/api";
import { refreshLockStatus, useAppLock, type LockStatus } from "@/lib/app-lock";
import { Button, Card, ErrorText, Input, Txt, useTheme } from "./ui";

/**
 * "Confirm it's you": on a truck tablet opened with a PIN, anything beyond field work (My Info, documents, reviews,
 * time-off requests, changing the PIN, office tools) asks first for the two-factor code, for people who use two-factor,
 * or the password for everyone else. Then it's open for 15 minutes or until the tablet locks.
 */
export function ConfirmPrompt() {
  const t = useTheme();
  const lock = useAppLock();
  const waiting = useRef<((ok: boolean) => void)[]>([]);
  const [open, setOpen] = useState(false);
  const [entry, setEntry] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const how: LockStatus["confirmWith"] = lock.status?.confirmWith ?? "password";

  useEffect(() => {
    setConfirmNeededHandler(() => new Promise<boolean>((resolve) => {
      waiting.current.push(resolve);
      setOpen(true);
    }));
    return () => setConfirmNeededHandler(null);
  }, []);

  // Two-factor by email: send the code as the box opens.
  const sendCode = async () => {
    setError(null);
    try { const r = await api<{ emailHint: string }>("/app-lock/email-code", { method: "POST", quiet: true }); setSentTo(r.emailHint); }
    catch (e) { setError((e as Error).message); }
  };
  useEffect(() => {
    if (!open) { setEntry(""); setError(null); setSentTo(null); return; }
    refreshLockStatus();
  }, [open]);
  useEffect(() => { if (open && how === "email" && !sentTo) sendCode(); }, [open, how]); // eslint-disable-line react-hooks/exhaustive-deps

  const finish = (ok: boolean) => {
    const all = waiting.current;
    waiting.current = [];
    setOpen(false);
    all.forEach((r) => r(ok));
  };
  const confirm = async () => {
    setBusy(true); setError(null);
    try {
      const r = await api<{ token: string; minutes: number }>("/app-lock/confirm", { body: how === "password" ? { password: entry } : { code: entry.trim() }, quiet: true });
      setConfirmedSession(r.token, r.minutes);
      finish(true);
    } catch (e) { setError((e as Error).message); setEntry(""); } finally { setBusy(false); }
  };

  const words = how === "app" ? "Enter the code from your authenticator app (or a backup code)."
    : how === "email" ? (sentTo ? `We emailed a code to ${sentTo}. Enter it here.` : "Sending a code to your email…")
    : "Enter your Crewdesk password.";
  return (
    <Modal visible={open} transparent animationType="fade" onRequestClose={() => finish(false)} supportedOrientations={["portrait", "landscape"]}>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.45)", justifyContent: "center", padding: 20 }}>
        <View style={{ width: "100%", maxWidth: 440, alignSelf: "center" }}>
          <Card title="Confirm it's you">
            <Txt muted>This is beyond field work, so the tablet checks it's you first. {words}</Txt>
            {how === "password"
              ? <Input label="Password" value={entry} onChangeText={setEntry} secureTextEntry autoFocus autoCapitalize="none" onSubmitEditing={confirm} returnKeyType="go" />
              : <Input label="Code" value={entry} onChangeText={setEntry} autoFocus autoCapitalize="none" keyboardType={how === "email" ? "number-pad" : "default"} onSubmitEditing={confirm} returnKeyType="go" />}
            <ErrorText error={error} />
            <Button title="Confirm" onPress={confirm} busy={busy} disabled={!entry.trim()} />
            {how === "app" ? (
              <Pressable onPress={sendCode} accessibilityRole="button"><Txt style={{ color: t.primary, textAlign: "center" }}>{sentTo ? `Code sent to ${sentTo}` : "Email me a code instead"}</Txt></Pressable>
            ) : how === "email" ? (
              <Pressable onPress={sendCode} accessibilityRole="button"><Txt style={{ color: t.primary, textAlign: "center" }}>Send a new code</Txt></Pressable>
            ) : null}
            <Button title="Cancel" kind="secondary" onPress={() => finish(false)} />
          </Card>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
