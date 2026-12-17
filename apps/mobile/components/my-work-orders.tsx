import { useEffect, useRef, useState } from "react";
import { router } from "expo-router";
import { Alert, Linking, Platform, Pressable, View } from "react-native";
import * as ImagePicker from "expo-image-picker";
import * as Location from "expo-location";
import { FIELD_NOTE_SCOPES, FIELD_NOTE_SCOPE_LABELS, PHOTO_LABELS, PHOTO_LABEL_NAMES, STOP_ACTION_WORDS, VISIT_STOPPED_LABEL, formatTodoTime, stopWithQueue, visitStopped, visitWorkedMinutes, type FieldNoteScope, type PhotoLabel } from "@crewdesk/shared";
import { WEB_URL, api } from "@/lib/api";
import { useSavedApi } from "@/lib/hooks";
import { useAuth } from "@/lib/auth";
import { doStopAction, dropAction, retryAction, sendWaitingActions, useActionQueue } from "@/lib/action-queue";
import { noSignal, readSaved, writeSaved } from "@/lib/offline-store";
import { CustomLines, useCustomFieldDefs } from "./custom-values";
import { ChemicalsStep, type ChemicalOptions } from "./chemicals-step";
import { VisitFormLines } from "./visit-forms";
import { Chips } from "./chips";
import { addPhotos, dropPhoto, retryPhoto, sendWaitingPhotos, usePhotoQueue } from "@/lib/photo-queue";
import { photoSpot } from "@/lib/photo-spot";
import { photoQueueCounts } from "@crewdesk/shared";
import { Badge, Button, Card, Divider, Input, Row, Txt, useTheme } from "./ui";
import { StopMap, mapAvailable, type MapStop } from "./stop-map";

const day = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" });
const clock = (at: string) => new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
/** "Not finished · stopped at 10:40 AM · 25 min done": a started job stopped for now. */
function stoppedLine(v: { pausedAt?: string | null; startedAt?: string | null; resumedAt?: string | null; workedBeforeMinutes?: number | null }) {
  const worked = Math.round(visitWorkedMinutes({ startedAt: v.startedAt ?? null, pausedAt: v.pausedAt, resumedAt: v.resumedAt, workedBeforeMinutes: v.workedBeforeMinutes }) ?? 0);
  const at = v.pausedAt ? new Date(v.pausedAt) : null;
  const sameDay = at && at.toDateString() === new Date().toDateString();
  const when = at ? (sameDay ? clock(v.pausedAt!) : `${at.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" })} ${clock(v.pausedAt!)}`) : null;
  return [VISIT_STOPPED_LABEL, when ? `stopped ${sameDay ? "at" : "on"} ${when}` : null, worked ? `${worked} min done` : null].filter(Boolean).join(" · ");
}
const plusDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** Directions in the phone's maps app (Apple Maps on iPhone and iPad). */
export function openMap(address: string, lat?: number | null, lng?: number | null) {
  const q = lat != null && lng != null ? `${lat},${lng}` : encodeURIComponent(address);
  Linking.openURL(Platform.OS === "ios" ? `http://maps.apple.com/?q=${q}` : `geo:0,0?q=${q}`).catch(() => Linking.openURL(`https://www.google.com/maps/search/?api=1&query=${q}`));
}

/**
 * Where the phone is, for the application record's GPS stamp: only when location is already
 * allowed (it never asks here), and never holding up the Completed button for long.
 */
async function completionSpot(): Promise<{ lat?: number; lng?: number; accuracy?: number }> {
  try {
    if (!(await Location.getForegroundPermissionsAsync()).granted) return {};
    const recent = await Location.getLastKnownPositionAsync({ maxAge: 5 * 60_000, requiredAccuracy: 200 });
    const pos = recent ?? await Promise.race([
      Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
      new Promise<null>((r) => setTimeout(() => r(null), 8000)),
    ]);
    if (!pos) return {};
    return { lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy ?? undefined };
  } catch {
    return {};
  }
}

/** The heading over a group of stops: overdue, today, tomorrow, then the day. */
function groupOf(v: { date: string | null; endDate?: string | null; status: string }, today: string) {
  if (!v.date) return "Waiting list";
  if (v.status === "open" && today && (v.endDate ?? v.date) < today) return "Overdue";
  if (v.date <= today) return "Today";
  if (v.date === plusDays(today, 1)) return "Tomorrow";
  return day(v.date);
}

/**
 * Today: your work orders for the next week (and any overdue), with the address (tap for directions), gate code, pets,
 * services and notes, and Arrived / Completed / Skip. `compact`: each stop is one short card in route order under a
 * heading (Overdue, Today, Tomorrow, the day), and only the open one shows everything; the next stop starts open.
 */
