import { useState } from "react";
import { Image, Modal, Pressable, View, useWindowDimensions } from "react-native";
import { useLocalSearchParams } from "expo-router";
import { PHOTO_LABELS, PHOTO_LABEL_NAMES, isImageType, isPhotoLabel, type PhotoLabel } from "@crewdesk/shared";
import { API_URL, authHeaders, fmtDate } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { Card, ErrorText, Row, Screen, Txt, useTheme } from "@/components/ui";

type Photo = {
  id: string; fileName: string; contentType: string; caption: string | null; label: string | null; createdAt: string; uploadedBy: string | null;
  visit: { id: string; number: number; title: string; date: string | null };
};

/**
 * The photos at a property, from every work order there, newest first: what the last tech saw (a problem spot, the
 * gate) before this one starts. Opened from "Photos at this property" on a stop.
 */
export default function PropertyPhotos() {
  const t = useTheme();
  const { id, address } = useLocalSearchParams<{ id: string; address?: string }>();
  const { width } = useWindowDimensions();
  const { data, loading, reload, error } = useApi<{ total: number; photos: Photo[] }>(`/property-photos/${id}?limit=120`);
  const [only, setOnly] = useState<PhotoLabel | null>(null);
  const [open, setOpen] = useState<Photo | null>(null);
  // Pictures only: a video opens from the work order on the website.
  const all = (data?.photos ?? []).filter((p) => isImageType(p.contentType));
  const labelled = PHOTO_LABELS.filter((l) => all.some((p) => p.label === l));
  const photos = only && labelled.includes(only) ? all.filter((p) => p.label === only) : all;
  const size = Math.floor((width - 16 * 2 - 12 * 2 - 8 * 2) / 3);
  const src = (p: Photo) => ({ uri: `${API_URL}/property-photos/${id}/${p.id}`, headers: authHeaders() });
  const chip = (key: string, label: string, on: boolean, press: () => void) => (
    <Pressable key={key} onPress={press} accessibilityRole="button" accessibilityState={{ selected: on }} accessibilityLabel={`Show ${label}`}
      style={{ paddingHorizontal: 12, paddingVertical: 7, borderRadius: 8, borderWidth: 1, borderColor: on ? t.primary : t.border, backgroundColor: on ? t.primary : "transparent" }}>
      <Txt style={{ color: on ? "#fff" : t.text, fontSize: 14 }}>{label}</Txt>
    </Pressable>
  );
  return (
    <Screen refreshing={loading} onRefresh={reload}>
      <ErrorText error={error} />
      <Card title={address ? String(address) : "Photos at this property"}>
        {data && !all.length ? <Txt muted>No photos here yet. Photos added to a work order at this property show here.</Txt> : null}
        {labelled.length > 0 ? (
          <Row style={{ justifyContent: "flex-start", flexWrap: "wrap", gap: 6 }}>
            {chip("all", `All · ${all.length}`, !only, () => setOnly(null))}
            {labelled.map((l) => chip(l, `${PHOTO_LABEL_NAMES[l]} · ${all.filter((p) => p.label === l).length}`, only === l, () => setOnly(only === l ? null : l)))}
          </Row>
        ) : null}
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {photos.map((p) => (
            <Pressable key={p.id} onPress={() => setOpen(p)} accessibilityRole="imagebutton" accessibilityLabel={`${isPhotoLabel(p.label) ? `${PHOTO_LABEL_NAMES[p.label]} photo` : "Photo"} from work order ${p.visit.number}${p.visit.date ? `, ${fmtDate(p.visit.date)}` : ""}`} style={{ width: size }}>
              <Image source={src(p)} style={{ width: size, height: size, borderRadius: 8, backgroundColor: t.border }} resizeMode="cover" />
              <Txt muted style={{ fontSize: 11 }} numberOfLines={1}>{isPhotoLabel(p.label) ? `${PHOTO_LABEL_NAMES[p.label]} · ` : ""}{p.visit.date ? fmtDate(p.visit.date) : `WO-${p.visit.number}`}</Txt>
            </Pressable>
          ))}
        </View>
        {data && data.total > (data.photos?.length ?? 0) ? <Txt muted style={{ fontSize: 12 }}>Showing the newest {data.photos.length} of {data.total}.</Txt> : null}
      </Card>
      <Modal visible={!!open} transparent animationType="fade" onRequestClose={() => setOpen(null)}>
        <Pressable onPress={() => setOpen(null)} accessibilityRole="button" accessibilityLabel="Close the photo" style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.92)", justifyContent: "center", padding: 12, gap: 10 }}>
          {open ? (
            <>
              <Image source={src(open)} style={{ width: "100%", height: "72%" }} resizeMode="contain" />
              <Txt style={{ color: "#fff", fontWeight: "600" }}>{[isPhotoLabel(open.label) ? PHOTO_LABEL_NAMES[open.label] : null, `WO-${open.visit.number} ${open.visit.title}`, open.visit.date ? fmtDate(open.visit.date) : null].filter(Boolean).join(" · ")}</Txt>
              {open.caption ? <Txt style={{ color: "#fff" }}>{open.caption}</Txt> : null}
              <Txt style={{ color: "#bbb", fontSize: 12 }}>{[open.uploadedBy, "Tap anywhere to close"].filter(Boolean).join(" · ")}</Txt>
            </>
          ) : null}
        </Pressable>
      </Modal>
    </Screen>
  );
}
