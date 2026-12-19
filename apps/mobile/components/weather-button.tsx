import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, Linking, Modal, Pressable, ScrollView, Text, View, useWindowDimensions } from "react-native";
import { forecastDays, type Forecast, type ForecastIcon, type WeatherLink } from "@crewdesk/shared";
import { api } from "@/lib/api";
import { Button, Divider, Row, Txt, useTheme } from "./ui";

/** What GET /company/forecast returns (the website's weather icon reads the same). */
type ForecastBox = { forecast: Forecast | null; stale: boolean; links: WeatherLink[]; problem: string | null; canEdit: boolean; spot?: "address" | "town" | "company" | "properties" | null };

const PICTURE: Record<ForecastIcon, string> = {
  sun: "☀️", moon: "🌙", partly: "⛅", "partly-night": "☁️", cloud: "☁️", rain: "🌧️", storm: "⛈️", snow: "🌨️", fog: "🌫️", wind: "💨",
};
/** Said under the forecast when it isn't for the business address itself. */
const SPOT_NOTE: Record<string, string> = {
  company: "This is the forecast for your real company's location: the test company's own address isn't on the map.",
  properties: "This is the forecast for the middle of the properties you work at: the business address couldn't be placed on a map.",
  town: "This is the forecast for your town: the street address couldn't be placed on a map.",
};
const QUARTER = 15 * 60_000;
/** "9 am", read from the forecast's own clock (the business's time). */
const hourLabel = (iso: string) => { const h = Number(iso.slice(11, 13)); return Number.isNaN(h) ? "" : `${h % 12 || 12} ${h < 12 ? "am" : "pm"}`; };
const untilLabel = (iso: string | null) => {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(+d)) return "";
  const sameDay = d.toDateString() === new Date().toDateString();
  return ` until ${d.toLocaleString([], sameDay ? { hour: "numeric", minute: "2-digit" } : { weekday: "short", hour: "numeric", minute: "2-digit" })}`;
};
const open = (url: string) => { Linking.openURL(url).catch(() => {}); };

/**
 * The weather in the top bar, as on the website: the hour's weather and temperature at the business address (a red
 * dot when the Weather Service has a warning out). Tap it for the forecast: warnings, now, the hours ahead, the days
 * ahead, and links to the Weather Service's pages and the company's own weather sites.
 */
