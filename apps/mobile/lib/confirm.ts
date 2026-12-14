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
