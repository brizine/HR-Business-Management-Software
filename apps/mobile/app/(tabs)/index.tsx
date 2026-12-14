import { useState } from "react";
import { View, useWindowDimensions } from "react-native";
import { useAuth } from "@/lib/auth";
import { refreshClock } from "@/lib/clock";
import { MyWorkOrdersCard } from "@/components/my-work-orders";
import { Screen, Txt } from "@/components/ui";

/**
 * Today (the app opens here): your stops in route order with about when you'll reach each, overdue ones first and the
 * rest of the week after. The next stop is open; tap any other to open it. Your clock is the status in the top bar.
 */
export default function Today() {
  const { me } = useAuth();
  const [refreshKey, setRefreshKey] = useState(0);
  // A tablet (or a phone turned sideways with room): the stop list and the open stop side by side.
  const split = useWindowDimensions().width >= 900;
  const date = new Date().toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" });
  return (
    <Screen full refreshing={false} onRefresh={() => { setRefreshKey((k) => k + 1); refreshClock(); }}>
      <View style={{ gap: 2 }}>
        <Txt style={{ fontSize: 22, fontWeight: "700" }}>Today</Txt>
        <Txt muted>{date}{me ? ` · ${me.user.firstName}` : ""}</Txt>
      </View>
      <MyWorkOrdersCard refreshKey={refreshKey} compact split={split} />
    </Screen>
  );
}
