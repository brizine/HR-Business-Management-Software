import { useEffect, useMemo, useRef } from "react";
import { Platform, View } from "react-native";
import Constants from "expo-constants";
import MapView, { Marker } from "react-native-maps";
import { useTheme } from "./ui";

export interface MapStop { id: string; n: number; lat: number; lng: number; title: string; address: string; done: boolean }

/**
 * Android draws maps with Google Maps, which needs a key in app.json (android.config.googleMaps.apiKey); without one
 * the map would crash the app, so Android shows no map until it's there. iPhones and iPads use Apple Maps (no key).
 */
export const mapAvailable = Platform.OS === "ios" || !!(Constants.expoConfig?.android as { config?: { googleMaps?: { apiKey?: string } } } | undefined)?.config?.googleMaps?.apiKey;

/**
 * Today's stops on a map, numbered in route order (done ones greyed), with where you are. Tap a pin's label to open
 * that stop. The map fits itself to the stops.
 */
export function StopMap({ stops, selected, onOpen, height = 240 }: { stops: MapStop[]; selected?: string | null; onOpen: (id: string) => void; height?: number }) {
  const t = useTheme();
  const map = useRef<MapView>(null);
  const key = useMemo(() => stops.map((s) => s.id).join(","), [stops]);
  useEffect(() => {
    if (!stops.length) return;
    const fit = setTimeout(() => map.current?.fitToCoordinates(stops.map((s) => ({ latitude: s.lat, longitude: s.lng })), {
      edgePadding: { top: 40, right: 40, bottom: 40, left: 40 }, animated: false,
    }), 300);
    return () => clearTimeout(fit);
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!mapAvailable || !stops.length) return null;
  return (
    <View style={{ height, borderRadius: 12, overflow: "hidden", borderWidth: 1, borderColor: t.border }}>
      <MapView ref={map} style={{ flex: 1 }} showsUserLocation showsMyLocationButton={false} toolbarEnabled={false}
        initialRegion={{ latitude: stops[0].lat, longitude: stops[0].lng, latitudeDelta: 0.2, longitudeDelta: 0.2 }}>
        {stops.map((s) => (
          <Marker key={s.id} coordinate={{ latitude: s.lat, longitude: s.lng }} title={`${s.n}. ${s.title}`} description={s.address}
            pinColor={s.id === selected ? t.primary : s.done ? "gray" : "red"} onCalloutPress={() => onOpen(s.id)} />
        ))}
      </MapView>
    </View>
  );
}
