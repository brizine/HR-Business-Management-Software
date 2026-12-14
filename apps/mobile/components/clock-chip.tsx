import { router } from "expo-router";
import { Pressable, Text, View } from "react-native";
import { clockWords, useClockStatus } from "@/lib/clock";
import { useTheme } from "./ui";

/**
 * The top bar's clock status: Clocked in (green), On lunch or On break (amber), red past the usual length, Clocked
 * out (plain). Tap it for the Time Clock: clock in or out, lunch, breaks and your hours.
 */
export function ClockChip() {
  const t = useTheme();
  const status = useClockStatus();
  if (!status) return null;
  const w = clockWords(status);
  const tone = w.over ? t.bad : w.kind === "in" ? t.ok : w.kind === "out" ? t.muted : t.warn;
  const fill = w.over ? t.badBg : w.kind === "in" ? t.okBg : w.kind === "out" ? "transparent" : t.warnBg;
  return (
    <Pressable onPress={() => router.push("/clock" as never)} hitSlop={8} accessibilityRole="button"
      accessibilityLabel={`${w.label}${w.time ? ` ${w.time}` : ""}. Open the time clock`}
      style={{ marginRight: 14, paddingHorizontal: 10, height: 30, borderRadius: 15, borderWidth: 1, borderColor: tone, backgroundColor: fill, flexDirection: "row", alignItems: "center", gap: 6 }}>
      <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: tone }} />
      <Text allowFontScaling={false} style={{ color: t.text, fontSize: 13, fontWeight: "600" }}>{w.label}</Text>
      {w.time ? <Text allowFontScaling={false} style={{ color: t.text, fontSize: 13, fontVariant: ["tabular-nums"] }}>{w.time}</Text> : null}
    </Pressable>
  );
}
