import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { Pressable, Text, View, type GestureResponderEvent } from "react-native";
import { COLORS, partOf, type Drawn, type Part, type Photo, type Pt } from "@/lib/measure";

export interface AreaLabel { id: string; n: number; part: Part; at: Pt }

export interface MeasureMapHandle {
  moveTo(lat: number, lng: number): void;
  center(): Promise<Pt | null>;
}

interface Props {
  start: { lat: number; lng: number };
  photo: Photo;
  shapes: Drawn[];
  points: Pt[];
  part: Part;
  aim: Pt;
  dotMeters: number;
  selected?: number | null;
  pin?: Pt | null;
  pinLabel?: string;
  labels?: AreaLabel[];
  spot?: string | null;
  onMove: (mid: Pt, longitudeDelta: number, settled: boolean) => void;
  onTap: (p: Pt) => void;
}

/** Meters across one pixel of the stand-in map (about a satellite map zoomed right in). */
const M = 0.15;
const DEG = 111_320;

/**
 * The browser preview has no satellite map (measuring is in the app on iPhone and iPad): a plain stand-in where a click
 * places a corner at that spot, so the tools, totals, search and saving can be tried in a browser.
 */
export const MeasureMapView = forwardRef<MeasureMapHandle, Props>(function MeasureMapView({ start, shapes, points, part, selected, pin, labels, spot, onMove, onTap }, ref) {
  const [center, setCenter] = useState(start);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const here = useRef(center);
  here.current = center;
  useImperativeHandle(ref, () => ({ moveTo: (lat, lng) => setCenter({ lat, lng }), center: async () => [here.current.lat, here.current.lng] }), []);
  const cos = Math.cos((center.lat * Math.PI) / 180);
  // Reports how much of the world is across it, so the screen's sizes (dots, snapping reach) match this stand-in's scale.
  useEffect(() => { if (size.w) onMove([center.lat, center.lng], (size.w * M) / (DEG * cos), true); }, [center, size.w]); // eslint-disable-line react-hooks/exhaustive-deps
  const toPt = (x: number, y: number): Pt => [center.lat - ((y - size.h / 2) * M) / DEG, center.lng + ((x - size.w / 2) * M) / (DEG * cos)];
  const toXY = (p: Pt) => ({ left: size.w / 2 + ((p[1] - center.lng) * DEG * cos) / M - 5, top: size.h / 2 - ((p[0] - center.lat) * DEG) / M - 5 });
  const tap = (e: GestureResponderEvent) => {
    const n = e.nativeEvent as unknown as { locationX?: number; locationY?: number; offsetX?: number; offsetY?: number };
    onTap(toPt(n.locationX ?? n.offsetX ?? 0, n.locationY ?? n.offsetY ?? 0));
  };
  const dot = (p: Pt, color: string, key: string) => (
    <View key={key} testID={key.startsWith("p") ? "corner" : undefined} pointerEvents="none" style={{ position: "absolute", ...toXY(p), width: 10, height: 10, borderRadius: 5, backgroundColor: color, borderWidth: 2, borderColor: "#fff" }} />
  );
  return (
    <Pressable testID="measure-map" accessibilityLabel="Map (preview)" onPress={tap} onLayout={(e) => setSize({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}
      style={{ position: "absolute", top: 0, bottom: 0, left: 0, right: 0, backgroundColor: "#5b5a45" }}>
      <Text style={{ position: "absolute", left: 16, bottom: 100, color: "#ffffffaa", fontSize: 13 }}>
        The aerial photo shows in the app on an iPhone or iPad. In this preview, click to place corners.
      </Text>
      {shapes.flatMap((s) => s.points.map((p, i) => dot(p, s.id === spot ? "#fde047" : COLORS[partOf(s)], `${s.id}-${i}`)))}
      {(labels ?? []).map((l) => {
        const lit = l.id === spot;
        const r = lit ? 15 : 12;
        return (
          <View key={l.id} testID={lit ? "area-label-lit" : "area-label"} accessibilityLabel={`Area ${l.n}`} pointerEvents="none"
            style={{ position: "absolute", left: toXY(l.at).left + 5 - r, top: toXY(l.at).top + 5 - r, minWidth: r * 2, height: r * 2, borderRadius: r, paddingHorizontal: 5, backgroundColor: COLORS[l.part], borderWidth: lit ? 3 : 2, borderColor: lit ? "#fde047" : "#fff", alignItems: "center", justifyContent: "center" }}>
            <Text style={{ color: "#fff", fontWeight: "800", fontSize: lit ? 15 : 13 }}>{l.n}</Text>
          </View>
        );
      })}
      {points.map((p, i) => (i === selected ? (
        <View key={`p${i}`} testID="selected-corner" pointerEvents="none" style={{ position: "absolute", left: toXY(p).left - 4, top: toXY(p).top - 4, width: 18, height: 18, borderRadius: 9, backgroundColor: "#fde047", borderWidth: 3, borderColor: "#000" }} />
      ) : dot(p, COLORS[part], `p${i}`)))}
      {pin ? <View testID="house-pin" pointerEvents="none" style={{ position: "absolute", left: toXY(pin).left - 2, top: toXY(pin).top - 22, alignItems: "center" }}>
        <View style={{ width: 14, height: 14, borderRadius: 7, backgroundColor: "#e5484d", borderWidth: 2, borderColor: "#fff" }} />
        <View style={{ width: 2, height: 12, backgroundColor: "#e5484d" }} />
      </View> : null}
    </Pressable>
  );
});
