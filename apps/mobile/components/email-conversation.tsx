import { Stack } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, TextInput, View } from "react-native";
import { confirmThen, tell } from "@/lib/confirm";
import { api } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { useEmailsUnread } from "@/lib/emails";
import { Button, ErrorText, Input, Row, Screen, Txt, useTheme } from "./ui";

/**
 * One customer's emails (newest first): read them, see the answers, answer one from Crewdesk, and pick the customer for
 * emails from an address Crewdesk doesn't know. Its own screen on a phone; beside the list on a tablet held sideways
 * (`embedded`), where `onKeyChange` follows the conversation once its customer is picked and `onChanged` refreshes the list.
 */

type Email = {
  id: string; at: string; out: boolean; started: boolean; status: string; subject: string; from: string; to: string | null; said: string; more: boolean;
  how: string | null; files: { id: string; name: string }[]; unread: boolean; answered: boolean; canReply: boolean; why: string | null; sent?: { label?: string } | string | null; by?: string | null;
};
type Thread = { key: string; customer: { id: string; name: string } | null; name: string; address: string | null; earlier: boolean; emails: Email[] };
type Full = { id: string; text: string | null; reply: string | null };

const when = (iso: string) => new Date(iso).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

export function EmailConversation({ convKey, name, embedded, onKeyChange, onChanged }: {
  convKey: string; name?: string; embedded?: boolean; onKeyChange?: (key: string) => void; onChanged?: () => void;
}) {
  const t = useTheme();
  // The conversation's key changes once its customer is picked ("a:<address>" becomes "c:<customer>").
  const [key, setKey] = useState(convKey);
  const conv = useApi<Thread>(key ? `/email-replies/inbox/thread?key=${encodeURIComponent(key)}` : null);
  /** Picking the customer for emails from an address Crewdesk doesn't know. */
  const [find, setFind] = useState("");
  const [found, setFound] = useState<{ id: string; name: string; email?: string | null; status?: string }[]>([]);
  useEffect(() => {
    if (find.trim().length < 2) { setFound([]); return; }
    const timer = setTimeout(() => { api<{ id: string; name: string; email?: string | null; status?: string }[]>(`/properties/customer-search?q=${encodeURIComponent(find.trim())}`).then(setFound, () => setFound([])); }, 300);
    return () => clearTimeout(timer);
  }, [find]);
  const pick = (c: { id: string; name: string }) => confirmThen(`File these emails to ${c.name}?`, "They go on the customer's timeline, and new emails from this address go to them too.", "File them", async () => {
    try {
      const r = await api<{ key: string; moved: number }>("/email-replies/inbox/assign", { method: "POST", body: { key, customerId: c.id } });
      setFind(""); setFound([]); setKey(r.key); onKeyChange?.(r.key); refresh(); onChanged?.();
    } catch (e) { setError((e as Error).message); }
  });
  const { refresh } = useEmailsUnread();
  // Opening it marked its emails read: bring the count on the envelope down.
  useEffect(() => { if (conv.data) { refresh(); onChanged?.(); } }, [conv.data?.emails.length]); // eslint-disable-line react-hooks/exhaustive-deps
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
      onChanged?.();
      tell("Sent", `Your answer went to ${r.to}.`);
    } catch (e) { setError((e as Error).message); }
    setBusy(false);
  };
  const d = conv.data;
  return (
    <Screen full={embedded} refreshing={conv.loading} onRefresh={conv.reload}>
      {embedded ? <Txt style={{ fontSize: 20, fontWeight: "700" }}>{d?.name ?? name ?? ""}</Txt> : <Stack.Screen options={{ title: d?.name ?? name ?? "Emails" }} />}
      <ErrorText error={conv.error ?? error} />
      {d?.address ? <Txt muted>{d.address}</Txt> : null}
      {d && !d.customer ? (
        <View style={{ gap: 6, padding: 10, borderRadius: 12, borderWidth: 1, borderColor: t.warn }}>
          <Txt style={{ color: t.warn, fontWeight: "600" }}>No customer is picked for these emails yet</Txt>
          <TextInput value={find} onChangeText={setFind} placeholder="Find the customer: name or email" placeholderTextColor={t.muted} autoCapitalize="none" accessibilityLabel="Find the customer"
            style={{ borderWidth: 1, borderColor: t.border, borderRadius: 10, backgroundColor: t.surface, color: t.text, paddingHorizontal: 12, paddingVertical: 10, fontSize: 16 }} />
          {found.map((c) => (
            <Pressable key={c.id} onPress={() => pick(c)} accessibilityRole="button" accessibilityLabel={`File to ${c.name}`} style={{ paddingVertical: 8, borderTopWidth: 1, borderTopColor: t.border }}>
              <Txt style={{ fontWeight: "600" }}>{c.name}{c.status === "lead" ? <Txt muted> (lead)</Txt> : null}</Txt>
              {c.email ? <Txt muted style={{ fontSize: 13 }}>{c.email}</Txt> : null}
            </Pressable>
          ))}
          {find.trim().length >= 2 && !found.length ? <Txt muted style={{ fontSize: 13 }}>Nobody matches. A new customer is added on the website.</Txt> : null}
        </View>
      ) : null}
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
