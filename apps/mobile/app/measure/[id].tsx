import { useEffect, useState } from "react";
import { Alert, Platform, View } from "react-native";
import * as Location from "expo-location";
import { Stack, router, useLocalSearchParams } from "expo-router";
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
 * Measure a lawn (Manager in "Customers in the app"; app version 1.2.0 on), with the satellite map filling the
 * screen: trace it with the crosshair or by tapping, and Save puts the drawing on the property with its sizes, as
 * Property Info → Measurement does on the website. A property that has a drawing already opens with it, to add to or
 * redo. `here` (from the Measure tab): measure where you're standing, for a quick size; nothing is saved.
 */
export default function MeasureScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const here0 = id === "here";
  const { data, error } = useApi<MeasureData>(here0 ? null : `/field/properties/${id}/measurement`);
  const [here, setHere] = useState<{ lat: number; lng: number } | null>(null);
  const [whereError, setWhereError] = useState<string | null>(null);
  const [shapes, setShapes] = useState<Drawn[] | null>(here0 ? [] : null);
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  useEffect(() => { if (data && shapes === null) setShapes((data.measurement?.shapes ?? []).filter((s) => s.kind !== "line")); }, [data, shapes]);
  // No pin on the property yet (or measuring where you are): start where you're standing.
  useEffect(() => {
    if (!here0 && (!data || data.center || data.measurement)) return;
    (async () => {
      try {
        const { granted } = await Location.requestForegroundPermissionsAsync();
        if (!granted) { setWhereError("Allow location for Crewdesk to start the map where you're standing."); return; }
        const pos = (await Location.getLastKnownPositionAsync({ maxAge: 120_000 })) ?? (await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }));
        setHere({ lat: pos.coords.latitude, lng: pos.coords.longitude });
      } catch { setWhereError("Couldn't find where you are."); }
    })();
  }, [data, here0]);

  const header = <Stack.Screen options={{ title: here0 ? "Measure (not saved)" : data ? `Measure: ${data.address}` : "Measure the Lawn" }} />;
  if (!mapAvailable) return <Screen>{header}<Card><Txt>Measuring needs the satellite map, which this phone doesn&apos;t have yet. Measure it on the website (Property Info → Measurement), or type the size on the estimate.</Txt></Card></Screen>;
  if ((!here0 && !data) || shapes === null) return <Screen>{header}<Card>{error ? <ErrorText error={error} /> : <Txt muted>Loading…</Txt>}</Card></Screen>;
  const center = data?.measurement ? { lat: data.measurement.lat, lng: data.measurement.lng } : data?.center ?? here;
  if (!center) return <Screen>{header}<Card><Txt muted>{whereError ?? "Finding where you are… (allow location, or open the property once it has a pin)"}</Txt></Card></Screen>;

  const save = async (replace: boolean) => {
    setBusy(true); setSaveError(null);
    try {
      const r = await api<{ sizes: { lawnSqFt: number; frontSqFt: number | null; backSqFt: number | null } }>(`/field/properties/${id}/measurement`, {
        body: { shapes, lat: center.lat, lng: center.lng, zoom: 20, replace },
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

  const footer = here0 ? (
    <Txt muted style={{ fontSize: 12, textAlign: "center" }}>A quick measurement: it isn&apos;t saved. To keep it on a property, open the property from the Measure tab.</Txt>
  ) : saved ? (
    <View style={{ gap: 6 }}>
      <Txt style={{ fontWeight: "700" }}>✓ {saved}</Txt>
      <Button title="Done" onPress={() => router.back()} />
    </View>
  ) : (
    <View style={{ gap: 6 }}>
      <ErrorText error={saveError} />
      <Button title={data?.measurement ? "Save (replaces the measurement on file)" : "Save to the property"} onPress={() => void save(!!data?.measurement)} busy={busy}
        disabled={!shapes.some((s) => s.kind === "turf")} />
    </View>
  );
  return (
    <View style={{ flex: 1 }}>
      {header}
      <MeasureMap center={center} initial={shapes} onChange={(s) => { setShapes(s); setSaved(null); }} footer={footer}
        title={here0 ? "Where you are" : `${data!.customer} · ${data!.address}${data!.sizes.lawnSqFt ? ` · on file ${data!.sizes.lawnSqFt.toLocaleString()} sq ft` : ""}`} />
    </View>
  );
}
