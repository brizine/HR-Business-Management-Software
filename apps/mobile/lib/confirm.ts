import { Alert, Platform } from "react-native";

/** Asks first: an alert with Cancel and `yes` on a phone; the browser's own question in the preview (it has no alert buttons). */
export function confirmThen(title: string, message: string, yes: string, go: () => void) {
  if (Platform.OS === "web") { if (globalThis.confirm?.(`${title}\n\n${message}`)) go(); return; }
  Alert.alert(title, message, [{ text: "Cancel", style: "cancel" }, { text: yes, onPress: go }]);
}

/** Says something with an OK (the browser's own message in the preview). */
export function tell(title: string, message: string) {
  if (Platform.OS === "web") { globalThis.alert?.(`${title}\n\n${message}`); return; }
  Alert.alert(title, message);
}

/** Whether whoever a text goes to agreed to texts (from the server; older servers leave it out, and nothing is asked). */
export type TextAgreement = { agreed: boolean; name: string; contact?: boolean } | null | undefined;
/** "agreed": record that they agreed, then send. "send": send as it is. null: go back. */
export type AgreementChoice = "agreed" | "send" | null;

/**
 * Before a text goes to someone whose Agreed to texts is switched off, so it isn't overlooked: switch it on (when
 * they've told you yes) and send, send without it, or go back. `held`: the company texts invoices and estimates only to
 * people who agreed, so there's no sending without it.
 */
export function askAgreement(who: TextAgreement, o: { held?: boolean } = {}): Promise<AgreementChoice> {
  if (!who || who.agreed) return Promise.resolve("send");
  const title = `Has ${who.name} agreed to texts?`;
  const message = `Agreed to texts is switched off for ${who.name}${who.contact ? ", a contact on this account" : ""}. Switch it on only if they've told you yes: your name and the time go on their record.${o.held ? "\n\nYour settings send invoices and estimates by text only to people who agreed, so without it this won't go by text." : ""}`;
  if (Platform.OS === "web") {
    if (globalThis.confirm?.(`${title}\n\n${message}\n\nOK: they agreed (switch it on and send).`)) return Promise.resolve("agreed");
    if (o.held) return Promise.resolve(null);
    return Promise.resolve(globalThis.confirm?.("Send without it?") ? "send" : null);
  }
  return new Promise((resolve) => {
    Alert.alert(title, message, [
      { text: "Go back", style: "cancel", onPress: () => resolve(null) },
      ...(o.held ? [] : [{ text: "Send without it", onPress: () => resolve("send" as const) }]),
      { text: "They agreed", onPress: () => resolve("agreed" as const) },
    ], { cancelable: true, onDismiss: () => resolve(null) });
  });
}
