import { useMemo, useRef, useState, type ReactNode } from "react";
import { Pressable, Text, View, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import MapView, { Marker, Polygon, Polyline, type MapPressEvent, type Region } from "react-native-maps";
import { measureTotals, type MeasureShape } from "@crewdesk/shared";

export type Part = "front" | "back" | "other" | "cut";
type Pt = [number, number];
export type Drawn = Pick<MeasureShape, "id" | "kind" | "zone" | "points">;

const PARTS: { value: Part; label: string }[] = [
  { value: "front", label: "Front lawn" }, { value: "back", label: "Back lawn" }, { value: "other", label: "Other lawn" }, { value: "cut", label: "Cut-out" },
];
const COLORS: Record<Part, string> = { front: "#22c55e", back: "#3b82f6", other: "#eab308", cut: "#ef4444" };
const partOf = (s: Drawn): Part => (s.kind === "cut" ? "cut" : s.zone === "front" ? "front" : s.zone === "back" ? "back" : "other");
const sqft = (n: number | null | undefined) => `${Math.round(n ?? 0).toLocaleString()} sq ft`;

/** The totals the way the website's Measure page works them out: lawn areas less cut-outs, and the front and back parts. */
export function totalsOf(shapes: Drawn[]) {
  const t = measureTotals(shapes.filter((s) => s.kind !== "line" && s.points.length >= 3));
  return { net: t.netSqFt, front: t.frontSqFt, back: t.backSqFt };
}

/** A button on the panel over the map. */
function Tool({ label, onPress, disabled, strong, color }: { label: string; onPress: () => void; disabled?: boolean; strong?: boolean; color?: string }) {
  return (
    <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: !!disabled }}
      style={{ flexGrow: 1, flexBasis: 0, minWidth: 96, paddingVertical: 11, paddingHorizontal: 8, borderRadius: 10, alignItems: "center", opacity: disabled ? 0.4 : 1,
        backgroundColor: strong ? (color ?? "#1f6feb") : "#ffffff", borderWidth: 1, borderColor: strong ? (color ?? "#1f6feb") : "#c9ced6" }}>
      <Text allowFontScaling={false} style={{ fontSize: 15, fontWeight: "700", color: strong ? "#fff" : "#1c2330" }}>{label}</Text>
    </Pressable>
  );
}

/** The crosshair in the middle of the map: move the map until it sits on a corner, then Add point. */
function Crosshair() {
  const line = { position: "absolute" as const, backgroundColor: "#ffffff", borderColor: "#000000", borderWidth: 1 };
  return (
    <View pointerEvents="none" style={{ position: "absolute", top: 0, bottom: 0, left: 0, right: 0, alignItems: "center", justifyContent: "center" }}>
      <View style={{ width: 56, height: 56, alignItems: "center", justifyContent: "center" }}>
        <View style={{ ...line, width: 56, height: 4, borderRadius: 2 }} />
        <View style={{ ...line, width: 4, height: 56, borderRadius: 2 }} />
        <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: "#ef4444", borderWidth: 2, borderColor: "#ffffff" }} />
      </View>
    </View>
  );
}

/**
 * Tracing a lawn on the satellite map (Apple Maps on iPhone and iPad; Android once a Google key is in place), with the
 * map filling the screen so it can be zoomed right in. Pick what you're tracing (front, back or other lawn, or a
 * cut-out for a bed, the drive or the house), then for each corner either move the map until the crosshair sits on it
 * and tap Add point, or tap the corner on the map. Finish area closes it. The totals show at the top as you go.
 * `title`: the address line at the top; `footer`: what goes under the tools (Save, or a word that nothing is saved).
 */
