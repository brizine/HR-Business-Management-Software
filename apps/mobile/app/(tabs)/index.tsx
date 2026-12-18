import { useState } from "react";
import { View, useWindowDimensions } from "react-native";
import { useAuth } from "@/lib/auth";
import { refreshClock } from "@/lib/clock";
import { MyWorkOrdersCard } from "@/components/my-work-orders";
import { Screen, Txt, useTheme } from "@/components/ui";

/**
 * Today (the app opens here): your stops in route order with about when you'll reach each, overdue ones first and the
 * rest of the week after. The next stop is open; tap any other to open it. Your clock is the status in the top bar.
 */
export default function Today() {
  const { me } = useAuth();
  const t = useTheme();
  const [refreshKey, setRefreshKey] = useState(0);
  // The stop list and the open stop side by side when the page itself is wide enough (a tablet held sideways). Measured
  // from the page, not the window: the window's size can lag behind after the tablet is turned or the app comes back.
  const guess = useWindowDimensions().width - 100;
  const [width, setWidth] = useState(guess);
  const split = width >= 800;
  const refresh = () => { setRefreshKey((k) => k + 1); refreshClock(); };
  const date = new Date().toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" });
  const heading = (
    <View style={{ gap: 2 }}>
      <Txt style={{ fontSize: 22, fontWeight: "700" }}>Today</Txt>
      <Txt muted>{date}{me ? ` · ${me.user.firstName}` : ""}</Txt>
    </View>
  );
  return (
    <View style={{ flex: 1, backgroundColor: t.bg }} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
      {split ? (
        // Side by side: the heading stays put and each column scrolls on its own.
        <View style={{ flex: 1, padding: 16, paddingBottom: 0, gap: 12 }}>
          {heading}
          <MyWorkOrdersCard refreshKey={refreshKey} compact split onRefresh={refresh} />
        </View>
      ) : (
        <Screen full refreshing={false} onRefresh={refresh}>
          {heading}
          <MyWorkOrdersCard refreshKey={refreshKey} compact />
        </Screen>
      )}
    </View>
  );
}
