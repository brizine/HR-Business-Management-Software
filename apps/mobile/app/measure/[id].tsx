import { useEffect, useState } from "react";
import { Platform } from "react-native";
import * as Location from "expo-location";
import { Stack, useLocalSearchParams } from "expo-router";
import { useApi } from "@/lib/hooks";
import type { Drawn } from "@/lib/measure";
import { MeasureScreen } from "@/components/measure-screen";
import { mapAvailable } from "@/components/stop-map";
import { Card, ErrorText, Screen, Txt } from "@/components/ui";

interface MeasureData {
  customer: string;
  address: string;
  center: { lat: number; lng: number } | null;
  sizes: { lawnSqFt: number | null; frontSqFt: number | null; backSqFt: number | null };
  measurement: { id: string; shapes: Drawn[]; lat: number; lng: number; netSqFt: number; drawnBy: string; updatedAt: string } | null;
}

/** Where the map starts when you can't be found and nothing else says where: the middle of Norman, as address search does. */
const FALLBACK = { lat: 35.2226, lng: -97.4395 };

/**
 * Measure a lawn (Manager in "Customers in the app"; app version 1.2.0 on): a property opens with its drawing on file
 * (if any) to add to or redo, and Save can put the sizes on it; `here` (the Measure tab) starts where you're standing,
 * and Search finds an address or a customer from there.
 */
export default function MeasureRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const here0 = id === "here";
  const { data, error } = useApi<MeasureData>(here0 ? null : `/field/properties/${id}/measurement`);
  const [here, setHere] = useState<{ lat: number; lng: number } | null>(null);

  // Measuring where you are, or a property with no pin yet: start where you're standing (else Norman: Search from there).
  useEffect(() => {
    if (!here0 && (!data || data.center || data.measurement)) return;
    (async () => {
      try {
        const { granted } = await Location.requestForegroundPermissionsAsync();
        if (!granted) { setHere(FALLBACK); return; }
        const pos = (await Location.getLastKnownPositionAsync({ maxAge: 120_000 })) ?? (await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }));
        setHere({ lat: pos.coords.latitude, lng: pos.coords.longitude });
      } catch { setHere(FALLBACK); }
    })();
  }, [data, here0]);

  const header = <Stack.Screen options={{ headerShown: false }} />;
  const plain = <Stack.Screen options={{ headerShown: true, title: "Measure the Lawn" }} />;
  // The browser preview has a stand-in map (no photo) so the tools can be tried there.
  if (!mapAvailable && Platform.OS !== "web") return <Screen>{plain}<Card><Txt>Measuring needs the satellite map, which this device doesn&apos;t have yet. Measure it on the website (Property Info → Measurement), or type the size on the estimate.</Txt></Card></Screen>;
  if (!here0 && !data) return <Screen>{plain}<Card>{error ? <ErrorText error={error} /> : <Txt muted>Loading…</Txt>}</Card></Screen>;
  const start = data?.measurement ? { lat: data.measurement.lat, lng: data.measurement.lng } : data?.center ?? here;
  if (!start) return <Screen>{plain}<Card><Txt muted>Finding where you are… (allow location, or use Search on the map)</Txt></Card></Screen>;
  return (
    <>
      {header}
      <MeasureScreen start={start} initial={(data?.measurement?.shapes ?? []).filter((s) => s.kind !== "line")}
        pin={data?.center ? [data.center.lat, data.center.lng] : null}
        place={data ? { propertyId: id, customer: data.customer, address: data.address, hasMeasurement: !!data.measurement } : null} />
    </>
  );
}
