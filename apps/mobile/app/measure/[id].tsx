import { useEffect, useState } from "react";
import { Alert, Platform, View } from "react-native";
import * as Location from "expo-location";
import { router, useLocalSearchParams } from "expo-router";
import { api } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { MeasureMap, type Drawn } from "@/components/measure-map";
import { mapAvailable } from "@/components/stop-map";
import { Button, Card, ErrorText, Screen, Txt } from "@/components/ui";

interface MeasureData {
  customer: string;
  address: string;
  center: { lat: number; lng: number } | null;
  sizes: { lawnSqFt: number | null; frontSqFt: number | null; backSqFt: number | null };
  measurement: { id: string; shapes: Drawn[]; lat: number; lng: number; netSqFt: number; drawnBy: string; updatedAt: string } | null;
}

/** Asks first (the browser preview has no alert buttons, so it asks the browser's way). */
function confirmThen(title: string, message: string, go: () => void) {
  if (Platform.OS === "web") { if (globalThis.confirm?.(`${title}\n\n${message}`)) go(); return; }
  Alert.alert(title, message, [{ text: "Cancel", style: "cancel" }, { text: "Yes", onPress: go }]);
}

/**
 * Measure a lawn (Manager in "Customers in the app"; app version 1.2.0 on): trace it on the satellite map, and Save
 * puts the drawing on the property with its sizes, as Property Info → Measurement does on the website. A property
 * that has a drawing already opens with it, to add to or redo.
 */
export default function MeasureScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data, error } = useApi<MeasureData>(`/field/properties/${id}/measurement`);
  const [here, setHere] = useState<{ lat: number; lng: number } | null>(null);
  const [shapes, setShapes] = useState<Drawn[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  useEffect(() => { if (data && shapes === null) setShapes((data.measurement?.shapes ?? []).filter((s) => s.kind !== "line")); }, [data, shapes]);
  // No pin on the property yet: start where you're standing.
  useEffect(() => {
    if (!data || data.center || data.measurement) return;
    (async () => {
      try {
        const { granted } = await Location.requestForegroundPermissionsAsync();
        if (!granted) return;
        const pos = (await Location.getLastKnownPositionAsync({ maxAge: 120_000 })) ?? (await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }));
        setHere({ lat: pos.coords.latitude, lng: pos.coords.longitude });
      } catch { /* the map can still be moved by hand */ }
    })();
  }, [data]);

  if (!mapAvailable) return <Screen><Card><Txt>Measuring needs the satellite map, which this phone doesn&apos;t have yet. Measure it on the website (Property Info → Measurement), or type the size on the estimate.</Txt></Card></Screen>;
  if (!data || shapes === null) return <Screen><Card>{error ? <ErrorText error={error} /> : <Txt muted>Loading…</Txt>}</Card></Screen>;
  const center = data.measurement ? { lat: data.measurement.lat, lng: data.measurement.lng } : data.center ?? here;

  const save = async (replace: boolean) => {
    setBusy(true); setSaveError(null);
    try {
      const at = center ?? { lat: shapes[0].points[0][0], lng: shapes[0].points[0][1] };
      const r = await api<{ sizes: { lawnSqFt: number; frontSqFt: number | null; backSqFt: number | null } }>(`/field/properties/${id}/measurement`, {
        body: { shapes, lat: at.lat, lng: at.lng, zoom: 20, replace },
      });
      const s = r.sizes;
      setSaved(`Saved on the property: ${s.lawnSqFt.toLocaleString()} sq ft${s.frontSqFt ? `, front ${s.frontSqFt.toLocaleString()}` : ""}${s.backSqFt ? `, back ${s.backSqFt.toLocaleString()}` : ""}.`);
    } catch (e) {
      const err = e as Error & { code?: string };
      if (err.code === "has_measurement" || /already has a measurement/.test(err.message)) {
        confirmThen("Use this measurement?", "This property already has a measurement. Use this one instead? Its sizes become the property's (the old drawing stays on the website's Measure page).", () => { void save(true); });
      } else setSaveError(err.message);
    } finally { setBusy(false); }
  };

  return (
    <Screen>
      <Card title={`Measure: ${data.address}`}>
        <Txt muted>{data.customer}{data.sizes.lawnSqFt ? ` · on file now: ${data.sizes.lawnSqFt.toLocaleString()} sq ft` : " · no lawn size on file yet"}</Txt>
        {center ? (
          <MeasureMap center={center} initial={shapes} onChange={(s) => { setShapes(s); setSaved(null); }} />
        ) : <Txt muted>Finding where you are… (allow location, or open the property once it has a pin)</Txt>}
        <ErrorText error={saveError} />
        {saved ? (
          <View style={{ gap: 8 }}>
            <Txt style={{ fontWeight: "600" }}>✓ {saved}</Txt>
            <Button title="Back to the property" onPress={() => router.back()} />
          </View>
        ) : (
          <Button title={data.measurement ? "Save (replaces the measurement on file)" : "Save to the property"} onPress={() => void save(!!data.measurement)} busy={busy}
            disabled={!shapes.some((s) => s.kind === "turf")} />
        )}
      </Card>
    </Screen>
  );
}
