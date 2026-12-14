import { Stack, router, useLocalSearchParams } from "expo-router";
import { useApi } from "@/lib/hooks";
import { ErrorText, Screen } from "@/components/ui";
import { AssetView } from "@/components/asset-view";

export default function Asset() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data: a, loading, reload, error } = useApi(`/assets/${id}`);
  if (!a) return <Screen><ErrorText error={error} /></Screen>;
  return (
    <Screen refreshing={loading} onRefresh={reload}>
      <Stack.Screen options={{ title: a.name }} />
      <AssetView a={a} reload={reload} onInspect={() => router.push(`/inspect/${a.id}`)} />
    </Screen>
  );
}
