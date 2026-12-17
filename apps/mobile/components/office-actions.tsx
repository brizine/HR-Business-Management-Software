import { router } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { confirmThen, tell } from "@/lib/confirm";
import { api } from "@/lib/api";
import { Button, Input, Row, Txt, useTheme } from "./ui";
import { Chips } from "./chips";

/** The office's actions on the phone (Customers & billing managers): the same as on the website, through the same server checks. */

const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const short = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" });
/** The next two weeks from today, as day choices ("Today", "Tomorrow", then "Wed, Dec 16"…). */
export function dayChoices(today: string, days = 14, not?: string | null) {
  return Array.from({ length: days }, (_, i) => addDays(today, i)).filter((d) => d !== not)
    .map((d) => ({ value: d, label: d === today ? "Today" : d === addDays(today, 1) ? "Tomorrow" : short(d) }));
}
export type Lane = { value: string; label: string };
/** Crews ("c:<id>") and people ("p:<id>") a stop can be given to. */
export function laneChoices(crews: { id: string; name: string }[], people: { id: string; firstName: string; lastName?: string | null }[]): Lane[] {
  return [...crews.map((c) => ({ value: `c:${c.id}`, label: c.name })), ...people.map((p) => ({ value: `p:${p.id}`, label: [p.firstName, p.lastName].filter(Boolean).join(" ") }))];
}
const say = (e: unknown) => tell("Couldn't do that", (e as Error).message);

/**
 * What the office can do with one scheduled stop: open its property, move it to another day (it keeps its crew and
 * comes off its route; one on site or stopped goes back to not started, keeping the time worked), give it to another
 * crew or person, or put it back on the waiting list. Nothing is sent to the customer.
 */
export function StopActions({ visitId, propertyId, date, today, lanes, done, onDone }: {
  visitId: string; propertyId: string | null; date: string; today: string; lanes: Lane[]; done: boolean; onDone: () => void;
}) {
  const t = useTheme();
  const [mode, setMode] = useState<null | "day" | "lane">(null);
  const [day, setDay] = useState<string>("");
  const [lane, setLane] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const key = `v:${visitId}`;
  const run = async (fn: () => Promise<unknown>) => { setBusy(true); try { await fn(); setMode(null); onDone(); } catch (e) { say(e); } setBusy(false); };
  return (
    <View style={{ gap: 8, paddingTop: 6 }}>
      <Row style={{ flexWrap: "wrap", justifyContent: "flex-start", gap: 6 }}>
        {propertyId ? <View style={{ flexGrow: 1 }}><Button title="Open the property" kind="secondary" onPress={() => router.push(`/property/${propertyId}` as never)} /></View> : null}
        {!done ? <View style={{ flexGrow: 1 }}><Button title="Move to another day" kind="secondary" onPress={() => setMode(mode === "day" ? null : "day")} /></View> : null}
        {!done ? <View style={{ flexGrow: 1 }}><Button title="Give it to…" kind="secondary" onPress={() => setMode(mode === "lane" ? null : "lane")} /></View> : null}
        {!done ? <View style={{ flexGrow: 1 }}><Button title="Back to the waiting list" kind="secondary" busy={busy && !mode} onPress={() => confirmThen("Back to the waiting list?", "It comes off this day and its route. The customer isn't told.", "Back to the list",
          () => run(() => api("/dispatch/waitlist", { method: "POST", body: { keys: [key], dueBy: "keep" } })))} /></View> : null}
      </Row>
      {done ? <Txt muted style={{ fontSize: 12 }}>It&apos;s finished, so it stays on this day.</Txt> : null}
      {mode === "day" ? (
        <View style={{ gap: 6, padding: 10, borderRadius: 10, borderWidth: 1, borderColor: t.border }}>
          <Txt style={{ fontWeight: "600" }}>Move it to</Txt>
          <Chips label="Day" value={day} onChange={setDay} options={dayChoices(today, 14, date)} />
          <Txt muted style={{ fontSize: 12 }}>It keeps its truck and comes off its route. The customer isn&apos;t told.</Txt>
          <Button title={day ? `Move to ${short(day)}` : "Pick a day"} disabled={!day} busy={busy} onPress={() => run(() => api("/dispatch/reschedule", { method: "POST", body: { keys: [key], date: day } }))} />
        </View>
      ) : null}
      {mode === "lane" ? (
        <View style={{ gap: 6, padding: 10, borderRadius: 10, borderWidth: 1, borderColor: t.border }}>
          <Txt style={{ fontWeight: "600" }}>Give it to</Txt>
          <Chips label="Truck or person" value={lane} onChange={setLane} options={lanes} />
          <Txt muted style={{ fontSize: 12 }}>A truck brings its people for that day; it comes off its route.</Txt>
          <Button title={lane ? `Give it to ${lanes.find((l) => l.value === lane)?.label}` : "Pick a truck or person"} disabled={!lane} busy={busy}
            onPress={() => run(() => api("/dispatch/assign", { method: "POST", body: lane.startsWith("c:") ? { keys: [key], crewId: lane.slice(2) } : { keys: [key], employeeIds: [lane.slice(2)] } }))} />
        </View>
      ) : null}
    </View>
  );
}

