import { useEffect, useState, type ReactNode } from "react";
import { Alert, Image, Linking, Modal, Platform, Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { API_URL, WEB_URL, api } from "@/lib/api";
import { Txt, useTheme } from "./ui";

type LawnImage = {
  width: number; height: number;
  /** The aerial photo of the area, straight from the photo's map server. */
  base: string;
  photo: string;
  /** The measured outlines over a clear background, the same size (a signed Crewdesk link that works for the day). */
  overlay: string;
  address: string;
  measuredAt: string;
  sizes: { front: number | null; back: number | null; other: number | null; total: number | null };
  key: { label: string; color: string }[];
};

const n = (v: number) => Math.round(v).toLocaleString("en-US");

/**
 * Each property's picture once per few hours (its outlines' link works for 12), so scrolling past stops or switching
 * tabs doesn't fetch it again; a failed or empty answer is tried again next time.
 */
const KEEP_MS = 6 * 3_600_000;
const kept = new Map<string, { at: number; data: LawnImage }>();
function useLawnImage(propertyId: string) {
  const fresh = kept.get(propertyId);
  const [data, setData] = useState<LawnImage | null>(fresh && Date.now() - fresh.at < KEEP_MS ? fresh.data : null);
  useEffect(() => {
    const k = kept.get(propertyId);
    if (k && Date.now() - k.at < KEEP_MS) { setData(k.data); return; }
    let live = true;
    api<LawnImage>(`/lawn-picture/${propertyId}/image`, { quiet: true }).then((d) => {
      kept.set(propertyId, { at: Date.now(), data: d });
      if (live) setData(d);
    }, () => { /* no picture, or no signal: nothing to show */ });
    return () => { live = false; };
  }, [propertyId]);
  return data;
}

/** The photo with the outlines laid exactly on it, at the given size. */
function Layers({ data, width, height }: { data: LawnImage; width: number; height: number }) {
  return (
    <View style={{ width, height, backgroundColor: "#c8d1c0", overflow: "hidden" }}>
      <Image source={{ uri: data.base }} style={StyleSheet.absoluteFill} resizeMode="stretch" accessible={false} />
      <Image source={{ uri: `${API_URL}${data.overlay}` }} style={StyleSheet.absoluteFill} resizeMode="stretch" accessible={false} />
    </View>
  );
}

/**
 * The property's lawn picture (its saved measurement over the aerial photo), small, for the right of the customer's
 * info. Tapping it opens it full screen, with the sizes and what the colors mean.
 */
export function LawnThumb({ propertyId, width = 116 }: { propertyId: string; width?: number }) {
  const t = useTheme();
  const data = useLawnImage(propertyId);
  const [open, setOpen] = useState(false);
  const win = useWindowDimensions();
  const inset = useSafeAreaInsets();
  if (!data) return null;
  const thumbH = Math.round((width * data.height) / data.width);
  // Full screen: as big as fits, leaving room for the sizes underneath.
  const room = { w: win.width - 16, h: win.height - inset.top - inset.bottom - 150 };
  const scale = Math.min(room.w / data.width, room.h / data.height);
  const sizes: [string, number | null][] = [["Front", data.sizes.front], ["Back", data.sizes.back], ["Other", data.sizes.other], ["Total", data.sizes.total]];
  const shown = sizes.filter(([k, v]) => v != null && (k !== "Other" || v >= 5));
  /** The same picture in the phone's browser, where it can be pinched on any phone. */
  const inBrowser = async () => {
    try {
      const r = await api<{ path: string }>(`/lawn-picture/${propertyId}/link`, { method: "POST", body: {} });
      await Linking.openURL(WEB_URL + r.path);
    } catch (e) { Alert.alert("Couldn't open the lawn picture", (e as Error).message); }
  };
  return (
    <>
      <Pressable onPress={() => setOpen(true)} accessibilityRole="imagebutton" accessibilityLabel={`Lawn picture for ${data.address}. Tap to see it full size`}
        style={{ alignItems: "center", gap: 2 }}>
        <View style={{ borderRadius: 8, overflow: "hidden", borderWidth: 1, borderColor: t.border }}>
          <Layers data={data} width={width} height={thumbH} />
        </View>
        <Txt muted style={{ fontSize: 11 }}>Tap to enlarge</Txt>
      </Pressable>
      <Modal visible={open} animationType="fade" onRequestClose={() => setOpen(false)} supportedOrientations={["portrait", "landscape"]}>
        <View style={{ flex: 1, backgroundColor: "#000", paddingTop: inset.top, paddingBottom: inset.bottom }}>
          <View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 12, paddingVertical: 8, gap: 8 }}>
            <Txt style={{ color: "#fff", fontWeight: "700", flex: 1 }} numberOfLines={1}>{data.address}</Txt>
            <Pressable onPress={() => setOpen(false)} accessibilityRole="button" accessibilityLabel="Close the lawn picture" hitSlop={12}>
              <Txt style={{ color: "#fff", fontSize: 17, fontWeight: "700" }}>Close ✕</Txt>
            </Pressable>
          </View>
          {/* Pinch to zoom where the phone allows it (iPhone and iPad); elsewhere it fills the screen. */}
          <ScrollView maximumZoomScale={5} minimumZoomScale={1} centerContent bouncesZoom
            contentContainerStyle={{ flexGrow: 1, alignItems: "center", justifyContent: "center" }}>
            <Layers data={data} width={Math.round(data.width * scale)} height={Math.round(data.height * scale)} />
          </ScrollView>
          <View style={{ padding: 12, gap: 6 }}>
            {shown.length ? <Txt style={{ color: "#fff" }}>{shown.map(([k, v]) => `${k} ${n(v!)} sq ft`).join(" · ")}</Txt> : null}
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
              {data.key.map((k) => (
                <View key={k.label} style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
                  <View style={{ width: 12, height: 12, borderRadius: 2, backgroundColor: k.color }} />
                  <Txt style={{ color: "#ddd", fontSize: 12 }}>{k.label}</Txt>
                </View>
              ))}
            </View>
            <Row2>
              <Txt style={{ color: "#aaa", fontSize: 12, flex: 1 }}>
                Measured {new Date(data.measuredAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })} · {data.photo}
                {Platform.OS === "ios" ? " · Pinch to zoom" : ""}
              </Txt>
              <Pressable onPress={inBrowser} accessibilityRole="link" hitSlop={8}><Txt style={{ color: "#8ab4ff", fontSize: 12 }}>Open in browser</Txt></Pressable>
            </Row2>
          </View>
        </View>
      </Modal>
    </>
  );
}

const Row2 = ({ children }: { children: ReactNode }) => <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>{children}</View>;
