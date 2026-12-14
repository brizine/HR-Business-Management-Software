import { router, useLocalSearchParams } from "expo-router";
import { Screen } from "@/components/ui";
import { InspectionForm } from "@/components/inspection-form";

export default function Inspect() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return (
    <Screen>
      <InspectionForm assetId={id} onDone={() => router.back()} />
    </Screen>
  );
}
