import { router } from "expo-router";
import { useState } from "react";
import { Pressable, TextInput, View } from "react-native";
import { textInitials } from "@crewdesk/shared";
import { useApi } from "@/lib/hooks";
import { Card, ErrorText, Panes, Row, Screen, Txt, useSplit, useTheme } from "@/components/ui";
import { EmailConversation } from "@/components/email-conversation";

/**
 * Emails (the Emails inbox on the website): customers' emails and the office's answers, a conversation per
 * customer (or per sender while no customer is picked), newest first. For Customers & billing managers. On a tablet held
 * sideways the list stays on the left and the open conversation is beside it.
 */

type ThreadRow = {
  key: string; at: string; count: number; unread: number; customer: { id: string; name: string } | null; name: string; address: string | null;
  last: { id: string; out: boolean; from: string; subject: string; said: string; status: string; files: boolean; sent?: string | null };
};
type List = { total: number; unread: number; unmatched: number; on: boolean; threads: ThreadRow[] };
type Filter = "all" | "unread" | "unmatched";

const shortWhen = (iso: string) => { const d = new Date(iso); return d.toDateString() === new Date().toDateString() ? d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : d.toLocaleDateString([], { month: "short", day: "numeric" }); };

export default function Emails() {
  const t = useTheme();
  const split = useSplit();
  // `first`: the key it was opened with, so filing it to a customer (a new key) doesn't open it afresh.
  const [opened, setOpened] = useState<{ key: string; first: string; name: string } | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [q, setQ] = useState("");
  const [search, setSearch] = useState("");
  const list = useApi<List>(`/email-replies/inbox?filter=${filter}${search ? `&q=${encodeURIComponent(search)}` : ""}`);
  const d = list.data;
  const label = (k: Filter) => (k === "all" ? "All" : k === "unread" ? `Unread${d?.unread ? ` (${d.unread})` : ""}` : `Needs a customer${d?.unmatched ? ` (${d.unmatched})` : ""}`);
  const open = (th: ThreadRow) => (split ? setOpened({ key: th.key, first: th.key, name: th.name }) : router.push({ pathname: "/emails/thread", params: { key: th.key, name: th.name } } as never));
  const listed = (
    <>
      <Row style={{ gap: 6, justifyContent: "flex-start", flexWrap: "wrap" }}>
        {(["all", "unread", "unmatched"] as const).map((k) => (
          <Pressable key={k} onPress={() => setFilter(k)} accessibilityRole="tab" accessibilityState={{ selected: filter === k }}
            style={{ paddingVertical: 8, paddingHorizontal: 14, borderRadius: 10, borderWidth: 1, borderColor: filter === k ? t.primary : t.border, backgroundColor: filter === k ? t.primary : t.surface }}>
            <Txt style={{ color: filter === k ? "#fff" : t.text, fontWeight: "600" }}>{label(k)}</Txt>
          </Pressable>
        ))}
      </Row>
      <TextInput value={q} onChangeText={(v) => { setQ(v); if (!v) setSearch(""); }} onSubmitEditing={() => setSearch(q.trim())} returnKeyType="search" placeholder="Search emails or customers" placeholderTextColor={t.muted}
        accessibilityLabel="Search emails or customers" autoCapitalize="none"
        style={{ borderWidth: 1, borderColor: t.border, borderRadius: 10, backgroundColor: t.surface, color: t.text, paddingHorizontal: 12, paddingVertical: 10, fontSize: 16 }} />
      <ErrorText error={list.error} />
      {(d?.threads ?? []).map((th) => (
        <Pressable key={th.key} onPress={() => open(th)} accessibilityRole="button" accessibilityState={{ selected: split && opened?.key === th.key }} accessibilityLabel={`${th.name}${th.unread ? `, ${th.unread} unread` : ""}`}
          style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 12, backgroundColor: split && opened?.key === th.key ? `${t.primary}1f` : t.surface, borderWidth: split && opened?.key === th.key ? 2 : 1, borderColor: th.unread || (split && opened?.key === th.key) ? t.primary : t.border, borderRadius: 12, padding: 12, opacity: pressed ? 0.7 : 1 })}>
          <View style={{ width: 42, height: 42, borderRadius: 21, backgroundColor: t.bg, alignItems: "center", justifyContent: "center" }}>
            <Txt style={{ fontWeight: "700" }}>{textInitials(th.name)}</Txt>
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            <Row>
              <Txt style={{ fontWeight: th.unread ? "700" : "600", flex: 1 }} numberOfLines={1}>{th.name}{th.count > 1 ? <Txt muted> ({th.count})</Txt> : null}</Txt>
              <Txt muted style={{ fontSize: 12 }}>{shortWhen(th.at)}</Txt>
            </Row>
            <Txt style={{ fontSize: 14, fontWeight: th.unread ? "600" : "400" }} numberOfLines={1}>{th.last.subject || "(no subject)"}</Txt>
            <Txt muted style={{ fontSize: 13 }} numberOfLines={1}>{th.last.sent ? `${th.last.sent} · ` : th.last.out ? "You: " : ""}{th.last.said}</Txt>
            {!th.customer ? <Txt style={{ color: t.warn, fontSize: 12 }}>Needs a customer: open it to pick one</Txt> : null}
          </View>
          {th.unread > 0 ? (
            <View style={{ minWidth: 22, height: 22, borderRadius: 11, backgroundColor: t.bad, alignItems: "center", justifyContent: "center", paddingHorizontal: 5 }}>
              <Txt style={{ color: "#fff", fontSize: 12, fontWeight: "700" }}>{th.unread}</Txt>
            </View>
          ) : null}
        </Pressable>
      ))}
      {d && !d.threads.length ? <Txt muted>{search ? "No emails match." : filter === "unread" ? "Nothing unread." : filter === "unmatched" ? "Every email has its customer." : "No emails yet."}</Txt> : null}
    </>
  );
  if (split) {
    return (
      <Panes leftWidth={400} refreshing={list.loading} onRefresh={list.reload} rightScrolls={false} left={listed}
        right={opened ? <EmailConversation key={opened.first} convKey={opened.first} name={opened.name} embedded onKeyChange={(key) => setOpened((o) => (o ? { ...o, key } : o))} onChanged={() => { void list.reload(); }} />
          : <Screen full><Card><Txt muted>Pick a conversation on the left to open it here.</Txt></Card></Screen>} />
    );
  }
  return <Screen refreshing={list.loading} onRefresh={list.reload}>{listed}</Screen>;
}
