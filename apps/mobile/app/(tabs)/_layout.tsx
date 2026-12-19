import { useEffect } from "react";
import { Tabs, router } from "expo-router";
import { Linking, Pressable, Text, View, useWindowDimensions, type ColorValue } from "react-native";
import { useTheme } from "@/components/ui";
import { useUnread } from "@/lib/unread";
import { useTextsUnread } from "@/lib/texts";
import { useEmailsUnread } from "@/lib/emails";
import { CompanyLogo } from "@/components/company-logo";
import { useAuth } from "@/lib/auth";
import { UpdateButton } from "@/lib/updates";
import { ClockChip } from "@/components/clock-chip";
import { WeatherButton } from "@/components/weather-button";
import { useTaskCount } from "@/lib/task-count";
import { land } from "@/lib/landing";
import { WEB_URL } from "@/lib/api";
import { TestMark } from "@/components/test-company";

// Icons keep one size whatever the phone's text size (a larger text setting would make the emoji
// overflow the tab bar and get cut off), centered in an equal-width box.
const icon = (glyph: string) => ({ color }: { color: ColorValue }) => (
  <View style={{ minWidth: 32, alignItems: "center", justifyContent: "center" }}>
    <Text allowFontScaling={false} style={{ color, fontSize: 22, lineHeight: 28, textAlign: "center" }}>{glyph}</Text>
  </View>
);

/** A phone's top bar (under 500 points wide): everything a little tighter, so it all fits. */
const useNarrow = () => useWindowDimensions().width < 500;

function Bell() {
  const t = useTheme();
  const narrow = useNarrow();
  const { unread } = useUnread();
  return (
    <Pressable onPress={() => router.push("/notifications")} hitSlop={10} style={{ marginRight: narrow ? 12 : 16 }} accessibilityLabel={`Notifications, ${unread} unread`}>
      <Text allowFontScaling={false} style={{ fontSize: 22 }}>🔔</Text>
      {unread > 0 && (
        // Centered over the bell (a wider "99+" grows equally both ways).
        <View pointerEvents="none" style={{ position: "absolute", top: -10, left: -12, right: -12, alignItems: "center" }}>
          <View style={{ backgroundColor: t.bad, borderRadius: 9, minWidth: 18, height: 18, alignItems: "center", justifyContent: "center", paddingHorizontal: 4 }}>
            <Text allowFontScaling={false} style={{ color: "#fff", fontSize: 11, fontWeight: "700" }}>{unread > 99 ? "99+" : unread}</Text>
          </View>
        </View>
      )}
    </Pressable>
  );
}

/** The chat icon by the bell (for the people who answer texts): opens Text Messages, with how many are unread. */
function TextsIcon() {
  const t = useTheme();
  const narrow = useNarrow();
  const { allowed, unread } = useTextsUnread();
  if (!allowed) return null;
  return (
    <Pressable onPress={() => router.push("/texts" as never)} hitSlop={10} style={{ marginRight: narrow ? 14 : 20 }} accessibilityRole="button" accessibilityLabel={`Text messages, ${unread} unread`}>
      <Text allowFontScaling={false} style={{ fontSize: 22 }}>💬</Text>
      {unread > 0 && (
        <View pointerEvents="none" style={{ position: "absolute", top: -10, left: -12, right: -12, alignItems: "center" }}>
          <View style={{ backgroundColor: t.bad, borderRadius: 9, minWidth: 18, height: 18, alignItems: "center", justifyContent: "center", paddingHorizontal: 4 }}>
            <Text allowFontScaling={false} style={{ color: "#fff", fontSize: 11, fontWeight: "700" }}>{unread > 99 ? "99+" : unread}</Text>
          </View>
        </View>
      )}
    </Pressable>
  );
}

/** The envelope by the chat icon (Customers & billing managers): opens Emails, with how many are unread. */
function EmailsIcon() {
  const t = useTheme();
  const narrow = useNarrow();
  const { allowed, unread } = useEmailsUnread();
  if (!allowed) return null;
  return (
    <Pressable onPress={() => router.push("/emails" as never)} hitSlop={10} style={{ marginRight: narrow ? 14 : 20 }} accessibilityRole="button" accessibilityLabel={`Emails, ${unread} unread`}>
      <Text allowFontScaling={false} style={{ fontSize: 22 }}>✉️</Text>
      {unread > 0 && (
        <View pointerEvents="none" style={{ position: "absolute", top: -10, left: -12, right: -12, alignItems: "center" }}>
          <View style={{ backgroundColor: t.bad, borderRadius: 9, minWidth: 18, height: 18, alignItems: "center", justifyContent: "center", paddingHorizontal: 4 }}>
            <Text allowFontScaling={false} style={{ color: "#fff", fontSize: 11, fontWeight: "700" }}>{unread > 99 ? "99+" : unread}</Text>
          </View>
        </View>
      )}
    </Pressable>
  );
}

