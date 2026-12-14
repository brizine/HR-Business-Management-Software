import { useMemo, useRef, useState } from "react";
import { View, useWindowDimensions } from "react-native";
import MapView, { Marker, Polygon, Polyline, type MapPressEvent } from "react-native-maps";
import { measureTotals, type MeasureShape } from "@crewdesk/shared";
import { Chips } from "./chips";
import { Button, Row, Txt, useTheme } from "./ui";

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

/**
 * Tracing a lawn on the satellite map (Apple Maps on iPhone and iPad; Android once a Google key is in place): pick
 * what you're tracing (front, back or other lawn, or a cut-out for a bed, the drive or the house), tap the corners,
 * then Finish this area. The totals update as you go.
 */
export function MeasureMap({ center, initial, onChange }: { center: { lat: number; lng: number }; initial: Drawn[]; onChange: (shapes: Drawn[]) => void }) {
  const t = useTheme();
  const { height } = useWindowDimensions();
  const [shapes, setShapes] = useState<Drawn[]>(initial);
  const [part, setPart] = useState<Part>("front");
  const [points, setPoints] = useState<Pt[]>([]);
  const n = useRef(initial.length);
  const totals = useMemo(() => totalsOf(shapes), [shapes]);
  const update = (next: Drawn[]) => { setShapes(next); onChange(next); };
  const tap = (e: MapPressEvent) => { const c = e.nativeEvent.coordinate; setPoints((p) => [...p, [c.latitude, c.longitude]]); };
  const finish = () => {
    if (points.length < 3) return;
    n.current += 1;
    update([...shapes, { id: `a${n.current}`, kind: part === "cut" ? "cut" : "turf", zone: part === "front" || part === "back" ? part : null, points }]);
    setPoints([]);
  };
  const ll = (p: Pt) => ({ latitude: p[0], longitude: p[1] });
  return (
    <View style={{ gap: 10 }}>
      <View style={{ height: Math.max(320, Math.round(height * 0.55)), borderRadius: 12, overflow: "hidden", borderWidth: 1, borderColor: t.border }}>
        <MapView style={{ flex: 1 }} mapType="satellite" onPress={tap} showsUserLocation toolbarEnabled={false} rotateEnabled={false} pitchEnabled={false}
          initialRegion={{ latitude: center.lat, longitude: center.lng, latitudeDelta: 0.0012, longitudeDelta: 0.0012 }}>
          {shapes.map((s) => (
            <Polygon key={s.id} coordinates={s.points.map(ll)} strokeColor={COLORS[partOf(s)]} strokeWidth={2} fillColor={`${COLORS[partOf(s)]}55`} />
          ))}
          {points.length > 1 ? <Polyline coordinates={points.map(ll)} strokeColor={COLORS[part]} strokeWidth={3} /> : null}
          {points.map((p, i) => (
            <Marker key={i} coordinate={ll(p)} anchor={{ x: 0.5, y: 0.5 }} tracksViewChanges={false}>
              <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: COLORS[part], borderWidth: 2, borderColor: "#fff" }} />
            </Marker>
          ))}
        </MapView>
      </View>
      <Chips label="Tracing" options={PARTS} value={part} onChange={(v) => { setPart(v); }} />
      <Txt muted style={{ fontSize: 12 }}>
        {points.length ? `${points.length} corner${points.length === 1 ? "" : "s"} tapped. Tap Finish this area after the last one.` : "Tap each corner of the area on the map. Pinch to zoom in close first."}
      </Txt>
      <Row>
        <View style={{ flex: 1 }}><Button title="Finish this area" onPress={finish} disabled={points.length < 3} /></View>
        <View style={{ flex: 1 }}><Button title="Undo corner" kind="secondary" onPress={() => setPoints((p) => p.slice(0, -1))} disabled={!points.length} /></View>
      </Row>
      <Button title="Remove the last area" kind="secondary" onPress={() => update(shapes.slice(0, -1))} disabled={!shapes.length} />
      <View style={{ gap: 2 }}>
        <Row><Txt style={{ fontWeight: "700" }}>Lawn</Txt><Txt style={{ fontWeight: "700" }}>{sqft(totals.net)}</Txt></Row>
        {totals.front ? <Row><Txt muted>Front</Txt><Txt muted>{sqft(totals.front)}</Txt></Row> : null}
        {totals.back ? <Row><Txt muted>Back</Txt><Txt muted>{sqft(totals.back)}</Txt></Row> : null}
        <Txt muted style={{ fontSize: 12 }}>{shapes.length} area{shapes.length === 1 ? "" : "s"} drawn{shapes.some((s) => s.kind === "cut") ? ", cut-outs taken off" : ""}.</Txt>
      </View>
    </View>
  );
}