export function MeasureMap({ center, initial, onChange, title, footer }: { center: { lat: number; lng: number }; initial: Drawn[]; onChange: (shapes: Drawn[]) => void; title?: string; footer?: ReactNode }) {
  const insets = useSafeAreaInsets();
  const wide = useWindowDimensions().width >= 700;
  const [shapes, setShapes] = useState<Drawn[]>(initial);
  const [part, setPart] = useState<Part>("front");
  const [points, setPoints] = useState<Pt[]>([]);
  // Where the crosshair is: the middle of the map as it was last moved to.
  const [mid, setMid] = useState<Pt>([center.lat, center.lng]);
  const n = useRef(initial.length);
  const totals = useMemo(() => totalsOf(shapes), [shapes]);
  const update = (next: Drawn[]) => { setShapes(next); onChange(next); };
  const tap = (e: MapPressEvent) => { const c = e.nativeEvent.coordinate; setPoints((p) => [...p, [c.latitude, c.longitude]]); };
  const addAtCrosshair = () => setPoints((p) => [...p, mid]);
  const finish = () => {
    if (points.length < 3) return;
    n.current += 1;
    update([...shapes, { id: `a${n.current}`, kind: part === "cut" ? "cut" : "turf", zone: part === "front" || part === "back" ? part : null, points }]);
    setPoints([]);
  };
  const ll = (p: Pt) => ({ latitude: p[0], longitude: p[1] });
  const moved = (r: Region) => setMid([r.latitude, r.longitude]);
  return (
    <View style={{ flex: 1 }}>
      <MapView style={{ position: "absolute", top: 0, bottom: 0, left: 0, right: 0 }} mapType="satellite" onPress={tap} onRegionChangeComplete={moved}
        showsUserLocation toolbarEnabled={false} rotateEnabled={false} pitchEnabled={false}
        initialRegion={{ latitude: center.lat, longitude: center.lng, latitudeDelta: 0.0012, longitudeDelta: 0.0012 }}>
        {shapes.map((s) => (
          <Polygon key={s.id} coordinates={s.points.map(ll)} strokeColor={COLORS[partOf(s)]} strokeWidth={2} fillColor={`${COLORS[partOf(s)]}55`} />
        ))}
        {points.length > 1 ? <Polyline coordinates={points.map(ll)} strokeColor={COLORS[part]} strokeWidth={3} /> : null}
        {points.map((p, i) => (
          <Marker key={i} coordinate={ll(p)} anchor={{ x: 0.5, y: 0.5 }} tracksViewChanges={false}>
            <View style={{ width: 14, height: 14, borderRadius: 7, backgroundColor: COLORS[part], borderWidth: 2, borderColor: "#fff" }} />
          </Marker>
        ))}
      </MapView>
      <Crosshair />

      {/* At the top: the property and the totals so far. */}
      <View pointerEvents="none" style={{ position: "absolute", top: 10, left: 10, right: 10, alignItems: "center" }}>
        <View style={{ backgroundColor: "#000000b3", borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8, maxWidth: 640 }}>
          {title ? <Text allowFontScaling={false} numberOfLines={1} style={{ color: "#fff", fontSize: 13 }}>{title}</Text> : null}
          <Text allowFontScaling={false} style={{ color: "#fff", fontSize: 17, fontWeight: "800" }}>
            Lawn {sqft(totals.net)}{totals.front ? `  ·  Front ${sqft(totals.front)}` : ""}{totals.back ? `  ·  Back ${sqft(totals.back)}` : ""}
          </Text>
          <Text allowFontScaling={false} style={{ color: "#e5e7eb", fontSize: 12 }}>
            {points.length ? `${points.length} point${points.length === 1 ? "" : "s"} on this ${PARTS.find((x) => x.value === part)!.label.toLowerCase()}: Finish area after the last one.` : "Move the map so the crosshair sits on a corner, then Add point (or tap the corner)."}
          </Text>
        </View>
      </View>

      {/* At the bottom: what you're tracing, and the tools. */}
      <View style={{ position: "absolute", left: 10, right: 10, bottom: insets.bottom + 10, alignItems: "center" }}>
        <View style={{ width: "100%", maxWidth: wide ? 720 : undefined, gap: 8, padding: 10, borderRadius: 14, backgroundColor: "#f6f7f9f0", borderWidth: 1, borderColor: "#d2d7df" }}>
          <View style={{ flexDirection: "row", gap: 6 }}>
            {PARTS.map((x) => {
              const on = x.value === part;
              return (
                <Pressable key={x.value} onPress={() => setPart(x.value)} accessibilityRole="button" accessibilityState={{ selected: on }} accessibilityLabel={`Tracing: ${x.label}`}
                  style={{ flex: 1, paddingVertical: 8, borderRadius: 8, alignItems: "center", borderWidth: 2, borderColor: COLORS[x.value], backgroundColor: on ? COLORS[x.value] : "#ffffff" }}>
                  <Text allowFontScaling={false} style={{ fontWeight: "700", fontSize: 13, color: on ? "#fff" : "#1c2330" }}>{x.label}</Text>
                </Pressable>
              );
            })}
          </View>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            <Tool label="＋ Add point" strong color={COLORS[part]} onPress={addAtCrosshair} />
            <Tool label="↶ Undo point" onPress={() => setPoints((p) => p.slice(0, -1))} disabled={!points.length} />
            <Tool label="✓ Finish area" strong onPress={finish} disabled={points.length < 3} />
            <Tool label="🗑 Last area" onPress={() => update(shapes.slice(0, -1))} disabled={!shapes.length} />
          </View>
          {footer}
        </View>
      </View>
    </View>
  );
}