export default function TabsLayout() {
  const t = useTheme();
  const { me, can } = useAuth();
  // The bar at the top shows the company logo; the name only when there's no logo (they overlapped), and not on a
  // phone, where the weather, clock and icons take the width.
  const { width } = useWindowDimensions();
  const headerTitle = me?.company.hasLogo || width < 500 ? "" : me?.company.name ?? "";
  const tasks = useTaskCount();
  const office = !!me && can("manager", "customers");
  // Wide screens (tablets): the tabs become a rail down the left side.
  const rail = width >= 768;
  // Just signed in: clocked out opens the Time Clock, on the clock stays on Today.
  useEffect(() => { if (me) land(); }, [me?.user.id]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Tabs screenOptions={{ tabBarActiveTintColor: t.primary, headerStyle: { backgroundColor: t.surface }, headerTintColor: t.text, tabBarPosition: rail ? "left" : "bottom", tabBarVariant: rail ? "material" : "uikit", tabBarStyle: rail ? { backgroundColor: t.surface, width: 96, paddingTop: 8 } : { backgroundColor: t.surface, paddingHorizontal: 0 }, tabBarItemStyle: rail ? { paddingVertical: 6, alignItems: "center" } : { flex: 1, paddingHorizontal: 0, alignItems: "center" }, tabBarLabelPosition: "below-icon", tabBarLabelStyle: { fontSize: 11, textAlign: "center" }, tabBarAllowFontScaling: false, headerTitle, ...(width < 500 ? { headerTitleAlign: "left" as const } : {}), headerRight: () => <View style={{ flexDirection: "row", alignItems: "center" }}><UpdateButton /><WeatherButton /><ClockChip /><EmailsIcon /><TextsIcon /><Bell /></View>, headerLeft: () => <View style={{ marginLeft: width < 500 ? 12 : 16, flexDirection: "row", alignItems: "center", gap: width < 500 ? 5 : 8 }}>{width < 500 ? <CompanyLogo height={24} maxWidth={88} /> : <CompanyLogo />}<TestMark /></View> }}>
      <Tabs.Screen name="index" options={{ title: "Today", tabBarIcon: icon("📋") }} />
      {/* Everyone clocks in and out, so the Time Clock has its own tab (and the app opens on it when you're clocked out). */}
      <Tabs.Screen name="clock" options={{ title: "Clock", tabBarIcon: icon("⏱️") }} />
      <Tabs.Screen name="customers" options={{ title: "Customers", tabBarIcon: icon("🏠") }} />
      {/* Measuring a lawn, for Customers & billing managers: on the tablet rail (phones have it on More). */}
      {/* Measure opens the map where you are straight away (Search on it finds an address or a customer). */}
      <Tabs.Screen name="measure" options={{ title: "Measure", tabBarIcon: icon("📐"), href: office && rail ? undefined : null }}
        listeners={{ tabPress: (e) => { e.preventDefault(); router.push("/measure/here" as never); } }} />
      {/* Office: Crewdesk's website in the browser (it does everything on a tablet), for Customers & billing managers.
          On the tablet rail only; phones have it on More, so the bottom bar keeps room. */}
      <Tabs.Screen name="office" options={{ title: "Office", tabBarIcon: icon("🖥️"), href: office && rail ? undefined : null }}
        listeners={{ tabPress: (e) => { e.preventDefault(); Linking.openURL(WEB_URL).catch(() => {}); } }} />
      <Tabs.Screen name="schedule" options={{ title: "Schedule", tabBarIcon: icon("📅") }} />
      <Tabs.Screen name="spray-mix" options={{ title: "Spray Mix", tabBarIcon: icon("🧪") }} />
      <Tabs.Screen name="fleet" options={{ title: "Fleet", tabBarIcon: icon("🚚") }} />
      <Tabs.Screen name="more" options={{ title: "More", tabBarIcon: icon("☰"), tabBarBadge: tasks ? (tasks > 99 ? "99+" : tasks) : undefined }} />
    </Tabs>
  );
}
