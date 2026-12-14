import { Stack, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { Alert, Pressable, View } from "react-native";
import { api } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { useEmailsUnread } from "@/lib/emails";
import { Button, ErrorText, Input, Row, Screen, Txt, useTheme } from "@/components/ui";

/** One customer's emails (newest first): read them, see the answers, and answer one from Crewdesk. */

type Email = {
  id: string; at: string; out: boolean; started: boolean; status: string; subject: string; from: string; to: string | null; said: string; more: boolean;
  how: string | null; files: { id: string; name: string }[]; unread: boolean; answered: boolean; canReply: boolean; why: string | null; sent?: { label?: string } | string | null; by?: string | null;
};
type Thread = { key: string; customer: { id: string; name: string } | null; name: string; address: string | null; earlier: boolean; emails: Email[] };
type Full = { id: string; text: string | null; reply: string | null };

const when = (iso: string) => new Date(iso).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

export default function EmailThread() {
  const t = useTheme();
  const { key, name } = useLocalSearchParams<{ key: string; name?: string }>();
  const conv = useApi<Thread>(key ? `/email-replies/inbox/thread?key=${encodeURIComponent(key)}` : null);
  const { refresh } = useEmailsUnread();
  // Opening it marked its emails read: bring the count on the envelope down.
  useEffect(() => { if (conv.data) refresh(); }, [conv.data?.emails.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const [answering, setAnswering] = useState<{ id: string; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** An email shown in full (only the start of a long one is in the list). */
  const [full, setFull] = useState<Record<string, string>>({});
  const showAll = async (id: string) => {
    try {
      const f = await api<Full>(`/email-replies/${id}`);
      setFull((m) => ({ ...m, [id]: (f.reply || f.text || "").trim() || "(This email has only pictures or formatting: open it on the website.)" }));
    } catch (e) { setError((e as Error).message); }
  };
  const send = async () => {
    if (!answering?.text.trim()) return;
    setBusy(true); setError(null);
    try {
      const r = await api<{ to: string }>(`/email-replies/${answering.id}/reply`, { method: "POST", body: { body: answering.text.trim() } });
      setAnswering(null);
      await conv.reload();
      Alert.alert("Sent", `Your answer went to ${r.to}.`);
    } catch (e) { setError((e as Error).message); }
    setBusy(false);
  };
  const d = conv.data;
  return (
    <Screen refreshing={conv.loading} onRefresh={conv.reload}>
      <Stack.Screen options={{ title: d?.name ?? name ?? "Emails" }} />
      <ErrorText error={conv.error ?? error} />
      {d?.address ? <Txt muted>{d.address}</Txt> : null}
      {d && !d.customer ? <Txt style={{ color: t.warn }}>No customer is picked for these emails yet. Pick one on the website (Emails), then they go on the customer&apos;s timeline.</Txt> : null}
      {(d?.emails ?? []).map((e) => (
        <View key={e.id} style={{ backgroundColor: e.out ? t.bg : t.surface, borderWidth: 1, borderColor: e.unread ? t.primary : t.border, borderRadius: 12, padding: 12, gap: 4 }}>
          <Row>
            <Txt style={{ fontWeight: "700", flex: 1 }} numberOfLines={1}>{e.out ? `${e.by ?? "The office"} → ${e.to ?? ""}` : e.from}</Txt>
            <Txt muted style={{ fontSize: 12 }}>{when(e.at)}</Txt>
          </Row>
          <Txt style={{ fontWeight: "600" }}>{e.subject || "(no subject)"}</Txt>
          {e.how ? <Txt muted style={{ fontSize: 12 }}>{e.how}</Txt> : null}
          <Txt selectable>{full[e.id] ?? e.said}</Txt>
          {e.more && !full[e.id] ? (
            <Pressable onPress={() => showAll(e.id)} accessibilityRole="button"><Txt style={{ color: t.primary }}>Show all</Txt></Pressable>
          ) : null}
          {e.files.length ? <Txt muted style={{ fontSize: 13 }}>📎 {e.files.map((f) => f.name).join(", ")} (open on the website)</Txt> : null}
          {e.answered ? <Txt muted style={{ fontSize: 12 }}>✓ Answered</Txt> : null}
          {!e.out && !e.canReply && e.why ? <Txt muted style={{ fontSize: 12 }}>{e.why}</Txt> : null}
          {e.canReply ? (
            answering?.id === e.id ? (
              <View style={{ gap: 6 }}>
                <Input label="Your answer" value={answering.text} multiline onChangeText={(text) => setAnswering({ id: e.id, text })} placeholder="Thanks, we'll be out Thursday." />
                <Row>
                  <View style={{ flex: 1 }}><Button title="Send" busy={busy} disabled={!answering.text.trim()} onPress={send} /></View>
                  <View style={{ flex: 1 }}><Button title="Cancel" kind="secondary" onPress={() => setAnswering(null)} /></View>
                </Row>
              </View>
            ) : (
              <Button title="Reply" kind="secondary" onPress={() => setAnswering({ id: e.id, text: "" })} />
            )
          ) : null}
        </View>
      ))}
      {d?.earlier ? <Txt muted>Older emails are on the website.</Txt> : null}
    </Screen>
  );
}