export function WeatherButton() {
  const t = useTheme();
  const [box, setBox] = useState<ForecastBox | null>(null);
  const [failed, setFailed] = useState(false);
  const [shown, setShown] = useState(false);
  const loaded = useRef(0);
  // On a phone the top bar is narrow: the picture and the temperature only, a little smaller.
  const narrow = useWindowDimensions().width < 500;
  const load = useCallback(() => api<ForecastBox>("/company/forecast", { quiet: true }).then((b) => { setBox(b); setFailed(false); loaded.current = Date.now(); }, () => setFailed(true)), []);
  useEffect(() => {
    void load();
    // Kept fresh while the app is open, and caught up when it's come back to.
    const timer = setInterval(() => { if (AppState.currentState === "active") void load(); }, QUARTER);
    const sub = AppState.addEventListener("change", (s) => { if (s === "active" && Date.now() - loaded.current > QUARTER) void load(); });
    return () => { clearInterval(timer); sub.remove(); };
  }, [load]);
  const f = box?.forecast ?? null;
  const now = f?.hours[0] ?? null;
  const alerts = f?.alerts ?? [];
  // Nothing to show yet (or no forecast at all): no button, as the website shows only its plain icon.
  if (!box && !failed) return null;
  const label = now ? `Weather: ${now.short}${now.tempF != null ? `, ${now.tempF} degrees` : ""}${alerts.length ? `. ${alerts.length} weather ${alerts.length === 1 ? "alert" : "alerts"}` : ""}. Open the forecast` : "Weather forecast";
  return (
    <>
      <Pressable onPress={() => { if (Date.now() - loaded.current > 5 * 60_000) void load(); setShown(true); }} hitSlop={8} accessibilityRole="button" accessibilityLabel={label}
        style={{ marginRight: narrow ? 10 : 16, flexDirection: "row", alignItems: "center", gap: 3 }}>
        <Text allowFontScaling={false} style={{ fontSize: narrow ? 18 : 20 }}>{now ? PICTURE[now.icon] : "⛅"}</Text>
        {now?.tempF != null ? <Text allowFontScaling={false} style={{ color: t.text, fontSize: narrow ? 13 : 15, fontWeight: "600", fontVariant: ["tabular-nums"] }}>{now.tempF}°</Text> : null}
        {alerts.length ? <View pointerEvents="none" style={{ position: "absolute", top: -2, right: -6, width: 9, height: 9, borderRadius: 5, backgroundColor: t.bad }} /> : null}
      </Pressable>
      <Modal visible={shown} transparent animationType="fade" onRequestClose={() => setShown(false)} supportedOrientations={["portrait", "landscape"]}>
        <Pressable onPress={() => setShown(false)} style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.45)", justifyContent: "center", padding: 16 }} accessibilityLabel="Close the forecast">
          <Pressable onPress={() => {}} style={{ width: "100%", maxWidth: 520, maxHeight: "92%", alignSelf: "center", backgroundColor: t.surface, borderRadius: 14, borderWidth: 1, borderColor: t.border, overflow: "hidden" }}
            accessibilityRole="none" accessibilityLabel="Weather forecast">
            <ScrollView contentContainerStyle={{ padding: 16, gap: 10 }}>
              <Row>
                <Txt style={{ fontWeight: "700", fontSize: 18, flex: 1 }}>{f?.place || "Weather"}</Txt>
                {f ? <Pressable onPress={() => open(f.pages.forecast)} accessibilityRole="link"><Txt muted style={{ fontSize: 13 }}>National Weather Service ↗</Txt></Pressable> : null}
              </Row>
              {!box ? <Txt muted>Couldn't load the forecast. Check your connection and try again.</Txt> : null}
              {box && !f ? <Txt muted>{box.problem ?? "No forecast just now."}</Txt> : null}
              {f ? (
                <>
                  {f.alerts.map((a, i) => {
                    const severe = a.severity === "Extreme" || a.severity === "Severe";
                    return (
                      <Pressable key={i} onPress={() => open(a.url ?? f.pages.forecast)} accessibilityRole="link" accessibilityLabel={a.headline}
                        style={{ padding: 10, borderRadius: 8, backgroundColor: severe ? t.badBg : t.warnBg, borderWidth: 1, borderColor: severe ? t.bad : t.warn }}>
                        <Txt style={{ fontWeight: "700", color: severe ? t.bad : t.warn }}>⚠️ {a.event}<Txt style={{ fontWeight: "400", color: t.text }}>{untilLabel(a.ends)}</Txt></Txt>
                      </Pressable>
                    );
                  })}
                  {now ? (
                    <Row style={{ justifyContent: "flex-start", gap: 12 }}>
                      <Text allowFontScaling={false} style={{ fontSize: 40 }}>{PICTURE[now.icon]}</Text>
                      <Txt style={{ fontSize: 34, fontWeight: "700" }}>{now.tempF != null ? `${now.tempF}°` : "—"}</Txt>
                      <View style={{ flex: 1, gap: 2 }}>
                        <Txt style={{ fontWeight: "700" }}>{now.short || "Now"}</Txt>
                        <Txt muted style={{ fontSize: 13 }}>Wind {now.windMph != null ? `${now.windDir} ${now.windMph} mph`.trim() : "—"}{now.rainPct != null ? ` · Rain ${now.rainPct}%` : ""}{now.humidity != null ? ` · Humidity ${Math.round(now.humidity)}%` : ""}</Txt>
                      </View>
                    </Row>
                  ) : null}
                  {f.hours.length > 1 ? (
                    <>
                      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                        {f.hours.slice(0, 12).map((h) => (
                          <View key={h.at} style={{ alignItems: "center", gap: 2, minWidth: 52, paddingVertical: 6, paddingHorizontal: 4, borderRadius: 8, backgroundColor: t.bg }}
                            accessibilityLabel={`${hourLabel(h.at)}: ${h.short}, ${h.tempF ?? "no"} degrees${h.windMph != null ? `, wind ${h.windDir} ${h.windMph} miles an hour` : ""}${h.rainPct != null ? `, ${h.rainPct} percent chance of rain` : ""}`}>
                            <Txt muted style={{ fontSize: 12 }}>{hourLabel(h.at)}</Txt>
                            <Text allowFontScaling={false} style={{ fontSize: 18 }}>{PICTURE[h.icon]}</Text>
                            <Txt style={{ fontWeight: "700" }}>{h.tempF != null ? `${h.tempF}°` : "—"}</Txt>
                            <Txt muted style={{ fontSize: 11 }}>{h.windMph != null ? `${h.windMph} ${h.windDir}` : "—"}</Txt>
                            <Txt style={{ fontSize: 11, color: (h.rainPct ?? 0) >= 30 ? t.primary : t.muted, fontWeight: (h.rainPct ?? 0) >= 30 ? "700" : "400" }}>{h.rainPct != null ? `${h.rainPct}%` : " "}</Txt>
                          </View>
                        ))}
                      </ScrollView>
                      <Txt muted style={{ fontSize: 12 }}>Each hour: temperature, wind (mph and where it blows from), chance of rain</Txt>
                    </>
                  ) : null}
                  <Divider />
                  <Days f={f} />
                  <Txt muted style={{ fontSize: 12 }}>
                    {box?.stale ? "The Weather Service couldn't be reached just now; this is its last forecast" : "Forecast from the National Weather Service"}
                    {f.updatedAt ? `, written ${new Date(f.updatedAt).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" })}` : ""}. Tap a day for its details.
                    {box?.spot && SPOT_NOTE[box.spot] ? ` ${SPOT_NOTE[box.spot]}` : ""}
                  </Txt>
                  <Divider />
                  <Txt muted style={{ fontSize: 12, fontWeight: "700", letterSpacing: 0.5 }}>NATIONAL WEATHER SERVICE</Txt>
                  <Row style={{ flexWrap: "wrap", justifyContent: "flex-start", gap: 14 }}>
                    <Link title="7-day forecast" url={f.pages.forecast} />
                    <Link title="Hourly graph" url={f.pages.hourly} />
                    <Link title="Radar" url={f.pages.radar} />
                  </Row>
                </>
              ) : null}
              {box?.links.length ? (
                <>
                  <Txt muted style={{ fontSize: 12, fontWeight: "700", letterSpacing: 0.5 }}>MORE WEATHER</Txt>
                  <Row style={{ flexWrap: "wrap", justifyContent: "flex-start", gap: 14 }}>
                    {box.links.map((l, i) => <Link key={i} title={l.label} url={l.url} />)}
                  </Row>
                </>
              ) : null}
              <Button title="Close" kind="secondary" onPress={() => setShown(false)} />
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>
    </>
  );
}

