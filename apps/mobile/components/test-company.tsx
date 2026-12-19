import { useState } from "react";
import { Alert, Platform, Pressable, Text, View, useWindowDimensions } from "react-native";
import { router } from "expo-router";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useApi } from "@/lib/hooks";
import { useActionQueue } from "@/lib/action-queue";
import { usePhotoQueue } from "@/lib/photo-queue";
import { Button, Card, Txt, useTheme } from "@/components/ui";

type Status =
  | { isTest: true; realCompanyName: string | null; canCopyIn?: boolean }
  | { isTest: false; exists: boolean; name: string | null; canOpen: boolean };

/** What copying the real company's price list into the test company adds, and what it leaves alone. */
type PriceListCopy = {
  from: string; into: string;
  services: { add: string[]; skip: string[] }; packages: { add: string[]; skip: string[] };
  products: { add: string[]; reuse: string[]; addRates: string[] }; mixes: { add: string[]; reuse: string[] };
  methods: { add: string[] }; labels: number;
};
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** "Round 1, Round 2, Aeration and 4 more" */
const someNames = (names: string[], max = 6) => (names.length > max ? `${names.slice(0, max).join(", ")} and ${names.length - max} more` : names.join(", "));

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
  const narrow = useWindowDimensions().width < 500;
  if (!me?.company.isTest) return null;
  return (
    <Pressable onPress={() => router.push("/more" as never)} accessibilityRole="button" accessibilityLabel="You're in the test company. Open More to go back." hitSlop={8}
      style={{ backgroundColor: "#fde047", borderColor: "#f59e0b", borderWidth: 1, borderRadius: 6, paddingHorizontal: narrow ? 4 : 7, paddingVertical: 2 }}>
      <Text allowFontScaling={false} style={{ color: "#422006", fontSize: narrow ? 10 : 12, fontWeight: "800", letterSpacing: narrow ? 0.5 : 1 }}>TEST</Text>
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
      {s.canCopyIn ? <CopyFromReal real={real} /> : null}
      <Button title={`Back to ${real}`} kind="secondary" disabled={busy} onPress={() => switchTo("/auth/test-company/back", real)} />
    </View>
  );
}

/**
 * In the test company, for owners and admins of the real one: bring the real company's services and packages in, with
 * the products and mixes they use and every other active product and mix, so the sample stops and the Chemicals step
 * work like the real thing. A look first; names already here are left alone; product costs stay in the real company.
 */
function CopyFromReal({ real }: { real: string }) {
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<PriceListCopy | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const call = (method: "GET" | "POST") => {
    setBusy(true);
    api<PriceListCopy>("/auth/test-company/copy-from-real", method === "POST" ? { method, body: {} } : {})
      .then((r) => {
        if (method === "GET") { setPreview(r); setDone(null); return; }
        setPreview(null);
        const what = [plural(r.services.add.length, "service"), plural(r.packages.add.length, "package"), plural(r.products.add.length, "product"), plural(r.mixes.add.length, "mix", "mixes")];
        setDone(`Copied ${what.slice(0, -1).join(", ")} and ${what[what.length - 1]} from ${r.from}. Fill today's route again to put the stops on a service with its chemicals.`);
      })
      .catch((e) => tell("That didn't work", (e as Error).message))
      .finally(() => setBusy(false));
  };
  const p = preview;
  const nothing = !!p && !p.services.add.length && !p.packages.add.length && !p.products.add.length && !p.mixes.add.length;
  const line = (label: string, names: string[]) => (names.length ? <Txt key={label}><Txt style={{ fontWeight: "700" }}>{label} ({names.length}):</Txt> {someNames(names)}</Txt> : null);
  return (
    <Card title={`Copy ${real}'s price list`}>
      <Txt muted>Bring {real}&apos;s services and packages in, with the products and mixes they use and every other product and mix, so the sample stops&apos; Chemicals and the Add a product and Add a mix menus work like the real thing. Anything already here by name is left alone. Product costs stay in {real}.</Txt>
      {!p ? <Button title="See what would be copied" kind="secondary" disabled={busy} busy={busy} onPress={() => call("GET")} /> : null}
      {p ? (
        <>
          {nothing ? <Txt>Everything in {p.from} is already here by name, so there&apos;s nothing to copy.</Txt> : <Txt>Copying from {p.from} into {p.into}:</Txt>}
          {line("Services", p.services.add)}
          {line("Packages", p.packages.add)}
          {line("Products", p.products.add)}
          {line("Mixes", p.mixes.add)}
          {line("Application methods", p.methods.add)}
          {p.services.skip.length + p.packages.skip.length + p.products.reuse.length + p.mixes.reuse.length ? (
            <Txt muted>Already here by name, left as they are: {[p.services.skip.length && plural(p.services.skip.length, "service"), p.packages.skip.length && plural(p.packages.skip.length, "package"), p.products.reuse.length && plural(p.products.reuse.length, "product"), p.mixes.reuse.length && plural(p.mixes.reuse.length, "mix", "mixes")].filter(Boolean).join(", ")}.</Txt>
          ) : null}
          {!nothing ? <Button title="Copy them in" disabled={busy} busy={busy} onPress={() => call("POST")} /> : null}
          <Button title={nothing ? "Close" : "Cancel"} kind="secondary" disabled={busy} onPress={() => setPreview(null)} />
        </>
      ) : null}
      {done ? <Txt accessibilityLiveRegion="polite">{done}</Txt> : null}
    </Card>
  );
}
