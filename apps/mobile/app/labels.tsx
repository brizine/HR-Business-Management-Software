import { useState } from "react";
import { Alert, Pressable, View } from "react-native";
import { SIGNAL_WORD_LABELS } from "@crewdesk/shared";
import { fmtDate } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { openLabel } from "@/lib/labels";
import { Badge, Card, Divider, ErrorText, Input, Row, Screen, Txt, useTheme } from "@/components/ui";

type Row = {
  productId: string; name: string; manufacturer: string | null; epaRegNo: string | null; signalWord: string; reiHours: number | null; restrictedUse: boolean;
  label: { id: string; contentType: string; uploadedAt: string };
};

/** Every product's label, to read before mixing or applying (uploaded in Chemical Tracking → Products on the website). */
export default function ProductLabels() {
  const t = useTheme();
  const { data, loading, reload, error } = useApi<Row[]>("/product-labels");
  const [q, setQ] = useState("");
  const [opening, setOpening] = useState<string | null>(null);
  const term = q.trim().toLowerCase();
  const rows = (data ?? []).filter((r) => !term || [r.name, r.manufacturer, r.epaRegNo].some((x) => x?.toLowerCase().includes(term)));
  const open = async (r: Row) => {
    setOpening(r.productId);
    try { await openLabel(r.label.id); } catch (e) { Alert.alert("Couldn't open the label", (e as Error).message); } finally { setOpening(null); }
  };
  return (
    <Screen refreshing={loading} onRefresh={reload}>
      <Input label="Search" value={q} onChangeText={setQ} placeholder="Product name, maker or EPA #" />
      <ErrorText error={error} />
      <Card>
        {data && !rows.length ? <Txt muted>{term ? "No label matches that." : "No product labels yet. The office uploads them on the website."}</Txt> : null}
        {rows.map((r, i) => (
          <View key={r.productId}>
            {i > 0 ? <Divider /> : null}
            <Pressable onPress={() => open(r)} accessibilityRole="button" accessibilityLabel={`Open the label for ${r.name}`} style={{ paddingVertical: 10, gap: 2 }}>
              <Row>
                <Txt style={{ fontWeight: "600", flex: 1 }}>{r.name}</Txt>
                {r.restrictedUse ? <Badge value="RUP" /> : null}
                <Txt style={{ color: t.primary, fontWeight: "600" }}>{opening === r.productId ? "Opening…" : "📄 Open"}</Txt>
              </Row>
              <Txt muted style={{ fontSize: 13 }}>
                {[r.manufacturer, r.epaRegNo && `EPA ${r.epaRegNo}`, r.signalWord !== "none" && (SIGNAL_WORD_LABELS[r.signalWord as keyof typeof SIGNAL_WORD_LABELS] ?? r.signalWord), r.reiHours != null && `Re-entry ${r.reiHours} h`].filter(Boolean).join(" · ")}
              </Txt>
              <Txt muted style={{ fontSize: 12 }}>{r.label.contentType === "application/pdf" ? "PDF" : "Photo"} · uploaded {fmtDate(r.label.uploadedAt)}</Txt>
            </Pressable>
          </View>
        ))}
      </Card>
    </Screen>
  );
}
