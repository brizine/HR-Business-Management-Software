import { useState } from "react";
import { Alert, Platform, Pressable, Text, View } from "react-native";
import { router } from "expo-router";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useApi } from "@/lib/hooks";
import { useActionQueue } from "@/lib/action-queue";
import { usePhotoQueue } from "@/lib/photo-queue";
import { Button, Card, Txt, useTheme } from "@/components/ui";

type Status =
  | { isTest: true; realCompanyName: string | null }
  | { isTest: false; exists: boolean; name: string | null; canOpen: boolean };

/** What filling or clearing today's sample route did (the same answer the website shows). */
type SampleRouteResult = { stops: number; removed: number; kept: number; truck: string; date: string };

function routeWords(r: SampleRouteResult) {
  const kept = r.kept ? ` ${r.kept} you've already started ${r.kept === 1 ? "was" : "were"} left as ${r.kept === 1 ? "it was" : "they were"}.` : "";
  if (!r.stops) return `${r.removed ? `Removed ${r.removed} sample ${r.removed === 1 ? "stop" : "stops"}.` : "There were no sample stops to remove."}${kept}`;
  return `${r.stops} sample ${r.stops === 1 ? "stop" : "stops"} on ${r.truck} today, with you on it.${kept} They're on Today.`;
}

const ask = (title: string, words: string, yes: string, go: () => void) => {
  if (Platform.OS === "web") { if (globalThis.confirm?.(`${title}\n\n${words}`)) go(); return; }
  Alert.alert(title, words, [{ text: "Cancel", style: "cancel" }, { text: yes, onPress: go }]);
};
const tell = (title: string, words: string) => (Platform.OS === "web" ? globalThis.alert?.(`${title}\n\n${words}`) : Alert.alert(title, words));

/**
 * Stop updates and photos still on this phone belong to the company they were taken in, so switching waits until
 * they've gone (sent in the other company they'd be refused and lost).
 */
function useWaitingHere() {
  const { me } = useAuth();
  const actions = useActionQueue(me?.user.id).filter((a) => !a.refused).length;
  const photos = usePhotoQueue().filter((p) => !p.refused).length;
  return { actions, photos, any: actions + photos > 0 };
}

const waitingWords = (w: { actions: number; photos: number }, company: string) => {
  const parts = [w.actions ? `${w.actions} stop ${w.actions === 1 ? "update" : "updates"}` : "", w.photos ? `${w.photos} ${w.photos === 1 ? "photo" : "photos"}` : ""].filter(Boolean);
  return `${parts.join(" and ")} ${w.actions + w.photos === 1 ? "is" : "are"} still on this device waiting for a signal. ${w.actions + w.photos === 1 ? "It has" : "They have"} to reach ${company} before you switch. Try again once ${w.actions + w.photos === 1 ? "it's" : "they've"} gone.`;
};

/** The yellow TEST mark beside the logo while in the test company; tapping it opens More, where the way back is. */
export function TestMark() {
  const { me } = useAuth();
  if (!me?.company.isTest) return null;
  return (
    <Pressable onPress={() => router.push("/more" as never)} accessibilityRole="button" accessibilityLabel="You're in the test company. Open More to go back." hitSlop={8}
      style={{ backgroundColor: "#fde047", borderColor: "#f59e0b", borderWidth: 1, borderRadius: 6, paddingHorizontal: 7, paddingVertical: 2 }}>
      <Text allowFontScaling={false} style={{ color: "#422006", fontSize: 12, fontWeight: "800", letterSpacing: 1 }}>TEST</Text>
    </Pressable>
  );
}

/**
 * On More. In the real company, for the people who can use the test company (as on the website): a button into it.
 * In the test company: what it is, today's sample route (fill or clear) and the way back.
 */
export function TestCompanyCard() {
  const t = useTheme();
  const { me, completeSignIn } = useAuth();
  const status = useApi<Status>(me ? `/auth/test-company?for=${me.user.id}` : null, { quiet: true });
  const waiting = useWaitingHere();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const s = status.data;
  if (!s || !me) return null;

  const switchTo = (path: "/auth/test-company/open" | "/auth/test-company/back", company: string) => {
    if (waiting.any) return tell("Waiting to send", waitingWords(waiting, me.company.name));
    setBusy(true);
    api<{ token: string }>(path, { method: "POST", body: {} })
      .then(async (r) => { await completeSignIn(r.token, { switching: true }); router.replace("/" as never); })
      .catch((e) => tell(`Couldn't open ${company}`, (e as Error).message))
      .finally(() => setBusy(false));
  };

  if (!s.isTest) {
    if (!s.exists || !s.canOpen) return null;
    return (
      <Button title="🧪  Test company" kind="secondary" disabled={busy} busy={busy} onPress={() =>
        ask("Go into the test company?", "Sample customers and test payments only: nothing there is real or reaches your real books. Come back from More.", "Go in", () => switchTo("/auth/test-company/open", s.name ?? "the test company"))} />
    );
  }

  const route = (method: "POST" | "DELETE") => {
    setBusy(true);
    setDone(null);
    api<SampleRouteResult>("/auth/test-company/sample-route", { method, body: method === "POST" ? {} : undefined })
      .then((r) => setDone(routeWords(r)))
      .catch((e) => tell("That didn't work", (e as Error).message))
      .finally(() => setBusy(false));
  };
  const real = s.realCompanyName ?? "the real company";
  return (
    <View style={{ gap: 10, padding: 14, borderRadius: 10, borderWidth: 1, borderColor: "#f59e0b", backgroundColor: t.warnBg }}>
      <Txt style={{ fontWeight: "700", fontSize: 16 }}>🧪 You&apos;re in the test company</Txt>
      <Txt muted>Sample customers and test payments only: nothing here is real or reaches your real books.</Txt>
      <Card title="Today's route">
        <Txt muted>Fill today with stops at the sample customers, on a truck with you on it, to try Today, the map and the stop buttons. Filling again starts it over; stops you&apos;ve started are left alone.</Txt>
        <Button title="Fill today's route" disabled={busy} busy={busy} onPress={() => route("POST")} />
        <Button title="Clear the sample stops" kind="secondary" disabled={busy} onPress={() => route("DELETE")} />
        {done ? <Txt accessibilityLiveRegion="polite">{done}</Txt> : null}
      </Card>
      <Button title={`Back to ${real}`} kind="secondary" disabled={busy} onPress={() => switchTo("/auth/test-company/back", real)} />
    </View>
  );
}