function Link({ title, url }: { title: string; url: string }) {
  const t = useTheme();
  return <Pressable onPress={() => open(url)} accessibilityRole="link" hitSlop={6}><Txt style={{ color: t.primary, fontWeight: "600" }}>{title}</Txt></Pressable>;
}

/** The days ahead, a day to a line (with the night after it); tap one for the Weather Service's words. */
function Days({ f }: { f: Forecast }) {
  const t = useTheme();
  const [openDay, setOpenDay] = useState<string | null>(null);
  return (
    <View style={{ gap: 2 }}>
      {forecastDays(f.periods).map((d) => (
        <Pressable key={d.name} onPress={() => setOpenDay(openDay === d.name ? null : d.name)} accessibilityRole="button" accessibilityState={{ expanded: openDay === d.name }}
          style={{ paddingVertical: 6, gap: 4 }}>
          <Row style={{ gap: 8 }}>
            <Txt style={{ fontWeight: "600", width: 104 }} numberOfLines={1}>{d.name}</Txt>
            <Text allowFontScaling={false} style={{ fontSize: 18, width: 26 }}>{PICTURE[d.icon]}</Text>
            <Txt style={{ width: 70 }}>{d.hi != null ? <Txt style={{ fontWeight: "700" }}>{d.hi}°</Txt> : null}{d.hi != null && d.lo != null ? " / " : ""}{d.lo != null ? <Txt muted>{d.lo}°</Txt> : null}</Txt>
            <Txt muted style={{ flex: 1, fontSize: 13 }} numberOfLines={1}>{d.short}</Txt>
            <Txt style={{ fontSize: 13, color: (d.rain ?? 0) >= 30 ? t.primary : t.muted, fontWeight: (d.rain ?? 0) >= 30 ? "700" : "400" }}>{d.rain ? `${d.rain}%` : ""}</Txt>
          </Row>
          {openDay === d.name ? <Txt style={{ fontSize: 14 }}>{d.detail}{d.wind && !d.detail ? `Wind ${d.wind}.` : ""}</Txt> : null}
        </Pressable>
      ))}
    </View>
  );
}
