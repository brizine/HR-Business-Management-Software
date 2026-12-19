import { useEffect, useRef, useState, type ComponentRef, type ReactNode } from "react";
import { ActivityIndicator, Alert, Keyboard, Platform, Pressable, ScrollView, Switch, Text, TextInput, View, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { StatusBar } from "expo-status-bar";
import { router } from "expo-router";
import { SNAP_LABELS, distanceMeters, findWaybackVersions, formatFeet, type ImagerySource, type WaybackVersion } from "@crewdesk/shared";
import { api } from "@/lib/api";
import type { FieldSearch, FieldSearchRow } from "@/lib/field";
import { APPLE, COLORS, PARTS, labelSpot, partOf, photoOf, pointsApart, shapeOfPart, snapCorner, sqft, totalsOf, waybackPhoto, zoomOf, type Drawn, type Part, type Photo, type Pt } from "@/lib/measure";
import { store } from "@/lib/store";
import { MeasureMapView, type AreaLabel, type MeasureMapHandle } from "./measure-map";

/** Where the measuring is: a customer's property (Save can put the sizes on it) or just an address. */
export interface MeasurePlace {
  propertyId?: string;
  customer?: string;
  address: string;
  /** The property has a measurement on file already (Save asks before using the new one). */
  hasMeasurement?: boolean;
}

interface Suggestion { label: string; lat: number; lng: number; kind: "address" | "street" | "place"; lookUp: boolean; detail?: string }
interface PropertyMeasure {
  customer: string;
  address: string;
  center: { lat: number; lng: number } | null;
  measurement: { shapes: Drawn[]; lat: number; lng: number } | null;
}

/** The see-through grey of the top bar and the side bar, so the photo shows through. */
const GLASS = "rgba(28,31,38,0.55)";
const RAIL = 84;
const WHITE = "#ffffff";

/** Asks first (the browser preview has no alert buttons, so it asks the browser's way). */
function ask(title: string, message: string, yes: string, go: () => void) {
  if (Platform.OS === "web") { if (globalThis.confirm?.(`${title}\n\n${message}`)) go(); return; }
  Alert.alert(title, message, [{ text: "Cancel", style: "cancel" }, { text: yes, onPress: go }]);
}

/** How far up the on-screen keyboard reaches (so the Save menu stays above it). */
function useKeyboardHeight() {
  const [h, setH] = useState(0);
  useEffect(() => {
    const show = Keyboard.addListener(Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow", (e) => setH(e.endCoordinates.height));
    const hide = Keyboard.addListener(Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide", () => setH(0));
    return () => { show.remove(); hide.remove(); };
  }, []);
  return h;
}

/**
 * The website's crosshair (Measure page): long red lines with a gap, red corner ticks, a green box, a small green plus
 * and dot in the middle; drawn the same size (124 points). The distance from the last corner shows up and to the left.
 */
function Crosshair({ label }: { label: string | null }) {
  const k = 124 / 180;
  const red = "#ff2d2d", green = "#3fb950";
  // A faint dark edge on every line (the website's drop shadow), so they show on light and dark photos alike.
  const edge = { shadowColor: "#000", shadowOpacity: 0.6, shadowRadius: 1, shadowOffset: { width: 0, height: 0 } };
  const bar = (left: number, top: number, width: number, height: number, color: string) => (
    <View style={{ position: "absolute", left: left * k, top: top * k, width: width * k, height: height * k, backgroundColor: color, ...edge }} />
  );
  const tick = (cx: number, cy: number, deg: number) => (
    <View style={{ position: "absolute", left: cx * k - 9, top: cy * k - 0.5, width: 18, height: 1, backgroundColor: red, transform: [{ rotate: `${deg}deg` }], ...edge }} />
  );
  return (
    <View pointerEvents="none" style={{ position: "absolute", top: 0, bottom: 0, left: 0, right: 0, alignItems: "center", justifyContent: "center" }}>
      <View testID="crosshair" style={{ width: 124, height: 124 }}>
        {bar(0, 89.25, 58, 1.5, red)}{bar(122, 89.25, 58, 1.5, red)}{bar(89.25, 0, 1.5, 58, red)}{bar(89.25, 122, 1.5, 58, red)}
        {tick(65, 65, 45)}{tick(115, 65, -45)}{tick(65, 115, -45)}{tick(115, 115, 45)}
        <View style={{ position: "absolute", left: 50 * k, top: 50 * k, width: 80 * k, height: 80 * k, borderWidth: 1.5, borderColor: green, ...edge }} />
        {bar(84, 89.25, 12, 1.5, green)}{bar(89.25, 84, 1.5, 12, green)}
        <View style={{ position: "absolute", left: 62 - 1.5, top: 62 - 1.5, width: 3, height: 3, borderRadius: 1.5, backgroundColor: green, ...edge }} />
        {label ? (
          <View style={{ position: "absolute", right: 94, bottom: 94, alignItems: "flex-end" }}>
            <Text allowFontScaling={false} style={{ backgroundColor: "rgba(0,0,0,0.75)", color: WHITE, borderWidth: 1.5, borderColor: green, fontSize: 11, fontWeight: "600", paddingHorizontal: 5, paddingVertical: 1 }}>{label}</Text>
          </View>
        ) : null}
      </View>
    </View>
  );
}

/** Small white drawings for the side bar (no picture font in this app version). */
function SearchIcon({ color = WHITE }: { color?: string }) {
  return (
    <View style={{ width: 24, height: 24 }}>
      <View style={{ position: "absolute", left: 3, top: 3, width: 15, height: 15, borderRadius: 8, borderWidth: 2, borderColor: color }} />
      <View style={{ position: "absolute", left: 14, top: 18, width: 8, height: 2.5, borderRadius: 1, backgroundColor: color, transform: [{ rotate: "45deg" }] }} />
    </View>
  );
}
function LayersIcon() {
  const diamond = (top: number, fill: boolean) => (
    <View style={{ position: "absolute", left: 5, top, width: 14, height: 14, borderWidth: 2, borderColor: WHITE, backgroundColor: fill ? "rgba(255,255,255,0.35)" : "transparent", transform: [{ scaleY: 0.55 }, { rotate: "45deg" }] }} />
  );
  return <View style={{ width: 24, height: 24 }}>{diamond(7, false)}{diamond(1, true)}</View>;
}
function SaveIcon() {
  return (
    <View style={{ width: 20, height: 20, borderWidth: 2, borderColor: WHITE, borderRadius: 3 }}>
      <View style={{ position: "absolute", left: 3, top: -2, width: 10, height: 7, borderWidth: 2, borderColor: WHITE }} />
      <View style={{ position: "absolute", left: 3, bottom: 2, width: 10, height: 5, backgroundColor: WHITE }} />
    </View>
  );
}
function SnapIcon() {
  return (
    <View style={{ width: 22, height: 22 }}>
      <View style={{ position: "absolute", left: 3, top: 3, width: 16, height: 16, borderLeftWidth: 2.5, borderBottomWidth: 2.5, borderColor: WHITE }} />
      <View style={{ position: "absolute", left: 1, bottom: 1, width: 6, height: 6, borderRadius: 3, backgroundColor: WHITE }} />
    </View>
  );
}
function Glyph({ ch, size = 24 }: { ch: string; size?: number }) {
  return <Text allowFontScaling={false} style={{ color: WHITE, fontSize: size, fontWeight: "700", lineHeight: 26 }}>{ch}</Text>;
}

/** A button on the side bar: a drawing over a short label. */
/** An area's number in the Areas list: the same round badge, in the area's colour, as on the map. */
function AreaNumber({ n, color, lit }: { n: number | undefined; color: string; lit?: boolean }) {
  return (
    <View style={{ minWidth: 24, height: 24, borderRadius: 12, paddingHorizontal: 5, backgroundColor: color, borderWidth: lit ? 2 : 0, borderColor: "#eab308", alignItems: "center", justifyContent: "center" }}>
      <Text allowFontScaling={false} style={{ color: WHITE, fontWeight: "800", fontSize: 13 }}>{n ?? ""}</Text>
    </View>
  );
}

function RailButton({ label, a11y, icon, onPress, on, ring, disabled, fill }: { label: string; a11y?: string; icon: ReactNode; onPress: () => void; on?: boolean; ring?: string; disabled?: boolean; fill?: string }) {
  return (
    <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityLabel={a11y ?? label} accessibilityState={{ selected: !!on || !!ring, disabled: !!disabled }}
      aria-selected={!!on || !!ring}
      style={({ pressed }) => ({ alignItems: "center", gap: 3, paddingVertical: 8, borderRadius: 12, opacity: disabled ? 0.45 : pressed ? 0.7 : 1,
        borderWidth: ring ? 2 : 0, borderColor: ring, backgroundColor: fill ?? (ring ? "rgba(47,129,247,0.3)" : on ? "rgba(255,255,255,0.22)" : "transparent") })}>
      {icon}
      <Text allowFontScaling={false} style={{ color: WHITE, fontSize: 11, fontWeight: on || ring ? "700" : "600" }}>{label}</Text>
    </Pressable>
  );
}

const Divider = () => <View style={{ height: 1, backgroundColor: "rgba(255,255,255,0.25)", marginVertical: 4, marginHorizontal: 8 }} />;

/** A menu opened from the side bar, beside it; a tap anywhere else closes it. */
function Menu({ title, top, bottom, width, onClose, children }: { title: string; top?: number; bottom?: number; width: number; onClose: () => void; children: ReactNode }) {
  return (
    <>
      <Pressable accessibilityLabel="Close the menu" onPress={onClose} style={{ position: "absolute", top: 0, bottom: 0, left: 0, right: 0 }} />
      <View accessibilityLabel={title} style={{ position: "absolute", top, bottom, right: 0, width, backgroundColor: WHITE, borderRadius: 16, padding: 12, gap: 8,
        shadowColor: "#000", shadowOpacity: 0.35, shadowRadius: 10, shadowOffset: { width: 0, height: 6 }, elevation: 8 }}>
        <Text allowFontScaling={false} style={{ fontSize: 12, fontWeight: "700", letterSpacing: 1, color: "#667085", paddingHorizontal: 4 }}>{title}</Text>
        {children}
      </View>
    </>
  );
}

function Row({ title, detail, onPress, selected, badge, label }: { title: string; detail?: string; onPress: () => void; selected?: boolean; badge?: ReactNode; label?: string }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label ?? title} accessibilityState={{ selected: !!selected }} aria-selected={!!selected}
      style={({ pressed }) => ({ flexDirection: "row", gap: 10, alignItems: "flex-start", padding: 10, borderRadius: 10, borderWidth: selected ? 2 : 1,
        borderColor: selected ? "#1f6feb" : "#d2d7df", backgroundColor: selected ? "#eff6ff" : pressed ? "#f6f7f9" : WHITE })}>
      {selected !== undefined ? (
        <View style={{ marginTop: 2, width: 18, height: 18, borderRadius: 9, borderWidth: 2, borderColor: selected ? "#1f6feb" : "#98a2b3", alignItems: "center", justifyContent: "center" }}>
          {selected ? <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: "#1f6feb" }} /> : null}
        </View>
      ) : null}
      <View style={{ flex: 1 }}>
        <View style={{ flexDirection: "row", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
          <Text style={{ fontSize: 15, fontWeight: "700", color: "#1c2330" }}>{title}</Text>
          {badge}
        </View>
        {detail ? <Text style={{ fontSize: 12, color: "#667085" }}>{detail}</Text> : null}
      </View>
    </Pressable>
  );
}

const Badge = ({ text, color, bg }: { text: string; color: string; bg: string }) => (
  <Text style={{ fontSize: 11, fontWeight: "700", color, backgroundColor: bg, borderRadius: 6, paddingHorizontal: 6, paddingVertical: 1, overflow: "hidden" }}>{text}</Text>
);

/**
 * Measuring a lawn on the iPad (and iPhone): the aerial photo fills the screen under a see-through top bar (Back, a
 * search field in the middle, the totals) and a see-through side bar of tools, each of which does its job or opens a
 * small menu beside it. The search field finds an address (Oklahoma's 911 addresses, as on the website) or a
 * customer's property (with nothing typed, today's stops); the side bar has:
 * - Photos: the same aerial photos as the website's Measure page, the Oklahoma leaf-off photo first, Apple's satellite
 *   map, and older Esri photos found for the spot.
 * - Front, Back, Other, Cut-out: what's being traced. Undo takes off the last corner (or the last area). Finish closes it.
 * - Save: a name, and for a customer's property whether to put the sizes on it (else it goes on the website's Measure list).
 * Corners go where the crosshair is (Drop point) or where the map is tapped.
 */
const SNAP_KEY = "crewdesk.measureSnap";

export function MeasureScreen({ start, initial, place: place0, pin: pin0 = null }: { start: { lat: number; lng: number }; initial: Drawn[]; place: MeasurePlace | null; pin?: Pt | null }) {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const wide = width >= 700;
  const keyboard = useKeyboardHeight();
  const map = useRef<MeasureMapHandle>(null);

  const [shapes, setShapes] = useState<Drawn[]>(initial);
  const [points, setPoints] = useState<Pt[]>([]);
  const [part, setPart] = useState<Part>("front");
  const [mid, setMid] = useState<Pt>([start.lat, start.lng]);
  const [delta, setDelta] = useState(0.0012);
  const [place, setPlace] = useState<MeasurePlace | null>(place0);
  const [menu, setMenu] = useState<null | "search" | "photos" | "save" | "areas">(null);
  const [dirty, setDirty] = useState(false);
  const count = useRef(initial.length);
  // The pin on the house being measured.
  const [pin, setPin] = useState<Pt | null>(pin0);
  // Snap (as on the website's Measure page): on unless turned off, remembered on this device.
  const [snap, setSnap] = useState(true);
  useEffect(() => { store.getItemAsync(SNAP_KEY).then((v) => { if (v === "off") setSnap(false); }, () => {}); }, []);
  const toggleSnap = () => { const next = !snap; setSnap(next); store.setItemAsync(SNAP_KEY, next ? "on" : "off").catch(() => {}); };
  // A finished area opened again to change it: what it was and where it sat, to close it in the same place or put it back.
  const [reopened, setReopened] = useState<{ original: Drawn; index: number } | null>(null);
  // A corner of the area being traced, picked (tapped) to move or remove.
  const [selected, setSelected] = useState<number | null>(null);
  // The area picked in the Areas list (outlined in yellow on the map), while the list is open.
  const [spot, setSpot] = useState<string | null>(null);
  useEffect(() => { if (menu !== "areas") setSpot(null); }, [menu]);
  // Opening the list from an area's number on the map scrolls the list to that area's card.
  const areasList = useRef<ComponentRef<typeof ScrollView>>(null);
  const scrollTo = useRef<string | null>(null);

  // Photos: the server's list (Oklahoma's leaf-off photo first), or Apple's own until it has loaded.
  const [photos, setPhotos] = useState<Photo[] | null>(null);
  const [photosError, setPhotosError] = useState<string | null>(null);
  const [photo, setPhoto] = useState<Photo>(APPLE);
  const picked = useRef(false);
  useEffect(() => {
    api<{ sources: ImagerySource[] }>("/field/measure/photos").then((r) => {
      const list = r.sources.map(photoOf);
      setPhotos(list);
      if (!picked.current) setPhoto(list.find((p) => p.leafOff) ?? list[0] ?? APPLE);
    }, (e) => { setPhotos([]); setPhotosError((e as Error).message); });
  }, []);

  const current: Drawn | null = points.length >= 3 ? { id: reopened?.original.id ?? "tracing", ...shapeOfPart(part), points } : null;
  // With the area being traced counted as soon as it has three corners.
  const totals = totalsOf(current ? [...shapes, current] : shapes);
  const partLabel = PARTS.find((x) => x.value === part)!.long;
  // The areas in order, numbered 1, 2, 3… (a reopened one keeps its place and number): the same numbers on the map's
  // badges and in the Areas list, so one can be found in the other.
  const ordered: { id: string; part: Part; points: Pt[] }[] = shapes.map((x) => ({ id: x.id, part: partOf(x), points: x.points }));
  if (reopened) ordered.splice(Math.min(reopened.index, ordered.length), 0, { id: reopened.original.id, part, points });
  const numberOf: Record<string, number> = Object.fromEntries(ordered.map((x, i) => [x.id, i + 1]));
  const labels: AreaLabel[] = ordered.filter((x) => x.points.length >= 3).map((x) => ({ id: x.id, n: numberOf[x.id], part: x.part, at: labelSpot(x.points) }));
  /** Opens the Areas list at one area, outlined on the map. */
  const showArea = (id: string) => { Keyboard.dismiss(); setSelected(null); setSpot(id); scrollTo.current = id; setMenu("areas"); };
  const changed = (next: Drawn[]) => { setShapes(next); setDirty(true); setSaved(null); };

  /** The drawing with the area being traced closed into it: a reopened one back where it was, under its own id. */
  const closedInto = (list: Drawn[]): Drawn[] => {
    if (!current) return list;
    if (reopened) { const next = [...list]; next.splice(Math.min(reopened.index, next.length), 0, { ...current, id: reopened.original.id }); return next; }
    count.current += 1;
    return [...list, { ...current, id: `a${count.current}` }];
  };
  const finish = () => {
    if (!current) return;
    changed(closedInto(shapes));
    setPoints([]); setReopened(null); setSelected(null);
  };
  const undo = () => {
    setSelected(null);
    if (points.length) { setPoints((p) => p.slice(0, -1)); return; }
    if (shapes.length) ask("Remove the last area?", "The last area you finished comes off the drawing.", "Remove it", () => changed(shapes.slice(0, -1)));
  };

  // Ground meters across one point of the screen at this zoom (for the snapping reach and picking a corner).
  const mpp = (delta * 111_320 * Math.cos((mid[0] * Math.PI) / 180)) / Math.max(width, 1);
  /** Where a corner put at `at` goes: snapped (Snap on) to the Measure page's rules, or exactly there. */
  // With Snap off a corner goes exactly where it's put, except right on the first corner, which still closes the area.
  const placeFor = (at: Pt) =>
    snap ? snapCorner(at, points, shapes, mpp) : { point: at, kind: null, closes: points.length >= 3 && pointsApart(points[0], at, mpp) <= 10 };
  /** Puts the next corner at `at` (snapped); landing on the first corner closes the area. */
  const putCorner = (at: Pt) => {
    const s = placeFor(at);
    if (s.closes) { finish(); return; }
    setPoints((p) => [...p, s.point]);
    setDirty(true);
  };
  // Drop point asks the map exactly where its middle is now (under the crosshair), not where it was last reported.
  const drop = async () => {
    const at = (await map.current?.center()) ?? mid;
    if (selected != null) { moveCorner(at); return; }
    putCorner(at);
  };
  /** A tap on the map: on a corner of the area being traced, picks that corner (to move or remove); otherwise a corner there. */
  const tap = (at: Pt) => {
    // Not tracing: a tap on an area's number opens it in the Areas list.
    if (!points.length) {
      const hit = labels.find((l) => pointsApart(l.at, at, mpp) <= 18);
      if (hit) { showArea(hit.id); return; }
    }
    const near = points.findIndex((p) => pointsApart(p, at, mpp) <= 22);
    if (near === 0 && points.length >= 3 && selected == null) { finish(); return; }
    if (near >= 0) { setSelected(selected === near ? null : near); return; }
    if (selected != null) { setSelected(null); return; }
    putCorner(at);
  };
  /** Moves the picked corner to `at` (onto another area's corner when close, with Snap on). */
  const moveCorner = (at: Pt) => {
    if (selected == null) return;
    const s = snap ? snapCorner(at, [], shapes, mpp) : { point: at };
    setPoints((p) => p.map((x, i) => (i === selected ? s.point : x)));
    setSelected(null); setDirty(true);
  };
  const removeCorner = () => {
    if (selected == null) return;
    setPoints((p) => p.filter((_, i) => i !== selected));
    setSelected(null); setDirty(true);
  };

  // ── Areas: reopen one to change it, change what it is, or take it off ──────────────────────────────────────────
  const reopen = (id: string) => {
    if (points.length) return;
    const index = shapes.findIndex((x) => x.id === id);
    if (index < 0) return;
    const original = shapes[index];
    setReopened({ original, index });
    setShapes(shapes.filter((x) => x.id !== id));
    setPart(partOf(original));
    setPoints(original.points.map((p) => [p[0], p[1]] as Pt));
    setSelected(null); setMenu(null);
  };
  const putBack = () => {
    if (!reopened) return;
    const next = [...shapes];
    next.splice(Math.min(reopened.index, next.length), 0, reopened.original);
    setShapes(next); setPoints([]); setReopened(null); setSelected(null);
  };
  const retype = (id: string, to: Part) => changed(shapes.map((x) => (x.id === id ? { ...x, ...shapeOfPart(to) } : x)));
  const removeArea = (id: string) => ask(`Remove area ${numberOf[id] ?? ""}?`.replace(" ?", "?"), "It comes off the drawing.", "Remove it", () => changed(shapes.filter((x) => x.id !== id)));
  const back = () => {
    if (dirty && (shapes.length || points.length)) ask("Leave without saving?", "What you've drawn here isn't saved.", "Leave", () => router.back());
    else router.back();
  };

  // ── Search ──────────────────────────────────────────────────────────────────────────────────────────────────────
  const [q, setQ] = useState("");
  const [people, setPeople] = useState<FieldSearchRow[] | null>(null);
  const [addresses, setAddresses] = useState<Suggestion[]>([]);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [finding, setFinding] = useState(false);
  const seq = useRef(0);
  useEffect(() => {
    if (menu !== "search") return;
    const n = ++seq.current;
    const text = q.trim();
    const timer = setTimeout(() => {
      api<FieldSearch>(`/field/search?q=${encodeURIComponent(text)}`).then((r) => { if (n === seq.current) setPeople(r.items.slice(0, 6)); }, () => { if (n === seq.current) setPeople([]); });
      if (text.length >= 3) {
        api<Suggestion[]>(`/field/measure/places?q=${encodeURIComponent(text)}&lat=${mid[0]}&lng=${mid[1]}`)
          .then((r) => { if (n === seq.current) { setAddresses(r); setSearchError(null); } }, (e) => { if (n === seq.current) setSearchError((e as Error).message); });
      } else setAddresses([]);
    }, text ? 300 : 0);
    return () => clearTimeout(timer);
  }, [q, menu]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Moves to a new spot, first asking to clear what's drawn (it belongs to the old spot). `house` is where the pin goes. */
  const goTo = (lat: number, lng: number, next: MeasurePlace, drawing: Drawn[] = [], house: Pt | null = null) => {
    const go = () => {
      setShapes(drawing); setPoints([]); setPlace(next); setDirty(false); setSaved(null); savedId.current = null;
      setPin(house); setReopened(null); setSelected(null);
      setName(next.customer ?? next.address); setOnProperty(true);
      count.current = drawing.length;
      map.current?.moveTo(lat, lng);
      setMenu(null);
      Keyboard.dismiss();
    };
    if (shapes.length || points.length) ask(`Start over at ${next.address}?`, "What's drawn here will be cleared.", "Start over", go);
    else go();
  };
  const find = async (text: string, as?: MeasurePlace) => {
    setFinding(true); setSearchError(null);
    try {
      const r = await api<{ lat: number; lng: number; label: string }>("/field/measure/find", { body: { query: text } });
      goTo(r.lat, r.lng, as ?? { address: r.label }, [], [r.lat, r.lng]);
    } catch (e) { setSearchError((e as Error).message); } finally { setFinding(false); }
  };
  // A pin on the house for an address (not for a whole street or a town).
  const pickAddress = (s: Suggestion) => { if (s.lookUp) void find(s.label); else goTo(s.lat, s.lng, { address: s.label }, [], s.kind === "address" ? [s.lat, s.lng] : null); };
  const pickProperty = async (row: FieldSearchRow) => {
    setFinding(true); setSearchError(null);
    try {
      const m = await api<PropertyMeasure>(`/field/properties/${row.propertyId}/measurement`);
      const next: MeasurePlace = { propertyId: row.propertyId, customer: m.customer, address: m.address, hasMeasurement: !!m.measurement };
      const drawing = (m.measurement?.shapes ?? []).filter((s) => s.kind !== "line");
      const at = m.measurement ? { lat: m.measurement.lat, lng: m.measurement.lng } : m.center;
      if (at) goTo(at.lat, at.lng, next, drawing, m.center ? [m.center.lat, m.center.lng] : null);
      else await find(m.address, next);
    } catch (e) { setSearchError((e as Error).message); } finally { setFinding(false); }
  };

  // ── More photo dates (Esri) ─────────────────────────────────────────────────────────────────────────────────────
  const [older, setOlder] = useState<WaybackVersion[] | null>(null);
  const [olderState, setOlderState] = useState<"idle" | "loading" | "done" | string>("idle");
  const olderAbort = useRef<AbortController | null>(null);
  const findOlder = () => {
    olderAbort.current?.abort();
    const ctl = new AbortController();
    olderAbort.current = ctl;
    setOlder([]); setOlderState("loading");
    findWaybackVersions(mid[0], mid[1], zoomOf(delta), { signal: ctl.signal, onProgress: setOlder })
      .then((v) => { if (!ctl.signal.aborted) { setOlder(v); setOlderState("done"); } },
        (e) => { if (!ctl.signal.aborted) setOlderState(`Couldn't load Esri's photo dates: ${(e as Error).message}`); });
  };
  useEffect(() => { if (menu !== "photos") olderAbort.current?.abort(); }, [menu]);
  const choose = (p: Photo) => { picked.current = true; setPhoto(p); setMenu(null); };

  // ── Save ────────────────────────────────────────────────────────────────────────────────────────────────────────
  const [name, setName] = useState(place0?.customer ?? place0?.address ?? "");
  const [onProperty, setOnProperty] = useState(true);
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const savedId = useRef<string | null>(null);
  const save = async (replace = false) => {
    // An area still being traced with three corners or more is finished first.
    let all = shapes;
    if (current) { all = closedInto(shapes); setShapes(all); setPoints([]); setReopened(null); setSelected(null); }
    else if (points.length) { setSaveError("Finish the area you're tracing (3 corners or more), or Undo its corners, first."); return; }
    if (!all.some((s) => s.kind === "turf")) { setSaveError("Trace at least one lawn area first."); return; }
    const toProperty = !!place?.propertyId && onProperty;
    if (!toProperty && !name.trim()) { setSaveError("Give it a name: the customer or the address."); return; }
    setBusy(true); setSaveError(null);
    const common = { shapes: all, lat: mid[0], lng: mid[1], zoom: zoomOf(delta), imagery: photo.label };
    try {
      if (toProperty) {
        const r = await api<{ sizes: { lawnSqFt: number } }>(`/field/properties/${place!.propertyId}/measurement`, { body: { ...common, replace, name: name.trim() || null } });
        setPlace({ ...place!, hasMeasurement: true });
        setSaved(`Saved on ${place!.customer ?? "the property"}'s property: ${sqft(r.sizes.lawnSqFt)}.`);
      } else {
        const body = { ...common, name: name.trim(), address: place?.address ?? null, pinLat: pin?.[0] ?? null, pinLng: pin?.[1] ?? null };
        const r = savedId.current
          ? await api<{ id: string; name: string; netSqFt: number }>(`/field/measure/${savedId.current}`, { method: "PUT", body })
          : await api<{ id: string; name: string; netSqFt: number }>("/field/measure", { body });
        savedId.current = r.id;
        setSaved(`Saved to the Measure list as "${r.name}": ${sqft(r.netSqFt)}.`);
      }
      setDirty(false);
    } catch (e) {
      const err = e as Error & { code?: string };
      if (err.code === "has_measurement") {
        ask("Use this measurement?", "This property already has a measurement. Use this one instead? Its sizes become the property's (the old drawing stays on the website's Measure list).", "Use this one", () => { void save(true); });
      } else setSaveError(err.message);
    } finally { setBusy(false); }
  };

  const closeSearch = () => { setMenu(null); Keyboard.dismiss(); };
  const openMenu = (m: "photos" | "save" | "areas") => { Keyboard.dismiss(); setMenu(menu === m ? null : m); };

  // ── Layout ──────────────────────────────────────────────────────────────────────────────────────────────────────
  // A tablet's top bar is one row (Back, the search field in the middle, the totals); a phone's puts the totals under it.
  const barH = wide ? 60 : 98;
  const top = insets.top + barH;
  const railRight = 12 + insets.right;
  const menuWidth = Math.min(380, width - RAIL - railRight - 28);
  const menuRight = railRight + RAIL + 12;
  const cuts = shapes.filter((s) => s.kind === "cut").length;
  const parts = [
    totals.front ? `Front ${Math.round(totals.front).toLocaleString("en-US")}` : null,
    totals.back ? `Back ${Math.round(totals.back).toLocaleString("en-US")}` : null,
    cuts ? `${cuts} cut-out${cuts === 1 ? "" : "s"}` : null,
    points.length ? `${reopened ? "reopened" : "tracing"} ${partLabel} · ${points.length} point${points.length === 1 ? "" : "s"}` : null,
  ].filter(Boolean).join(" · ");
  const started = shapes.length > 0 || points.length > 0;
  // Where a corner would go now (snapped), so the dashed lines and the distance show it before you drop it.
  const aimed = selected == null ? placeFor(mid) : { point: mid, kind: null, closes: false };
  const last = points.length ? points[points.length - 1] : null;
  const aimLabel = [
    last && selected == null ? formatFeet(distanceMeters({ lat: last[0], lng: last[1] }, { lat: aimed.point[0], lng: aimed.point[1] }) * 3.28084) : null,
    aimed.closes ? "closes it" : aimed.kind ? SNAP_LABELS[aimed.kind] : null,
  ].filter(Boolean).join(" · ") || null;
  const credit = photo.kind === "apple" ? null : photo.credit ?? null;
  // A corner's dot is about 12 points across at the current zoom (it's drawn on the map, in meters).
  const dotMeters = Math.max(0.05, (6 * delta * 111_320 * Math.cos((mid[0] * Math.PI) / 180)) / Math.max(width, 1));
  const searchWidth = wide ? Math.min(460, Math.round(width * 0.4)) : 0;
  const totalsBlock = started ? (
    <>
      <Text allowFontScaling={false} numberOfLines={1} style={{ color: WHITE, fontSize: wide ? 19 : 16, fontWeight: "800" }}>Total lawn {sqft(totals.net)}</Text>
      {parts ? <Text allowFontScaling={false} numberOfLines={1} style={{ color: "#eef0f3", fontSize: wide ? 13 : 11 }}>{parts}</Text> : null}
    </>
  ) : (
    <Text allowFontScaling={false} numberOfLines={2} style={{ color: "#eef0f3", fontSize: 13, textAlign: "right" }}>Crosshair on a corner, then Drop point (or tap the corner)</Text>
  );

  return (
    <View style={{ flex: 1, backgroundColor: "#000" }}>
      <StatusBar style="light" />
      <MeasureMapView ref={map} start={start} photo={photo} shapes={shapes} points={points} part={part} aim={aimed.point} dotMeters={dotMeters}
        selected={selected} pin={pin} pinLabel={place?.customer ?? place?.address} labels={labels} spot={spot}
        onMove={(m, d, settled) => { setMid(m); if (settled) setDelta(d); }}
        onTap={tap} />
      <Crosshair label={aimLabel} />

      {credit ? (
        // Bottom left on a tablet (above Apple's own Legal note); under the top bar on a phone, where Drop point fills the bottom.
        <Text pointerEvents="none" allowFontScaling={false} numberOfLines={2}
          style={{ position: "absolute", left: 12 + insets.left, ...(wide ? { bottom: insets.bottom + 34 } : { top: top + 8 }), maxWidth: width - RAIL - 48, color: "#ffffffd9", fontSize: wide ? 11 : 10, textShadowColor: "#000", textShadowRadius: 2 }}>{credit}</Text>
      ) : null}

      {/* Drop point: a corner where the crosshair is. With a corner picked: move it to the crosshair, or remove it. */}
      <View pointerEvents="box-none" style={{ position: "absolute", left: 0, right: wide ? 0 : RAIL + railRight, bottom: insets.bottom + 24, alignItems: "center", gap: 8 }}>
        {selected != null ? (
          <>
            <Text allowFontScaling={false} style={{ color: WHITE, fontSize: 13, fontWeight: "600", backgroundColor: "rgba(0,0,0,0.6)", paddingHorizontal: 10, paddingVertical: 4, borderRadius: 8, overflow: "hidden" }}>
              Corner {selected + 1} picked: put the crosshair where it belongs
            </Text>
            <View style={{ flexDirection: "row", gap: 10 }}>
              <Pressable onPress={() => void drop()} accessibilityRole="button" accessibilityLabel="Move corner here"
                style={({ pressed }) => ({ paddingHorizontal: 20, height: 56, borderRadius: 28, backgroundColor: "#1f6feb", alignItems: "center", justifyContent: "center", opacity: pressed ? 0.85 : 1 })}>
                <Text allowFontScaling={false} style={{ color: WHITE, fontSize: 17, fontWeight: "700" }}>Move corner here</Text>
              </Pressable>
              <Pressable onPress={removeCorner} accessibilityRole="button" accessibilityLabel="Remove corner"
                style={({ pressed }) => ({ paddingHorizontal: 16, height: 56, borderRadius: 28, backgroundColor: WHITE, borderWidth: 2, borderColor: "#b42318", alignItems: "center", justifyContent: "center", opacity: pressed ? 0.85 : 1 })}>
                <Text allowFontScaling={false} style={{ color: "#b42318", fontSize: 16, fontWeight: "700" }}>Remove</Text>
              </Pressable>
            </View>
          </>
        ) : (
          <Pressable onPress={() => void drop()} accessibilityRole="button" accessibilityLabel="Drop point"
            style={({ pressed }) => ({ width: wide ? 240 : 180, height: 60, borderRadius: 30, backgroundColor: "#1f6feb", alignItems: "center", justifyContent: "center",
              opacity: pressed ? 0.85 : 1, shadowColor: "#000", shadowOpacity: 0.35, shadowRadius: 6, shadowOffset: { width: 0, height: 3 }, elevation: 6 })}>
            <Text allowFontScaling={false} style={{ color: WHITE, fontSize: 19, fontWeight: "700" }}>＋ Drop point</Text>
          </Pressable>
        )}
      </View>

      {/* While searching, a tap anywhere on the map closes the search. */}
      {menu === "search" ? <Pressable accessibilityLabel="Close the search" onPress={closeSearch} style={{ position: "absolute", top: 0, bottom: 0, left: 0, right: 0 }} /> : null}

      {/* The top bar: Back, the search field in the middle, and the totals as they're measured. */}
      <View style={{ position: "absolute", top: 0, left: 0, right: 0, paddingTop: insets.top, paddingLeft: insets.left, paddingRight: insets.right, backgroundColor: GLASS }}>
        <View style={{ height: 60, flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16 }}>
          <View style={wide ? { flex: 1, alignItems: "flex-start" } : { flexShrink: 0 }}>
            <Pressable onPress={back} accessibilityRole="button" accessibilityLabel="Back" hitSlop={10}>
              <Text allowFontScaling={false} style={{ color: WHITE, fontSize: 17, fontWeight: "600" }}>‹ Back</Text>
            </Pressable>
          </View>
          <View style={{ ...(wide ? { width: searchWidth } : { flex: 1 }), height: 42, flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 10, borderRadius: 12, backgroundColor: "rgba(255,255,255,0.94)" }}>
            <SearchIcon color="#667085" />
            <TextInput value={menu === "search" ? q : place?.address ?? ""} onChangeText={setQ} onFocus={() => { setQ(""); setMenu("search"); }}
              placeholder="Search an address or customer" placeholderTextColor="#667085" accessibilityLabel="Search an address or customer"
              returnKeyType="search" autoCorrect={false} autoCapitalize="none" clearButtonMode="while-editing" onSubmitEditing={() => { if (q.trim()) void find(q.trim()); }}
              style={{ flex: 1, height: 42, fontSize: 16, color: "#1c2330" }} />
            {finding ? <ActivityIndicator /> : menu !== "search" && place?.customer ? (
              <Text allowFontScaling={false} numberOfLines={1} style={{ maxWidth: 150, fontSize: 12, color: "#667085" }}>{place.customer}</Text>
            ) : null}
          </View>
          {wide ? <View style={{ flex: 1, alignItems: "flex-end" }} testID="measure-totals">{totalsBlock}</View> : null}
        </View>
        {!wide ? <View style={{ paddingHorizontal: 16, paddingBottom: 6, alignItems: "flex-end" }} testID="measure-totals">{totalsBlock}</View> : null}
      </View>

      {/* The side bar of tools. */}
      <View style={{ position: "absolute", top: top + 12, right: railRight, bottom: insets.bottom + 12, width: RAIL, backgroundColor: GLASS, borderRadius: 18, overflow: "hidden" }}>
        <ScrollView contentContainerStyle={{ flexGrow: 1, padding: 6, gap: 2 }} showsVerticalScrollIndicator={false}>
          <RailButton label="Photos" icon={<LayersIcon />} on={menu === "photos"} onPress={() => openMenu("photos")} />
          <RailButton label={snap ? "Snap on" : "Snap off"} a11y={snap ? "Snap is on: tap to turn it off" : "Snap is off: tap to turn it on"} icon={<SnapIcon />} on={snap} onPress={toggleSnap} />
          <Divider />
          {PARTS.map((x) => (
            <RailButton key={x.value} label={x.label} a11y={`Trace ${x.long.toLowerCase()}`} ring={part === x.value ? "#58a6ff" : undefined} onPress={() => setPart(x.value)}
              icon={<View style={{ width: 18, height: 18, borderRadius: 9, backgroundColor: COLORS[x.value], borderWidth: 2, borderColor: WHITE }} />} />
          ))}
          <Divider />
          <RailButton label="Undo" icon={<Glyph ch="↶" />} onPress={undo} disabled={!points.length && !shapes.length} />
          <RailButton label="Finish" icon={<Glyph ch="✓" size={22} />} onPress={finish} disabled={points.length < 3} />
          <RailButton label={`Areas${shapes.length || reopened ? ` (${shapes.length + (reopened ? 1 : 0)})` : ""}`} a11y="Areas: reopen, change or remove one" icon={<Glyph ch="☰" size={22} />}
            on={menu === "areas"} onPress={() => openMenu("areas")} />
          <View style={{ flexGrow: 1, minHeight: 8 }} />
          <RailButton label="Save" icon={<SaveIcon />} fill="#2ea043" on={menu === "save"} onPress={() => { setSaveError(null); openMenu("save"); }} />
        </ScrollView>
      </View>

      {/* Search results, under the field. */}
      {menu === "search" ? (
        <View accessibilityLabel="Search results" style={{ position: "absolute", top: top + 6, ...(wide ? { left: (width - Math.max(searchWidth, 380)) / 2, width: Math.max(searchWidth, 380) } : { left: 8, right: 8 }),
          backgroundColor: WHITE, borderRadius: 16, padding: 12, gap: 6, shadowColor: "#000", shadowOpacity: 0.35, shadowRadius: 10, shadowOffset: { width: 0, height: 6 }, elevation: 8 }}>
          {searchError ? <Text style={{ color: "#b42318", fontSize: 13 }}>{searchError}</Text> : null}
          <ScrollView style={{ maxHeight: 420 }} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 6 }}>
            {people?.length ? <Text style={{ fontSize: 11, fontWeight: "700", color: "#667085", marginTop: 2 }}>{q.trim() ? "CUSTOMERS" : "TODAY'S STOPS"}</Text> : null}
            {people?.map((r) => <Row key={r.propertyId} title={r.customerName} detail={r.address} label={`Measure ${r.customerName}, ${r.address}`} onPress={() => void pickProperty(r)} />)}
            {addresses.length ? <Text style={{ fontSize: 11, fontWeight: "700", color: "#667085", marginTop: 4 }}>ADDRESSES</Text> : null}
            {addresses.map((x) => <Row key={`${x.label}-${x.lat}`} title={x.label} detail={x.detail ?? (x.kind === "place" ? "Place" : undefined)} label={`Go to ${x.label}`} onPress={() => pickAddress(x)} />)}
            {q.trim().length >= 3 && people?.length === 0 && !addresses.length ? <Text style={{ color: "#667085", fontSize: 13 }}>Nothing found yet. Press Search on the keyboard to look the address up.</Text> : null}
            {!q.trim() && !people?.length ? <Text style={{ color: "#667085", fontSize: 13 }}>Type an address, or a customer&apos;s name.</Text> : null}
          </ScrollView>
        </View>
      ) : null}

      {menu === "photos" ? (
        <View pointerEvents="box-none" style={{ position: "absolute", top: 0, bottom: 0, left: 0, right: menuRight }}>
          <Menu title="AERIAL PHOTO" top={top + 12} width={menuWidth} onClose={() => setMenu(null)}>
            <ScrollView style={{ maxHeight: 520 }} contentContainerStyle={{ gap: 6 }}>
              {photos === null ? <Text style={{ color: "#667085" }}>Loading the photo list…</Text> : null}
              {photosError ? <Text style={{ color: "#b42318", fontSize: 13 }}>Couldn&apos;t load the photo list: {photosError}</Text> : null}
              {[...(photos ?? []), APPLE].map((p, i) => (
                <Row key={p.key} title={p.label} selected={photo.key === p.key} onPress={() => choose(p)}
                  detail={`${p.detail}${i === 0 && p.leafOff ? " · the default" : ""}`}
                  badge={<>{p.leafOff ? <Badge text="Leaf-off" color="#0f7b4b" bg="#e3f6ec" /> : null}{p.isNew ? <Badge text="New" color="#1f6feb" bg="#e8f0fe" /> : null}</>} />
              ))}
              {older?.map((v) => {
                const p = waybackPhoto(v);
                return <Row key={p.key} title={p.label} detail={p.detail} selected={photo.key === p.key} onPress={() => choose(p)}
                  badge={p.leafOff ? <Badge text="Winter" color="#0f7b4b" bg="#e3f6ec" /> : null} />;
              })}
              {photo.key.startsWith("wb-") && !older?.some((v) => `wb-${v.release.num}` === photo.key) ? <Row title={photo.label} detail={photo.detail} selected onPress={() => setMenu(null)} /> : null}
              {olderState === "idle" ? (
                <Pressable onPress={findOlder} accessibilityRole="button" style={{ padding: 10 }}>
                  <Text style={{ color: "#1f6feb", fontSize: 14, fontWeight: "600" }}>Find more photo dates here (Esri) →</Text>
                </Pressable>
              ) : olderState === "loading" ? (
                <View style={{ flexDirection: "row", gap: 8, alignItems: "center", padding: 10 }}><ActivityIndicator /><Text style={{ color: "#667085", fontSize: 13 }}>Finding Esri&apos;s photos of this spot…</Text></View>
              ) : olderState === "done" ? (
                <Text style={{ color: "#667085", fontSize: 12, paddingHorizontal: 4 }}>{older?.length ? `Esri has ${older.length} different photo${older.length === 1 ? "" : "s"} of this spot.` : "Esri has no other photos of this spot."}</Text>
              ) : (
                <Text style={{ color: "#b42318", fontSize: 13 }}>{olderState}</Text>
              )}
            </ScrollView>
            <Text style={{ fontSize: 12, color: "#667085", paddingHorizontal: 4 }}>The same photos as the website&apos;s Measure page. Your tracing stays put when you switch.</Text>
          </Menu>
        </View>
      ) : null}

      {menu === "areas" ? (
        <View pointerEvents="box-none" style={{ position: "absolute", top: 0, bottom: 0, left: 0, right: menuRight }}>
          <Menu title="AREAS" top={top + 12} width={menuWidth} onClose={() => setMenu(null)}>
            <ScrollView ref={areasList} style={{ maxHeight: 520 }} contentContainerStyle={{ gap: 8 }}>
              {!shapes.length && !reopened ? <Text style={{ color: "#667085", fontSize: 14 }}>None finished yet. Trace an area and press Finish.</Text> : null}
              {reopened ? (
                <View style={{ gap: 6, padding: 10, borderRadius: 10, borderWidth: 2, borderColor: "#1f6feb", backgroundColor: "#eff6ff" }}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                    <AreaNumber n={numberOf[reopened.original.id]} color={COLORS[part]} />
                    <Text style={{ flex: 1, fontSize: 15, fontWeight: "700", color: "#1c2330" }}>{partLabel}: reopened</Text>
                  </View>
                  <Text style={{ fontSize: 12, color: "#667085" }}>Keep tracing, or tap one of its corners to move or remove it. Finish closes it again.</Text>
                  <Pressable onPress={() => { putBack(); setMenu(null); }} accessibilityRole="button" accessibilityLabel="Put back as it was"
                    style={{ alignSelf: "flex-start", paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10, borderWidth: 1, borderColor: "#c9ced6" }}>
                    <Text style={{ fontSize: 14, fontWeight: "600", color: "#1c2330" }}>Put back as it was</Text>
                  </Pressable>
                </View>
              ) : null}
              {shapes.map((x) => {
                const kind = partOf(x);
                const n = numberOf[x.id];
                const lit = spot === x.id;
                const long = PARTS.find((q) => q.value === kind)!.long;
                return (
                  <View key={x.id} testID={lit ? "area-card-picked" : undefined} accessibilityLabel={`Area ${n}: ${long}`}
                    onLayout={(e) => { if (scrollTo.current === x.id) { scrollTo.current = null; const y = e.nativeEvent.layout.y; setTimeout(() => areasList.current?.scrollTo({ y: Math.max(0, y - 4), animated: false }), 0); } }}
                    style={{ gap: 8, padding: 10, borderRadius: 10, borderWidth: lit ? 2 : 1, borderColor: lit ? "#eab308" : "#d2d7df", backgroundColor: lit ? "#fefce8" : WHITE }}>
                    <Pressable onPress={() => setSpot(lit ? null : x.id)} accessibilityRole="button" accessibilityLabel={lit ? `Area ${n} is outlined in yellow on the map` : `Show area ${n} on the map`}
                      style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                      <AreaNumber n={n} color={COLORS[kind]} lit={lit} />
                      <Text style={{ flex: 1, fontSize: 15, fontWeight: "700", color: "#1c2330" }}>{long}</Text>
                      <Text style={{ fontSize: 14, color: "#1c2330", fontVariant: ["tabular-nums"] }}>{kind === "cut" ? "−" : ""}{sqft(totals.byId[x.id] ?? 0)}</Text>
                    </Pressable>
                    <View style={{ flexDirection: "row", gap: 6, flexWrap: "wrap" }}>
                      {PARTS.map((q) => (
                        <Pressable key={q.value} onPress={() => retype(x.id, q.value)} accessibilityRole="button" accessibilityLabel={`Make it ${q.long.toLowerCase()}`} accessibilityState={{ selected: kind === q.value }}
                          style={{ paddingHorizontal: 10, paddingVertical: 6, borderRadius: 14, borderWidth: kind === q.value ? 2 : 1, borderColor: kind === q.value ? COLORS[q.value] : "#c9ced6", backgroundColor: kind === q.value ? `${COLORS[q.value]}22` : WHITE }}>
                          <Text style={{ fontSize: 13, fontWeight: kind === q.value ? "700" : "500", color: "#1c2330" }}>{q.label}</Text>
                        </Pressable>
                      ))}
                    </View>
                    <View style={{ flexDirection: "row", gap: 8 }}>
                      <Pressable onPress={() => reopen(x.id)} disabled={points.length > 0} accessibilityRole="button" accessibilityLabel="Reopen to change it"
                        style={{ flex: 1, height: 40, borderRadius: 10, backgroundColor: "#1f6feb", alignItems: "center", justifyContent: "center", opacity: points.length ? 0.45 : 1 }}>
                        <Text numberOfLines={1} style={{ color: WHITE, fontSize: 14, fontWeight: "700" }}>{wide ? "Reopen to change it" : "Reopen"}</Text>
                      </Pressable>
                      <Pressable onPress={() => removeArea(x.id)} accessibilityRole="button" accessibilityLabel="Remove this area"
                        style={{ paddingHorizontal: 14, height: 40, borderRadius: 10, borderWidth: 1, borderColor: "#b42318", alignItems: "center", justifyContent: "center" }}>
                        <Text style={{ color: "#b42318", fontSize: 14, fontWeight: "700" }}>Remove</Text>
                      </Pressable>
                    </View>
                  </View>
                );
              })}
              {points.length && !reopened ? <Text style={{ color: "#667085", fontSize: 12 }}>Finish or undo the area you&apos;re tracing to reopen another.</Text> : null}
            </ScrollView>
          </Menu>
        </View>
      ) : null}

      {menu === "save" ? (
        <View pointerEvents="box-none" style={{ position: "absolute", top: 0, bottom: 0, left: 0, right: menuRight }}>
          <Menu title="SAVE MEASUREMENT" bottom={Math.max(insets.bottom + 12, keyboard + 12)} width={menuWidth} onClose={() => setMenu(null)}>
            <Text style={{ fontSize: 20, fontWeight: "800", color: "#1c2330" }}>Total lawn {sqft(totals.net)}</Text>
            {place ? <Text style={{ fontSize: 13, color: "#667085" }}>{place.address}</Text> : null}
            <Text style={{ fontSize: 13, fontWeight: "600", color: "#667085" }}>Name</Text>
            <TextInput value={name} onChangeText={setName} placeholder="The customer or the address" placeholderTextColor="#98a2b3" accessibilityLabel="Name"
              style={{ height: 46, borderWidth: 1, borderColor: "#c9ced6", borderRadius: 10, paddingHorizontal: 12, fontSize: 16, color: "#1c2330" }} />
            {place?.propertyId ? (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                <Switch value={onProperty} onValueChange={setOnProperty} accessibilityLabel={`Put the sizes on ${place.customer ?? "the"} property`} />
                <Text style={{ flex: 1, fontSize: 15, color: "#1c2330" }}>Put the sizes on the property ({place.customer})</Text>
              </View>
            ) : null}
            {place?.propertyId && onProperty && place.hasMeasurement ? <Text style={{ fontSize: 12, color: "#9a6100" }}>This property has a measurement on file: saving asks before using this one instead.</Text> : null}
            {saveError ? <Text style={{ color: "#b42318", fontSize: 13 }}>{saveError}</Text> : null}
            {saved ? (
              <View style={{ gap: 8 }}>
                <Text style={{ fontSize: 15, fontWeight: "700", color: "#0f7b4b" }}>✓ {saved}</Text>
                <View style={{ flexDirection: "row", gap: 8 }}>
                  <Pressable onPress={() => router.back()} accessibilityRole="button" style={{ flex: 1, height: 48, borderRadius: 12, backgroundColor: "#1f6feb", alignItems: "center", justifyContent: "center" }}>
                    <Text style={{ color: WHITE, fontSize: 16, fontWeight: "700" }}>Done</Text>
                  </Pressable>
                  <Pressable onPress={() => setMenu(null)} accessibilityRole="button" style={{ flex: 1, height: 48, borderRadius: 12, borderWidth: 1, borderColor: "#c9ced6", alignItems: "center", justifyContent: "center" }}>
                    <Text style={{ color: "#1c2330", fontSize: 16, fontWeight: "600" }}>Keep measuring</Text>
                  </Pressable>
                </View>
              </View>
            ) : (
              <Pressable onPress={() => void save()} disabled={busy} accessibilityRole="button" accessibilityLabel="Save measurement"
                style={({ pressed }) => ({ height: 52, borderRadius: 12, backgroundColor: "#2ea043", alignItems: "center", justifyContent: "center", opacity: busy ? 0.6 : pressed ? 0.85 : 1 })}>
                {busy ? <ActivityIndicator color={WHITE} /> : <Text style={{ color: WHITE, fontSize: 17, fontWeight: "700" }}>Save measurement</Text>}
              </Pressable>
            )}
            <Text style={{ fontSize: 12, color: "#667085" }}>
              {place?.propertyId && onProperty ? "The sizes go on the property, and the drawing on the website's Measure list." : "It goes on the website's Measure list."} Traced on: {photo.label}.
            </Text>
          </Menu>
        </View>
      ) : null}
    </View>
  );
}
