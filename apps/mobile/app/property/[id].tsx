import { useLocalSearchParams } from "expo-router";
import { useApi } from "@/lib/hooks";
import type { FieldProperty } from "@/lib/field";
import { PropertyView } from "@/components/property-view";
import { Card, ErrorText, Screen, Txt } from "@/components/ui";

/** A property opened from Customers on a phone (a tablet shows it beside the list instead). */
export default function PropertyScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data, error, loading, reload } = useApi<FieldProperty>(`/field/properties/${id}`);
  return (
    <Screen refreshing={loading} onRefresh={reload}>
      {data ? <PropertyView data={data} onChanged={reload} /> : <Card>{error ? <ErrorText error={error} /> : <Txt muted>Loading…</Txt>}</Card>}
    </Screen>
  );
}