/** Correct a finished (or on-site) stop's times: when they arrived and when they completed it, on its day (another day: the website). */
export function CorrectTimes({ visitId, day, startedAt, completedAt, onDone }: { visitId: string; day: string; startedAt: string | null; completedAt: string | null; onDone: () => void }) {
  const t = useTheme();
  const clock = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "");
  const [open, setOpen] = useState(false);
  const [arrived, setArrived] = useState(clock(startedAt));
  const [finished, setFinished] = useState(clock(completedAt));
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  /** "9:40 AM", "9:40am", "13:05" or "9" on the stop's day, as a moment. */
  const at = (s: string): string | null => {
    const m = s.trim().toLowerCase().match(/^(\d{1,2})(?::(\d{2}))?\s*([ap])?\.?m?\.?$/);
    if (!m) return null;
    let h = Number(m[1]); const mm = Number(m[2] ?? 0);
    if (m[3] === "p" && h < 12) h += 12;
    if (m[3] === "a" && h === 12) h = 0;
    if (h > 23 || mm > 59) return null;
    return new Date(`${day}T${String(h).padStart(2, "0")}:${String(mm).padStart(2, "0")}:00`).toISOString();
  };
  const save = async () => {
    const a = at(arrived), f = completedAt || finished.trim() ? at(finished) : null;
    if (!a) return tell("Arrived", "Type a time like 9:40 AM.");
    if (completedAt && !f) return tell("Completed", "Type a time like 10:15 AM.");
    setBusy(true);
    try { await api(`/visits/${visitId}/times`, { method: "PUT", body: { startedAt: a, completedAt: f, note: note.trim() || undefined } }); setOpen(false); onDone(); } catch (e) { say(e); }
    setBusy(false);
  };
  if (!open) return <Button title="Correct times" kind="secondary" onPress={() => setOpen(true)} />;
  return (
    <View style={{ gap: 6, padding: 10, borderRadius: 10, borderWidth: 1, borderColor: t.border }}>
      <Txt style={{ fontWeight: "600" }}>Correct the times</Txt>
      <Row style={{ gap: 8 }}>
        <View style={{ flex: 1 }}><Input label="Arrived" accessibilityLabel="Arrived" value={arrived} onChangeText={setArrived} placeholder="9:40 AM" autoCapitalize="none" /></View>
        {completedAt ? <View style={{ flex: 1 }}><Input label="Completed" accessibilityLabel="Completed" value={finished} onChangeText={setFinished} placeholder="10:15 AM" autoCapitalize="none" /></View> : null}
      </Row>
      <Input label="Why (optional)" accessibilityLabel="Why (optional)" value={note} onChangeText={setNote} placeholder="Forgot to tap Arrived" />
      <Txt muted style={{ fontSize: 12 }}>Times on {short(day)}. What the phone first recorded stays beside them on the website.</Txt>
      <Row>
        <View style={{ flex: 1 }}><Button title="Save the times" busy={busy} onPress={save} /></View>
        <View style={{ flex: 1 }}><Button title="Cancel" kind="secondary" onPress={() => setOpen(false)} /></View>
      </Row>
    </View>
  );
}
