import { router } from "expo-router";
import { Alert, Linking, View, useWindowDimensions } from "react-native";
import { WEB_URL, api, fmtDate } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useApi } from "@/lib/hooks";
import { useMenuLabel } from "@/lib/menus";
import { Badge, Button, Card, Divider, Row, Screen, Txt } from "@/components/ui";
import { MyPhoto } from "@/components/avatar";
import { MyDocuments } from "@/components/my-documents";
import { AppVersion } from "@/lib/updates";
import { useTaskCount } from "@/lib/task-count";
import { TestCompanyCard } from "@/components/test-company";

/** More: your tasks, your time clock, then you: your info, attendance, reviews, documents, wiki, training and signing out. */
export default function More() {
  const { me, signOut, can } = useAuth();
  const tasks = useTaskCount();
  // A tablet has Measure and Office in its side rail, so More doesn't repeat them; a phone's bottom bar has no room for them.
  const rail = useWindowDimensions().width >= 768;
  const label = useMenuLabel();
  const docs = useApi<any[]>("/documents?mine=true");
  // Your photo: shown in passing, so on a truck tablet reopened with a PIN it just stays hidden rather than asking.
  const mine = useApi<any>(me ? `/employees/${me.user.id}` : null, { quiet: true });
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
      {/* In the test company it comes first (what it is, today's sample route, the way back); elsewhere it's a button near the end. */}
      {me?.company.isTest ? <TestCompanyCard /> : null}
      <Button title={`✓  Tasks${tasks ? ` (${tasks})` : ""}`} onPress={() => router.push("/tasks" as never)} />
      {/* Office managers on a phone: Crewdesk's website (the tablet has it as the Office tab). */}
      {/* Phones only: a tablet's side menu already has Measure and Office. */}
      {!rail && can("manager", "customers") ? <Button title="📐  Measure a lawn" kind="secondary" onPress={() => router.push("/measure/here" as never)} /> : null}
      {!rail && can("manager", "customers") ? <Button title="🖥️  Open Crewdesk in the browser" kind="secondary" onPress={() => Linking.openURL(WEB_URL).catch(() => {})} /> : null}
      <Button title="My Info" kind="secondary" onPress={() => router.push("/my-info")} />
      <Button title="My Attendance" kind="secondary" onPress={() => router.push("/attendance")} />
      <Button title="My Reviews" kind="secondary" onPress={() => router.push("/reviews")} />
      <MyDocuments docs={docs.data} onChange={docs.reload} />
      <Button title="📖  Company Wiki" kind="secondary" onPress={() => router.push("/wiki")} />
      <Button title="🎓  Training" kind="secondary" onPress={() => router.push("/training")} />
      {me?.company.isTest ? null : <TestCompanyCard />}
      <Button title="Sign out" kind="secondary" onPress={() => signOut()} />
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