/** The truck someone rides today (the server's /visits?mine=true `truck`). */
type MyTruck = { crewId: string | null; name: string | null; color: string | null; vehicle: string | null; people: string[]; changed: boolean; usual: string | null; offToday: boolean; note?: string | null };

export function MyWorkOrdersCard({ refreshKey, compact, split }: { refreshKey?: number; compact?: boolean; split?: boolean }) {
  const t = useTheme();
  const fieldDefs = useCustomFieldDefs();
  const { me } = useAuth();
  const who = me?.user.id ?? "";
  // Kept on the phone too: with no signal, the stops as they were last loaded (with what's waiting to send on top).
  const list = useSavedApi<{ today: string; items: any[]; truck?: MyTruck | null }>(`/visits?mine=true&status=active&to=${plusDays(new Date().toISOString().slice(0, 10), 8)}&r=${refreshKey ?? 0}`, who ? `stops-${who}` : null);
  const waitingActions = useActionQueue(who);
  const [busy, setBusy] = useState<string | null>(null);
  /** Words being written before Completed (notes), Skip (why) or Stop for now (why, optional). */
  const [writing, setWriting] = useState<{ id: string; kind: "complete" | "skip" | "pause"; text: string } | null>(null);
  /** A chemical work order being completed: its chemicals step. */
  const [chem, setChem] = useState<{ id: string; options: ChemicalOptions } | null>(null);
  /** A note for the office being written on a stop: its words, and whether it's about this visit or every visit here. */
  const [noteFor, setNoteFor] = useState<{ id: string; text: string; scope: FieldNoteScope } | null>(null);
  /** A photo being added to a work order: what it shows (blank until the tech picks one, and it can stay blank). */
  const [photoFor, setPhotoFor] = useState<{ id: string; label: PhotoLabel | null } | null>(null);
  /** The stop shown in full (compact list): the next one to do until another is tapped. */
  const [openId, setOpenId] = useState<string | null>(null);
  /** On a phone the map of today's stops is folded away until asked for; a tablet always shows it. */
  const [mapOpen, setMapOpen] = useState(false);

  /** Completed: chemical work orders get the chemicals step; others just the notes. */
  const startComplete = async (id: string) => {
    setBusy(id);
    let options: ChemicalOptions | null = null;
    try {
      options = await api<ChemicalOptions>(`/visits/${id}/chemicals`);
      await writeSaved(`chem-${id}`, options);
    } catch (e) {
      // No signal: the chemicals step as it was kept when the stops loaded.
      if (noSignal(e)) options = await readSaved<ChemicalOptions>(`chem-${id}`);
    }
    if (options?.chemical) { setChem({ id, options }); setWriting(null); } else setWriting({ id, kind: "complete", text: "" });
    setBusy(null);
  };
  const today = list.data?.today ?? "";
  // Each stop with what's waiting on this phone shown on top: Arrived puts it on site, Completed or Skip finishes it.
  const items = (list.data?.items ?? []).filter((v) => !v.date || !today || v.date <= plusDays(today, 7)).map((v) => stopWithQueue(v, waitingActions)) as any[];
  // When something goes, the stops are loaded again (a stop sent as Completed leaves the list).
  const actionsBefore = useRef(0);
  useEffect(() => {
    if (waitingActions.length < actionsBefore.current) list.reload().catch(() => {});
    actionsBefore.current = waitingActions.length;
  }, [waitingActions.length]); // eslint-disable-line react-hooks/exhaustive-deps
  // With a signal, each of today's stops' chemicals step and unsubmitted forms are kept on the phone (once a day), so
  // Completed and the forms still work if the signal goes later.
  useEffect(() => {
    const loaded = list.data;
    if (!loaded || list.savedAt || !today) return;
    (async () => {
      for (const v of loaded.items) {
        if (!v.date || v.date > today || (v.status !== "open" && v.status !== "on_site")) continue;
        const mark = `kept-${v.id}`;
        if ((await readSaved<string>(mark)) === today) continue;
        try {
          await writeSaved(`chem-${v.id}`, await api<ChemicalOptions>(`/visits/${v.id}/chemicals`));
          for (const f of v.forms ?? []) if (!f.submitted) await writeSaved(`form-${v.id}-${f.id}`, await api(`/visits/${v.id}/forms/${f.id}`));
          await writeSaved(mark, today);
        } catch { return; }
      }
    })();
  }, [list.data, list.savedAt, today]);
  // Photos still on this phone: waiting for a signal, or refused by the server.
  const waitingPhotos = usePhotoQueue();
  const sentSoFar = useRef(0);
  useEffect(() => {
    // When some have gone up since the last look, the stops' photo counts are out of date.
    if (waitingPhotos.length < sentSoFar.current) list.reload().catch(() => {});
    sentSoFar.current = waitingPhotos.length;
  }, [waitingPhotos.length]); // eslint-disable-line react-hooks/exhaustive-deps

  /**
   * Take or choose a photo and add it to the work order (compressed to JPEG by the picker), saying what it shows
   * when the tech picked a label: before, after, a problem, or proof of service.
   */
  const addPhoto = async (id: string, source: "camera" | "photos", label: PhotoLabel | null) => {
    if (source === "camera" && !(await ImagePicker.requestCameraPermissionsAsync()).granted) {
      Alert.alert("Camera access needed", "Allow camera access in Settings, or choose a photo instead.");
      return;
    }
    const opts: ImagePicker.ImagePickerOptions = { mediaTypes: ["images"], quality: 0.6, allowsMultipleSelection: source === "photos", selectionLimit: 10 };
    const res = source === "camera" ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
    if (res.canceled) return;
    setBusy(id);
    try {
      // Where it was taken: only for a photo just taken with the camera, and only on an app version that says so.
      const spot = source === "camera" ? await photoSpot() : null;
      let kept: { sent: number; waiting: number; refused: string | null } | null = null;
      try {
        // Kept on the phone first, then sent: with no signal they wait here and go up by themselves later.
        kept = await addPhotos(id, res.assets.map((a) => a.uri), { label, spot });
      } catch {
        // The phone wouldn't keep a copy (no room, say): send them straight away instead, as the app always did.
        for (const [i, a] of res.assets.entries()) {
          const fd = new FormData();
          // The label goes first: the server reads the fields that come before the file.
          if (label) fd.append("label", label);
          fd.append("file", { uri: a.uri, name: `photo-${Date.now()}-${i + 1}.jpg`, type: "image/jpeg" } as unknown as Blob);
          await api(`/visits/${id}/files`, { method: "POST", body: fd });
        }
      }
      setPhotoFor(null);
      if (kept?.refused) Alert.alert("A photo couldn't be added", `${kept.refused}\n\nIt's kept on this phone under the stop: try it again, or remove it.`);
      else if (kept?.waiting) Alert.alert("No signal", `${kept.waiting === 1 ? "The photo is" : `${kept.waiting} photos are`} saved on this phone and will go up by ${kept.waiting === 1 ? "itself" : "themselves"} when there's a signal. Keep Crewdesk open, or open it again later.`);
      if (kept?.sent !== 0) await list.reload().catch(() => {});
    } catch (e) { Alert.alert("Couldn't add the photo", (e as Error).message); }
    setBusy(null);
  };

  /** A note for the office from this stop. Only the office reads it: it never goes to the customer. */
  const sendNote = async () => {
    if (!noteFor || !noteFor.text.trim()) return;
    setBusy(noteFor.id);
    const r = await doStopAction(who, { visitId: noteFor.id, kind: "note", path: `/visits/${noteFor.id}/field-notes`, body: { body: noteFor.text.trim(), scope: noteFor.scope }, label: STOP_ACTION_WORDS.note });
    if (r.state === "refused") Alert.alert("The note didn't go", r.why);
    else {
      setNoteFor(null);
      if (r.state === "sent") await list.reload().catch(() => {});
      else Alert.alert("No signal", "The note is saved on this phone and goes to the office by itself when there's a signal.");
    }
    setBusy(null);
  };

  /** The property's measured lawn over the aerial photo, in the phone's browser (the link works for a few minutes). */
  const openLawn = async (propertyId: string) => {
    try {
      const r = await api<{ path: string }>(`/lawn-picture/${propertyId}/link`, { method: "POST", body: {} });
      await Linking.openURL(WEB_URL + r.path);
    } catch (e) { Alert.alert("Couldn't open the lawn picture", (e as Error).message); }
  };

  /**
   * Arrived (or Start again), Stop for now, Completed or Skip: kept on the phone first, then sent. With no signal it
   * waits there and goes by itself later, recorded at the time it was tapped.
   */
  const post = async (id: string, path: "start" | "pause" | "complete" | "skip", body: Record<string, unknown> = {}) => {
    setBusy(id);
    const kind = path === "start" ? "arrive" : path;
    const stop = items.find((x) => x.id === id);
    const r = await doStopAction<{ techNotes?: { id: string; body: string; dates?: string }[] }>(who, { visitId: id, kind, path: `/visits/${id}/${path}`, body, label: STOP_ACTION_WORDS[kind] });
    if (r.state === "refused") Alert.alert("Couldn't save that", r.why);
    else {
      setWriting(null); setChem(null);
      if (r.state === "sent") await list.reload().catch(() => {});
      // Arrived: the notes for this stop pop up (the ones kept on the phone, with no signal); "Got it" is kept so the
      // office knows they were read.
      const notes = r.state === "sent" ? r.reply?.techNotes : stop?.techNotes;
      // Start again on a stopped job: the notes were shown at the first Arrived.
      if (path === "start" && notes?.length && !stop?.pausedAt) showTechNotes(id, notes, r.state === "waiting");
      else if (r.state === "waiting") Alert.alert("No signal", `${STOP_ACTION_WORDS[kind]} is saved on this phone and goes by itself when there's a signal, with the time you tapped it. Keep Crewdesk open, or open it again later.`);
    }
    setBusy(null);
  };
  /** On my way: the customer is told at once; what happened is shown (who was told, or why nobody was). */
  const onMyWay = async (id: string) => {
    setBusy(id);
    try {
      const r = await api<{ told?: string[] }>(`/visits/${id}/on-my-way`, { method: "POST", body: {} });
      await list.reload();
      Alert.alert("On my way", (r.told ?? []).join("\n\n") || "Marked as on the way.");
    }
    // It tells the customer now, so it needs a signal (it isn't kept to send later).
    catch (e) { Alert.alert("Couldn't do that", noSignal(e) ? "On my way needs a signal: it tells the customer straight away." : (e as Error).message); }
    setBusy(null);
  };
  const showTechNotes = (id: string, notes: { id: string; body: string; dates?: string }[], offline = false) => {
    Alert.alert(
      notes.length === 1 ? "Note for this stop" : "Notes for this stop",
      notes.map((n) => `${n.body}${n.dates ? ` (${n.dates})` : ""}`).join("\n\n") + (offline ? "\n\n(No signal: Arrived is saved on this phone and goes by itself.)" : ""),
      [{ text: "Got it", onPress: () => { api(`/visits/${id}/tech-notes/seen`, { method: "POST", body: { ids: notes.map((n) => n.id) } }).catch(() => {}); } }],
      { cancelable: false },
    );
  };

  // Today's and tomorrow's stops in order with every note, to read before heading out.
  const sheetLink = (
    <Pressable onPress={() => router.push("/route-sheet" as never)} accessibilityRole="button" accessibilityLabel="Open my route sheet" style={{ paddingVertical: 6 }}>
      <Txt style={{ color: t.primary, fontWeight: "600" }}>{"My route sheet: today's stops and notes →"}</Txt>
    </Pressable>
  );
  const title = compact ? "My stops" : "My work orders";
  // The truck I ride today: its vehicle and who's on it, and a word when that isn't my usual truck (a day change).
  const tr = list.data?.truck;
  const truckLine = tr ? (
    <View style={{ gap: 2, padding: 10, borderRadius: 8, backgroundColor: tr.changed ? t.warnBg : t.surface, borderWidth: 1, borderColor: tr.changed ? t.warn : t.border }} accessibilityLabel="Your truck today">
      {tr.offToday ? <Txt style={{ fontWeight: "700", color: t.warn }}>{`You're not on a truck today${tr.usual ? ` (usually ${tr.usual})` : ""}.`}</Txt> : (
        <>
          <Txt style={{ fontWeight: "700" }}>{`${tr.name} today`}{tr.vehicle ? ` · ${tr.vehicle}` : ""}</Txt>
          {tr.people.length > 0 && <Txt muted>{`With ${tr.people.join(", ")}`}</Txt>}
          {tr.usual ? <Txt style={{ color: t.warn }}>{`You're on ${tr.name} for today only. Back on ${tr.usual} after that.`}</Txt> : tr.changed ? <Txt style={{ color: t.warn }}>Changed for today.</Txt> : null}
          {tr.note ? <Txt muted style={{ fontStyle: "italic" }}>{tr.note}</Txt> : null}
        </>
      )}
    </View>
  ) : null;
  const kept = list.savedAt ? (
    <View style={{ gap: 4 }}>
      <Txt style={{ color: t.warn }}>No signal: your stops as they were at {new Date(list.savedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}. What you do here is kept on this phone and sent when there&apos;s a signal.</Txt>
      <Pressable onPress={() => { sendWaitingActions(); list.reload(); }} accessibilityRole="button"><Txt style={{ color: t.primary }}>Try again now</Txt></Pressable>
    </View>
  ) : null;
  if (!items.length) return list.data ? <Card title={title}>{truckLine}<Txt muted>No work orders this week.</Txt>{sheetLink}</Card> : null;
  // The next stop to do: on site now (not stopped for now), else the first of today's (or overdue) still open.
  const next = items.find((v) => v.status === "on_site" && !v.pausedAt) ?? items.find((v) => v.status === "open" && v.date && v.date <= today);
  const shown = openId ?? next?.id ?? null;
  // Today's stops (and overdue ones) that have a pin, numbered in route order, for the map.
  const mapStops: MapStop[] = items
    .filter((v) => v.date && today && v.date <= today && v.property?.lat != null && v.property?.lng != null)
    .map((v, i) => ({ id: v.id, n: v.route?.stop ?? i + 1, lat: v.property.lat, lng: v.property.lng, title: v.customer?.name ?? v.title, address: v.property.address, done: v.status === "completed" }));
  const showMap = compact && mapAvailable && mapStops.length > 0;
  const mapToggle = showMap && !split ? (
    <Pressable onPress={() => setMapOpen(!mapOpen)} accessibilityRole="button" style={{ paddingVertical: 6 }}>
      <Txt style={{ color: t.primary, fontWeight: "600" }}>{mapOpen ? "Hide the map" : `🗺  Map of today's ${mapStops.length} stop${mapStops.length === 1 ? "" : "s"}`}</Txt>
    </Pressable>
  ) : null;
  // One stop: a short card, or everything with its buttons ("auto": the open one in full, the rest short).
  const renderStop = (v: any, i: number, mode: "auto" | "compact" | "full") => {
        const late = v.status === "open" && v.date && today && (v.endDate ?? v.date) < today;
        // Started, then stopped for now: not finished, waiting for Start again.
        const stopped = visitStopped(v);
        const p = v.property;
        const w = writing && writing.id === v.id ? writing : null;
        const group = groupOf(v, today);
        const heading = compact && (i === 0 || groupOf(items[i - 1], today) !== group)
          ? <Txt key={`h-${group}`} style={{ fontWeight: "700", marginTop: i ? 10 : 2, color: group === "Overdue" ? t.bad : t.text }}>{group}{group === "Today" ? ` · ${items.filter((x) => groupOf(x, today) === "Today").length} stop${items.filter((x) => groupOf(x, today) === "Today").length === 1 ? "" : "s"}` : ""}</Txt>
          : null;
        if (mode === "compact" || (mode === "auto" && compact && shown !== v.id)) return (
          <View key={v.id} style={{ gap: 6 }}>
            {heading}
            <Pressable onPress={() => setOpenId(v.id)} accessibilityRole="button" accessibilityLabel={`Open WO-${v.number} ${v.title}, ${v.customer.name}`}
              style={{ borderWidth: shown === v.id ? 2 : 1, borderColor: shown === v.id ? t.primary : t.border, borderLeftWidth: 4, borderLeftColor: v.color, borderRadius: 10, padding: 10, gap: 2 }}>
              <Row>
                <Txt style={{ fontWeight: "600", flex: 1 }} numberOfLines={1}>{v.route ? `${v.route.stop}. ` : ""}{v.customer.name}</Txt>
                <Badge value={late ? "overdue" : stopped ? "not_finished" : v.status === "on_site" ? "in_progress" : v.date === today ? "today" : "open"} />
              </Row>
              <Txt muted numberOfLines={1}>{[v.route ? `about ${v.route.arrive}` : formatTodoTime(v.startTime, v.endTime), v.title].filter(Boolean).join(" · ")}</Txt>
              {p ? <Txt muted numberOfLines={1}>{p.address}</Txt> : null}
              {stopped ? <Txt style={{ color: t.warn, fontSize: 12 }} numberOfLines={1}>{stoppedLine(v)}</Txt> : null}
              {v.waiting?.length ? <Txt style={{ color: t.warn, fontSize: 12 }}>⏳ Waiting to send: {v.waiting.join(", ")}</Txt> : null}
              {v.refused?.length ? <Txt style={{ color: t.bad, fontSize: 12 }}>Not sent: {v.refused.map((r: { label: string }) => r.label).join(", ")}</Txt> : null}
            </Pressable>
          </View>
        );
        return (
          <View key={v.id} style={{ gap: 6 }}>
            {mode === "full" ? null : compact ? heading : <Divider />}
            {compact && mode !== "full" ? (
              <Pressable onPress={() => setOpenId("none")} accessibilityRole="button" accessibilityLabel="Close this stop">
                <Txt style={{ color: t.primary, fontSize: 13 }}>{"▾ Close"}</Txt>
              </Pressable>
            ) : null}
            <View style={{ borderLeftWidth: 4, borderLeftColor: v.color, paddingLeft: 10, gap: 3 }}>
              <Row>
                <Txt style={{ fontWeight: "600", flex: 1 }}>WO-{v.number} {v.title}{v.seriesId ? "  ↻" : ""}</Txt>
                <Badge value={late ? "overdue" : stopped ? "not_finished" : v.status === "on_site" ? "in_progress" : v.date === today ? "today" : "open"} />
              </Row>
              <Txt muted>{[v.date ? day(v.date) : "Waitlist", formatTodoTime(v.startTime, v.endTime), v.route ? `Stop ${v.route.stop} of ${v.route.of}, about ${v.route.arrive}` : null].filter(Boolean).join(" · ")}</Txt>
              {stopped ? (
                <View style={{ gap: 2, padding: 8, borderRadius: 8, borderWidth: 1, borderColor: t.warn }}>
                  <Txt style={{ color: t.warn, fontWeight: "600" }}>{stoppedLine(v)}</Txt>
                  {v.pauseReason ? <Txt muted>{v.pauseReason}</Txt> : null}
                  <Txt muted style={{ fontSize: 12 }}>Tap Start again when you&apos;re back to carry on. The time it stood stopped isn&apos;t counted.</Txt>
                </View>
              ) : null}
              {v.waiting?.length ? <Txt style={{ color: t.warn, fontWeight: "600" }}>⏳ Waiting to send: {v.waiting.join(", ")}. It goes by itself when there&apos;s a signal.</Txt> : null}
              {(v.refused ?? []).map((r: { id: string; label: string; why: string }) => (
                <View key={r.id} style={{ gap: 4, padding: 8, borderRadius: 8, borderWidth: 1, borderColor: t.bad }}>
                  <Txt style={{ color: t.bad }}>Not sent: {r.label}. {r.why}</Txt>
                  <Row>
                    <View style={{ flex: 1 }}><Button title="Try again" kind="secondary" onPress={() => retryAction(r.id)} /></View>
                    <View style={{ flex: 1 }}><Button title="Remove" kind="secondary" onPress={() => Alert.alert("Remove it?", `${r.label} won't be sent. Tell the office what you did here.`, [{ text: "Keep it", style: "cancel" }, { text: "Remove", style: "destructive", onPress: () => dropAction(r.id) }])} /></View>
                  </Row>
                </View>
              ))}
              <Txt>{v.customer.name}{v.customer.phone ? ` · ${v.customer.phone}` : ""}</Txt>
              {v.customer.prefersCall && v.status === "open" ? <Txt style={{ fontWeight: "600" }}>Prefers a phone call: call ahead</Txt> : null}
              {v.onTheWay && v.status === "open" ? <Txt muted>On the way since {new Date(v.onTheWay.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}{v.onTheWay.by ? ` (${v.onTheWay.by})` : ""}</Txt> : null}
              {v.crew ? <Txt muted>Truck: {v.crew.name}</Txt> : null}
              {v.tags?.length ? <Txt muted>Tags: {v.tags.map((t: any) => t.name).join(", ")}</Txt> : null}
              {p?.tags?.length ? <Txt muted>Property tags: {p.tags.map((t: any) => t.name).join(", ")}</Txt> : null}
              {p ? (
                <Pressable onPress={() => openMap(p.address, p.lat, p.lng)} accessibilityRole="link" accessibilityLabel={`Directions to ${p.address}`}>
                  <Txt style={{ color: t.primary }}>{p.address}</Txt>
                </Pressable>
              ) : null}
              {p?.hasLawnPicture ? (
                <Pressable onPress={() => openLawn(p.id)} accessibilityRole="link" accessibilityLabel={`Lawn picture for ${p.address}`}>
                  <Txt style={{ color: t.primary }}>{"Lawn picture →"}</Txt>
                </Pressable>
              ) : null}
              {p?.gateCode ? <Txt muted>Gate code {p.gateCode}</Txt> : null}
              <CustomLines defs={fieldDefs.data} target="property" values={p?.custom} />
              <CustomLines defs={fieldDefs.data} target="workorder" values={v.custom} />
              {p?.pets ? <Txt muted>Pets: {p.pets}</Txt> : null}
              {p?.accessNotes ? <Txt muted>{p.accessNotes}</Txt> : null}
              {v.lines.length ? <Txt muted>{v.lines.map((l: any) => `${l.description}${l.quantity !== 1 ? ` × ${l.quantity}` : ""}`).join(" · ")}</Txt> : null}
              {v.notes ? <Txt muted numberOfLines={4}>{v.notes}</Txt> : null}
              {(v.techNotes ?? []).map((n: { id: string; body: string; dates?: string }) => (
                <Txt key={n.id} style={{ fontWeight: "600" }}>Note: {n.body}{n.dates ? <Txt muted> ({n.dates})</Txt> : null}</Txt>
              ))}
              {v.budgetedHours ? <Txt muted>{v.budgetedHours} h budgeted</Txt> : null}
              {v.fileCount ? <Txt muted>📎 {v.fileCount} photo{v.fileCount === 1 ? "" : "s"} or document{v.fileCount === 1 ? "" : "s"}</Txt> : null}
              {photoQueueCounts(waitingPhotos, v.id).waiting ? (
                <Pressable onPress={() => { sendWaitingPhotos(); }} accessibilityRole="button" accessibilityLabel="Try sending the photos now">
                  <Txt style={{ fontWeight: "600" }}>{`📤 ${photoQueueCounts(waitingPhotos, v.id).waiting} photo${photoQueueCounts(waitingPhotos, v.id).waiting === 1 ? "" : "s"} on this phone, waiting for a signal. Tap to try now.`}</Txt>
                </Pressable>
              ) : null}
              {waitingPhotos.filter((q) => q.visitId === v.id && q.refused).map((q) => (
                <View key={q.id} style={{ gap: 2 }}>
                  <Txt style={{ color: t.bad }}>A photo couldn't be added: {q.refused}</Txt>
                  <Row style={{ justifyContent: "flex-start", gap: 16 }}>
                    <Pressable onPress={() => { retryPhoto(q.id); }} accessibilityRole="button"><Txt style={{ color: t.primary }}>Try again</Txt></Pressable>
                    <Pressable onPress={() => Alert.alert("Remove this photo?", "It hasn't been added to the work order, and it will be deleted from this phone's list.", [{ text: "Keep it", style: "cancel" }, { text: "Remove", style: "destructive", onPress: () => { dropPhoto(q.id); } }])} accessibilityRole="button"><Txt style={{ color: t.primary }}>Remove</Txt></Pressable>
                  </Row>
                </View>
              ))}
              {p?.photoCount ? (
                <Pressable onPress={() => router.push({ pathname: "/property-photos/[id]", params: { id: p.id, address: p.address } } as never)} accessibilityRole="link" accessibilityLabel={`Photos at ${p.address}`}>
                  <Txt style={{ color: t.primary }}>{`Photos at this property (${p.photoCount}) →`}</Txt>
                </Pressable>
              ) : null}
              {(v.fieldNotes ?? []).map((n: { id: string; body: string; scope: FieldNoteScope; at: string; reviewed: boolean; shared: boolean }) => (
                <Txt key={n.id} muted>Your note for the office ({FIELD_NOTE_SCOPE_LABELS[n.scope].toLowerCase()}{n.shared ? ", now in the property's notes" : n.reviewed ? ", read" : ", sent"}): {n.body}</Txt>
              ))}
            </View>
            <VisitFormLines visitId={v.id} forms={v.forms} onChanged={list.reload} />
            {noteFor && noteFor.id === v.id ? (
              <View style={{ gap: 6 }}>
                <Input label="Note for the office" value={noteFor.text} multiline onChangeText={(text) => setNoteFor({ ...noteFor, text })} placeholder="Gate latch is broken; grubs along the back fence" />
                {p ? <Chips label="What the note is about" value={noteFor.scope} onChange={(scope) => setNoteFor({ ...noteFor, scope })} options={FIELD_NOTE_SCOPES.map((s) => ({ value: s, label: FIELD_NOTE_SCOPE_LABELS[s] }))} /> : null}
                <Txt muted style={{ fontSize: 12 }}>Only the office sees this. It never goes to the customer.{noteFor.scope === "property" ? " The office reads it first, then can add it to this property's notes for every tech." : ""}</Txt>
                <Row>
                  <View style={{ flex: 1 }}><Button title="Send to the office" busy={busy === v.id} disabled={!noteFor.text.trim()} onPress={sendNote} /></View>
                  <View style={{ flex: 1 }}><Button title="Cancel" kind="secondary" onPress={() => setNoteFor(null)} /></View>
                </Row>
              </View>
            ) : (
              <Button title="Note for the office" kind="secondary" onPress={() => setNoteFor({ id: v.id, text: "", scope: "visit" })} />
            )}
            {photoFor && photoFor.id === v.id ? (
              <View style={{ gap: 6 }}>
                <Txt muted>What does the photo show? (optional)</Txt>
                <Row style={{ justifyContent: "flex-start", flexWrap: "wrap", gap: 6 }}>
                  {PHOTO_LABELS.map((l) => {
                    const on = photoFor.label === l;
                    return (
                      <Pressable key={l} onPress={() => setPhotoFor({ id: v.id, label: on ? null : l })} accessibilityRole="button" accessibilityState={{ selected: on }} accessibilityLabel={`Photo label: ${PHOTO_LABEL_NAMES[l]}`}
                        style={{ paddingHorizontal: 12, paddingVertical: 7, borderRadius: 8, borderWidth: 1, borderColor: on ? t.primary : t.border, backgroundColor: on ? t.primary : "transparent" }}>
                        <Txt style={{ color: on ? "#fff" : t.text, fontSize: 14 }}>{PHOTO_LABEL_NAMES[l]}</Txt>
                      </Pressable>
                    );
                  })}
                </Row>
                <Row>
                  <View style={{ flex: 1 }}><Button title="Take photo" busy={busy === v.id} onPress={() => addPhoto(v.id, "camera", photoFor.label)} /></View>
                  <View style={{ flex: 1 }}><Button title="Choose photos" kind="secondary" busy={busy === v.id} onPress={() => addPhoto(v.id, "photos", photoFor.label)} /></View>
                </Row>
                <Button title="Cancel" kind="secondary" onPress={() => setPhotoFor(null)} />
              </View>
            ) : (
              <Button title="Add photo" kind="secondary" busy={busy === v.id} onPress={() => setPhotoFor({ id: v.id, label: null })} />
            )}
            {chem && chem.id === v.id ? (
              <ChemicalsStep options={chem.options} busy={busy === v.id} onCancel={() => setChem(null)}
                onSave={async (notes, chemicals) => { setBusy(v.id); post(v.id, "complete", { notes, chemicals, ...(await completionSpot()) }); }} />
            ) : w ? (
              <View style={{ gap: 6 }}>
                <Input label={w.kind === "complete" ? "Notes about the work (optional)" : w.kind === "pause" ? "Why are you stopping? (optional)" : "Why was it skipped?"} value={w.text} multiline
                  onChangeText={(text) => setWriting({ ...w, text })} placeholder={w.kind === "complete" ? "Applied round 3; gate was open" : w.kind === "pause" ? "Ran out of product; back after lunch" : "Rain, locked gate…"} />
                {w.kind === "pause" ? <Txt muted style={{ fontSize: 12 }}>The job stays on your list as {VISIT_STOPPED_LABEL}, with the time worked so far. Tap Start again when you come back, today or another day.</Txt> : null}
                <Row>
                  <View style={{ flex: 1 }}><Button title={w.kind === "complete" ? "Mark completed" : w.kind === "pause" ? "Stop for now" : "Skip it"} busy={busy === v.id}
                    disabled={w.kind === "skip" && !w.text.trim()}
                    onPress={async () => { setBusy(v.id); post(v.id, w.kind, w.kind === "complete" ? { notes: w.text, ...(await completionSpot()) } : { reason: w.text.trim() || undefined }); }} /></View>
                  <View style={{ flex: 1 }}><Button title="Cancel" kind="secondary" onPress={() => setWriting(null)} /></View>
                </Row>
              </View>
            ) : v.status === "completed" || v.status === "skipped" ? (
              <Txt style={{ fontWeight: "600" }}>✓ {v.status === "completed" ? "Completed" : "Skipped"} on this phone.</Txt>
            ) : (
              <>
              {v.canOnMyWay && !stopped ? <Button title="On my way" kind="secondary" busy={busy === v.id} onPress={() => onMyWay(v.id)} /> : null}
              {stopped ? (
                // Stopped for now: Start again carries on (Arrived again), or Skip if it won't be finished.
                <Row>
                  <View style={{ flex: 2 }}><Button title="Start again" busy={busy === v.id} onPress={() => post(v.id, "start")} /></View>
                  <View style={{ flex: 1 }}><Button title="Skip" kind="secondary" onPress={() => setWriting({ id: v.id, kind: "skip", text: "" })} /></View>
                </Row>
              ) : (
                <>
                <Row>
                  {v.status === "open" && <View style={{ flex: 1 }}><Button title="Arrived" kind="secondary" busy={busy === v.id} onPress={() => post(v.id, "start")} /></View>}
                  <View style={{ flex: 1 }}><Button title="Completed" busy={busy === v.id} onPress={() => startComplete(v.id)} /></View>
                  <View style={{ flex: 1 }}><Button title="Skip" kind="secondary" onPress={() => setWriting({ id: v.id, kind: "skip", text: "" })} /></View>
                </Row>
                {/* Started but can't be finished now: keep it, with the time so far, and come back to it. */}
                {v.status === "on_site" ? <Button title="Stop for now (not finished)" kind="secondary" onPress={() => setWriting({ id: v.id, kind: "pause", text: "" })} /> : null}
                </>
              )}
              </>
            )}
          </View>
        );
  };
  // Wide screens (tablets): the short cards on the left, the open stop in full beside them.
  if (split && compact) return (
    <View style={{ flexDirection: "row", gap: 16, alignItems: "flex-start" }}>
      <View style={{ width: 360, gap: 12 }}>
        {showMap ? <StopMap stops={mapStops} selected={shown} onOpen={setOpenId} height={260} /> : null}
        <Card title={title}>
          {kept}
          {truckLine}
          {sheetLink}
          {items.map((v, i) => renderStop(v, i, "compact"))}
        </Card>
      </View>
      <View style={{ flex: 1 }}>
        <Card title={items.find((v) => v.id === shown) ? "Open stop" : "Pick a stop"}>
          {items.some((v) => v.id === shown) ? items.map((v, i) => (v.id === shown ? renderStop(v, i, "full") : null)) : <Txt muted>Tap a stop on the left to open it here.</Txt>}
        </Card>
      </View>
    </View>
  );
  return (
    <Card title={title}>
      {kept}
      {truckLine}
      {sheetLink}
      {mapToggle}
      {mapToggle && mapOpen ? <StopMap stops={mapStops} selected={shown} onOpen={(id) => { setOpenId(id); setMapOpen(false); }} /> : null}
      {items.map((v, i) => renderStop(v, i, "auto"))}
    </Card>
  );
}
