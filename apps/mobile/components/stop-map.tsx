import { useEffect, useMemo, useRef, useState } from "react";
import { Modal, Platform, Pressable, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Constants from "expo-constants";
import MapView, { Marker } from "react-native-maps";
import { useTheme } from "./ui";

export interface MapStop { id: string; n: number; lat: number; lng: number; title: string; address: string; done: boolean }

/**
 * Android draws maps with Google Maps, which needs a key in app.json (android.config.googleMaps.apiKey); without one
 * the map would crash the app, so Android shows no map until it's there. iPhones and iPads use Apple Maps (no key).
 */
export const mapAvailable = Platform.OS === "ios" || !!(Constants.expoConfig?.android as { config?: { googleMaps?: { apiKey?: string } } } | undefined)?.config?.googleMaps?.apiKey;

/** A stop's route number in a round marker: blue for the open stop, grey once done, red for the rest. */
function StopNumber({ n, color }: { n: number; color: string }) {
  return (
    <View style={{ minWidth: 30, height: 30, borderRadius: 15, paddingHorizontal: 6, backgroundColor: color, borderWidth: 2, borderColor: "#fff", alignItems: "center", justifyContent: "center",
      shadowColor: "#000", shadowOpacity: 0.35, shadowRadius: 2, shadowOffset: { width: 0, height: 1 } }}>
      <Text allowFontScaling={false} style={{ color: "#fff", fontWeight: "800", fontSize: 14 }}>{n}</Text>
    </View>
  );
}

/** The map itself: fits itself to the stops; tapping a number opens that stop. */
function StopMapView({ stops, selected, onOpen }: { stops: MapStop[]; selected?: string | null; onOpen: (id: string) => void }) {
  const t = useTheme();
  const map = useRef<MapView>(null);
  const key = useMemo(() => stops.map((s) => s.id).join(","), [stops]);
  useEffect(() => {
    if (!stops.length) return;
    const fit = setTimeout(() => map.current?.fitToCoordinates(stops.map((s) => ({ latitude: s.lat, longitude: s.lng })), {
      edgePadding: { top: 50, right: 50, bottom: 50, left: 50 }, animated: false,
    }), 300);
    return () => clearTimeout(fit);
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <MapView ref={map} style={{ flex: 1 }} showsUserLocation showsMyLocationButton={false} toolbarEnabled={false}
      initialRegion={{ latitude: stops[0].lat, longitude: stops[0].lng, latitudeDelta: 0.2, longitudeDelta: 0.2 }}>
      {stops.map((s) => (
        // The key carries the colour, so a marker drawn once is drawn again when it's opened or done.
        <Marker key={`${s.id}-${s.id === selected}-${s.done}`} coordinate={{ latitude: s.lat, longitude: s.lng }} title={`${s.n}. ${s.title}`} description={s.address}
          anchor={{ x: 0.5, y: 0.5 }} tracksViewChanges={false} onPress={() => onOpen(s.id)} onCalloutPress={() => onOpen(s.id)}>
          <StopNumber n={s.n} color={s.id === selected ? t.primary : s.done ? "#6b7280" : "#dc2626"} />
        </Marker>
      ))}
    </MapView>
  );
}

/** A round button over the map's corner. */
function MapButton({ label, glyph, onPress }: { label: string; glyph: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} hitSlop={8}
      style={{ backgroundColor: "#ffffffee", borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8, borderWidth: 1, borderColor: "#d2d7df", flexDirection: "row", alignItems: "center", gap: 6 }}>
      <Text allowFontScaling={false} style={{ fontSize: 18, color: "#1c2330" }}>{glyph}</Text>
      <Text allowFontScaling={false} style={{ fontSize: 14, fontWeight: "700", color: "#1c2330" }}>{label}</Text>
    </Pressable>
  );
}

/**
 * Today's stops on a map, each marked with its route number (the open one blue, done ones grey), with where you are.
 * Tap a number to open that stop. Expand blows the map up to the whole screen; Close puts it back.
 */
export function StopMap({ stops, selected, onOpen, height = 240 }: { stops: MapStop[]; selected?: string | null; onOpen: (id: string) => void; height?: number }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const [big, setBig] = useState(false);
  if (!mapAvailable || !stops.length) return null;
  return (
    <>
      <View style={{ height, borderRadius: 12, overflow: "hidden", borderWidth: 1, borderColor: t.border }}>
        <StopMapView stops={stops} selected={selected} onOpen={onOpen} />
        <View style={{ position: "absolute", top: 8, right: 8 }}>
          <MapButton label="Expand" glyph="⤢" onPress={() => setBig(true)} />
        </View>
      </View>
      <Modal visible={big} animationType="fade" presentationStyle="fullScreen" supportedOrientations={["portrait", "landscape"]} onRequestClose={() => setBig(false)}>
        <View style={{ flex: 1, backgroundColor: t.bg }}>
          <StopMapView stops={stops} selected={selected} onOpen={(id) => { setBig(false); onOpen(id); }} />
          <View style={{ position: "absolute", top: insets.top + 10, right: 12 }}>
            <MapButton label="Close" glyph="⤡" onPress={() => setBig(false)} />
          </View>
        </View>
      </Modal>
    </>
  );
}
