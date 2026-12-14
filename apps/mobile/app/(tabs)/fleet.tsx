import { Link, router } from "expo-router";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { useAuth } from "@/lib/auth";
import { useApi } from "@/lib/hooks";
import { Badge, Button, Card, Panes, Row, Screen, Txt, useSplit, useTheme } from "@/components/ui";
import { AssetView } from "@/components/asset-view";
import { InspectionForm } from "@/components/inspection-form";

/**
 * Fleet: vehicles and equipment (the ones assigned to you first), and the QR scanner. On a phone each opens on its own
 * screen; on a tablet held sideways the list stays on the left and the vehicle, its inspection or fuel form open beside it.
 */
export default function Fleet() {
  const { me } = useAuth();
  const t = useTheme();
  const split = useSplit();
  const { data, loading, reload } = useApi<any[]>("/assets");
  const [onlyMine, setOnlyMine] = useState(true);
  const [openId, setOpenId] = useState<string | null>(null);
  const [inspecting, setInspecting] = useState(false);
  const opened = useApi(split && openId ? `/assets/${openId}` : null);
  const mine = data?.filter((a) => a.assignedEmployeeId === me?.user.id) ?? [];
  const list = onlyMine && mine.length ? mine : (data ?? []).filter((a) => a.status !== "retired");
  const pick = (id: string) => { setOpenId(id); setInspecting(false); };

  const card = (a: any) => (
    <Card>
      <Row>
        <View style={{ flex: 1 }}>
          <Txt style={{ fontWeight: "700", fontSize: 16 }}>{a.name}</Txt>
          <Txt muted>{[a.year, a.make, a.model].filter(Boolean).join(" ") || a.type.replace("_", " ")}</Txt>
        </View>
        <View style={{ alignItems: "flex-end", gap: 4 }}>
          <Badge value={a.status} menu="assetStatus" />
          {a.maintenanceStatus !== "ok" && <Badge value={a.maintenanceStatus} />}
        </View>
      </Row>
    </Card>
  );
  const listed = (
    <>
      <Button title="📷  Scan equipment QR" onPress={() => router.push("/scan")} />
      {mine.length > 0 && (
        <Row style={{ justifyContent: "flex-start" }}>
          {[["Assigned to me", true], ["All", false]].map(([label, v]) => (
            <Pressable key={String(v)} onPress={() => setOnlyMine(v as boolean)} accessibilityRole="tab" accessibilityState={{ selected: onlyMine === v }}
              style={{ paddingHorizontal: 12, paddingVertical: 6, borderRadius: 99, backgroundColor: onlyMine === v ? t.primary : t.surface, borderWidth: 1, borderColor: t.border }}>
              <Txt style={{ color: onlyMine === v ? "#fff" : t.text }}>{label as string}</Txt>
            </Pressable>
          ))}
        </Row>
      )}
      {list.map((a) => split ? (
        <Pressable key={a.id} onPress={() => pick(a.id)} accessibilityRole="button" accessibilityState={{ selected: openId === a.id }} accessibilityLabel={`Open ${a.name}`}
          style={{ borderRadius: 14, borderWidth: 2, borderColor: openId === a.id ? t.primary : "transparent" }}>
          {card(a)}
        </Pressable>
      ) : (
        <Link key={a.id} href={`/asset/${a.id}`} asChild>
          <Pressable>{card(a)}</Pressable>
        </Link>
      ))}
      {!list.length && !loading && <Txt muted>No assets yet.</Txt>}
    </>
  );

  if (split) {
    const a = opened.data;
    const right = !openId ? <Card><Txt muted>Pick a vehicle or piece of equipment on the left to open it here.</Txt></Card>
      : !a || a.id !== openId ? <Card><Txt muted>{opened.error ?? "Loading…"}</Txt></Card>
      : inspecting ? (
        <>
          <Txt style={{ fontSize: 20, fontWeight: "700" }}>Pre-trip inspection: {a.name}</Txt>
          <InspectionForm key={a.id} assetId={a.id} onDone={() => { setInspecting(false); void opened.reload(); void reload(); }} onCancel={() => setInspecting(false)} />
        </>
      ) : <AssetView key={a.id} a={a} reload={() => { void opened.reload(); void reload(); }} onInspect={() => setInspecting(true)} />;
    return <Panes refreshing={loading} onRefresh={reload} left={listed} right={right} />;
  }
  return <Screen refreshing={loading} onRefresh={reload}>{listed}</Screen>;
}
