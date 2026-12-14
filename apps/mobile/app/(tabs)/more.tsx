import { router } from "expo-router";
import { Alert, Linking, View } from "react-native";
import { WEB_URL, api, fmtDate } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useApi } from "@/lib/hooks";
import { useMenuLabel } from "@/lib/menus";
import { Badge, Button, Card, Divider, Row, Screen, Txt } from "@/components/ui";
import { MyPhoto } from "@/components/avatar";
import { MyDocuments } from "@/components/my-documents";
import { AppVersion } from "@/lib/updates";
import { useTaskCount } from "@/lib/task-count";
import { useTablet } from "@/lib/tablet";

/** More: your tasks, your time clock, then you: your info, attendance, reviews, documents, wiki, training and signing out. */
export default function More() {
  const { me, signOut, can } = useAuth();
  const tasks = useTaskCount();
  const tablet = useTablet();
  const label = useMenuLabel();
  const docs = useApi<any[]>("/documents?mine=true");
  const mine = useApi<any>(me ? `/employees/${me.user.id}` : null);
  return (
    <Screen refreshing={docs.loading} onRefresh={docs.reload}>
      <Card>
        <Row style={{ justifyContent: "flex-start", gap: 14 }}>
          {mine.data && <MyPhoto e={mine.data} onChange={mine.reload} />}
          <View style={{ flex: 1 }}>
            <Txt style={{ fontSize: 20, fontWeight: "700" }}>{me?.user.firstName} {me?.user.lastName}</Txt>
            <Txt muted>{label("role", me?.user.role).replace(/^./, (c: string) => c.toUpperCase())}</Txt>
          </View>
        </Row>
      </Card>
      <Button title={`✓  Tasks${tasks ? ` (${tasks})` : ""}`} onPress={() => router.push("/tasks" as never)} />
      <Button title="⏱  Time Clock" kind="secondary" onPress={() => router.push("/clock" as never)} />
      <Button title="My Info" kind="secondary" onPress={() => router.push("/my-info")} />
      <Button title="My Attendance" kind="secondary" onPress={() => router.push("/attendance")} />
      <Button title="My Reviews" kind="secondary" onPress={() => router.push("/reviews")} />
      <MyDocuments docs={docs.data} onChange={docs.reload} />
      <Button title="📖  Company Wiki" kind="secondary" onPress={() => router.push("/wiki")} />
      <Button title="🎓  Training" kind="secondary" onPress={() => router.push("/training")} />
      <Button title="🔢  Tablet PIN" kind="secondary" onPress={() => router.push("/pin" as never)} />
      {can("admin", "time") || tablet ? <Button title={tablet ? `🚚  Truck tablet: ${tablet.name}` : "🚚  Make this a truck tablet"} kind="secondary" onPress={() => router.push("/tablet-setup" as never)} /> : null}
      <Button title={tablet ? "Sign out of this tablet" : "Sign out"} kind="secondary" onPress={signOut} />
      <Button title="Sign out on all devices" kind="danger" onPress={() =>
        Alert.alert("Sign out everywhere?", "Ends your Crewdesk sessions on every phone and computer, including this one. Use this if a device was lost.", [
          { text: "Cancel", style: "cancel" },
          { text: "Sign out everywhere", style: "destructive", onPress: () => api("/auth/logout-all", { method: "POST" }).then(signOut, signOut) },
        ])} />
      <Txt muted style={{ fontSize: 12, textAlign: "center" }}>Password and two-factor settings are under Settings → Security on the website.</Txt>
      <Txt style={{ fontSize: 12, textAlign: "center", color: "#1f6feb" }} onPress={() => Linking.openURL(`${WEB_URL}/privacy`)}>Privacy Policy</Txt>
      <AppVersion />
    </Screen>
  );
}
