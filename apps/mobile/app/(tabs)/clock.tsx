import { useEffect, useState } from "react";
import { Alert, Platform, View } from "react-native";
import { entryHours, hoursLabel, needsLocation, summarizeHours, usesGeofence, type LocationPolicy } from "@crewdesk/shared";
import { ApiError, api, fmtDate, fmtTime } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useApi } from "@/lib/hooks";
import { clockWords, currentPosition, locationOffAlert, refreshClock, takeBreak, useClockStatus } from "@/lib/clock";
import { Button, Card, Divider, ErrorText, Row, Screen, Txt, useTheme } from "@/components/ui";
import { shiftDay, shiftTimes } from "@/lib/shifts";
import { lockStatusNow, refreshLockStatus, useTruckTablet } from "@/lib/app-lock";
import { router } from "expo-router";

function weekStartIso() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.toISOString();
}

/**
 * The Time Clock (its own tab, and the status at the top opens it; the app opens here when you're clocked out): clock in; Lunch, Break or Clock out; End break; Back from lunch or
 * Done for the day. Lunch is unpaid (it clocks you out, and back clocks you in); breaks are paid (you stay on the clock).
 * Then your hours this week and this pay period.
 */
export default function ClockScreen() {
  const { me, signOut } = useAuth();
  const t = useTheme();
  // On a truck tablet, clocking out (or ending the day from lunch) signs you out of it, so the next start is the usual
  // sign-in; clocking in without a PIN offers to set one (it's what opens the tablet again while you're on the clock).
  const tablet = useTruckTablet();
  const leaveTablet = () => { if (tablet) setTimeout(() => { signOut("Clocked out. Sign in to start your next day."); }, 1500); };
  const offerPin = async () => {
    if (!tablet) return;
    await refreshLockStatus();
    if (lockStatusNow()?.hasPin !== false) return;
    const go = () => router.push("/pin" as never);
    const words = "This tablet locks when it's left alone while you're on the clock. A 4 to 6 digit PIN opens it again quickly.";
    if (Platform.OS === "web") { if (globalThis.confirm?.(`Set a PIN?\n\n${words}`)) go(); return; }
    Alert.alert("Set a PIN?", words, [{ text: "Not now", style: "cancel" }, { text: "Set PIN", onPress: go }]);
  };
  const status = useClockStatus();
  const words = clockWords(status);
  const state = status?.state;
  // Your own punches (managers would otherwise get everyone's).
  const week = useApi<any[]>(me ? `/time/entries?employeeId=${me.user.id}&from=${encodeURIComponent(weekStartIso())}` : null);
  const shifts = useApi<{ mine: any[] }>("/shifts/mine");
  const next = shifts.data?.mine[0];
  const payPeriod = useApi<{ period: { start: string; end: string; payday: string; startsAt: string; endsAt: string } | null }>("/time/pay-period");
  const pp = payPeriod.data?.period;
  const periodEntries = useApi<any[]>(me && pp ? `/time/entries?employeeId=${me.user.id}&from=${encodeURIComponent(pp.startsAt)}&to=${encodeURIComponent(pp.endsAt)}` : null);
  const totals = summarizeHours(week.data ?? []);
  const periodTotals = summarizeHours(periodEntries.data ?? []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);
  useEffect(() => { refreshClock(); }, []);

  const on = !!state && state.kind !== "out" && state.kind !== "lunch";
  const rule: LocationPolicy = (on ? status?.locationPolicy?.clockOut : status?.locationPolicy?.clockIn) ?? "optional";

  const run = async (f: () => Promise<string | null>) => {
    setBusy(true); setError(null); setResult(null);
    try {
      const said = await f();
      if (said) setResult(said);
      await refreshClock();
      await Promise.all([week.reload(), periodEntries.reload()]);
    } catch (e) {
      if (e instanceof ApiError && e.code === "location_required") locationOffAlert(e.message);
      else setError((e as Error).message);
    } finally { setBusy(false); }
  };

  /** Clock in (or back from lunch), clock out, or out to lunch: each with a location fix when the company wants one. */
  const punch = (kind: "in" | "out" | "lunch") => run(async () => {
    const loc = await currentPosition(rule);
    if (needsLocation(rule) && loc.lat === undefined) {
      locationOffAlert(`Your company needs your location to clock ${kind === "in" ? "in" : "out"}. Allow location for Crewdesk in Settings, then try again.`);
      return null;
    }
    const back = state?.kind === "lunch";
    const row = await api(kind === "in" ? "/time/clock-in" : "/time/clock-out", { body: kind === "lunch" ? { ...loc, lunch: true } : loc });
    const said = kind === "lunch" ? "Out to lunch. Tap Back from lunch when you're back" : kind === "out" ? "Clocked out" : back ? "Back from lunch" : "Clocked in";
    if (kind === "out") leaveTablet();
    if (kind === "in" && !back) setTimeout(offerPin, 600);
    // On the clock: on to Today, where the day's stops are.
    if (kind === "in") setTimeout(() => router.navigate("/" as never), 900);
    return `${said}${row.siteName ? ` at ${row.siteName}` : ""}.` + (row.clockInFlag || row.clockOutFlag ? " You're away from a job site, so this punch is flagged for your manager." : "");
  });
  // Are you sure? (The browser preview has no alert buttons, so it asks the browser's way.)
  const confirm = (title: string, message: string, go: () => void) => {
    if (Platform.OS === "web") { if (globalThis.confirm?.(`${title}\n\n${message}`)) go(); return; }
    Alert.alert(title, message, [{ text: "Cancel", style: "cancel" }, { text: title, onPress: go }]);
  };

  const kind = state?.kind ?? "out";
  return (
    <Screen refreshing={week.loading} onRefresh={() => { refreshClock(); week.reload(); shifts.reload(); payPeriod.reload(); periodEntries.reload(); }}>
      <Card>
        <View style={{ alignItems: "center", gap: 6, paddingVertical: 8 }}>
          <Txt style={{ fontSize: 26, fontWeight: "800" }}>{words.label}</Txt>
          {kind === "lunch" || kind === "break" ? (
            <Txt style={{ fontSize: 34, fontWeight: "800", color: words.over ? t.bad : t.text }}>{words.time}</Txt>
          ) : null}
          {kind === "lunch" || kind === "break" ? (
            <Txt muted>{kind === "lunch" ? "Unpaid lunch" : "Paid break"}{words.usual ? ` · usually ${words.usual} min` : ""}{words.over ? " · past the usual length" : ""}</Txt>
          ) : null}
          {kind !== "out" ? <Txt muted>Today: {hoursLabel(words.hoursToday)} worked{state?.dayStart ? ` since ${fmtTime(state.dayStart)}` : ""}</Txt> : null}
          <Txt muted style={{ textAlign: "center" }}>
            {rule === "optional"
              ? "Your location is recorded when you clock in and out, and every few minutes while you're clocked in."
              : usesGeofence(rule)
                ? `📍 Clock ${on ? "out" : "in"} at a job site${rule === "geofence_flag" ? " (punches elsewhere are flagged)" : ""}. Your location is also recorded every few minutes while you're clocked in.`
                : `📍 Location is required to clock ${on ? "out" : "in"}. It's also recorded every few minutes while you're clocked in.`}
          </Txt>
        </View>
        {result && <Txt style={{ textAlign: "center" }}>{result}</Txt>}
        <ErrorText error={error} />
        {next && kind === "out" && (
          <Txt muted style={{ textAlign: "center" }}>
            Next shift: {shiftDay(next.shift.startsAt)}, {shiftTimes(next.shift)}{next.assetName ? ` · ${next.assetName}` : ""}
          </Txt>
        )}
        {kind === "out" && <Button title="Clock in" onPress={() => punch("in")} busy={busy} />}
        {kind === "in" && (
          <>
            <Row>
              <View style={{ flex: 1 }}><Button title="Lunch" kind="secondary" busy={busy} onPress={() => punch("lunch")} /></View>
              <View style={{ flex: 1 }}><Button title="Break" kind="secondary" busy={busy} onPress={() => run(async () => { await takeBreak("start"); return "On a paid break."; })} /></View>
            </Row>
            <Button title="Clock out" kind="danger" busy={busy} onPress={() => confirm("Clock out", "Clock out for the day?", () => punch("out"))} />
          </>
        )}
        {kind === "break" && (
          <>
            <Button title="End break" busy={busy} onPress={() => run(async () => { await takeBreak("end"); return "Break over. Back on the clock."; })} />
            <Button title="Clock out" kind="danger" busy={busy} onPress={() => confirm("Clock out", "Clock out for the day? Your break ends too.", () => punch("out"))} />
          </>
        )}
        {kind === "lunch" && (
          <>
            <Button title="Back from lunch" busy={busy} onPress={() => punch("in")} />
            <Button title="Done for the day" kind="secondary" busy={busy} onPress={() => confirm("Done for the day", "End your day? You'll be clocked out from when you went to lunch.", () => run(async () => { await api("/time/clock-out", { body: {} }); leaveTablet(); return "Clocked out. Your day ended when you went to lunch."; }))} />
          </>
        )}
      </Card>
      <Card title="This Week">
        <Row>
          <View><Txt muted>Regular</Txt><Txt style={{ fontSize: 20, fontWeight: "700" }}>{totals.regularHours.toFixed(2)}</Txt></View>
          <View><Txt muted>Overtime</Txt><Txt style={{ fontSize: 20, fontWeight: "700" }}>{totals.overtimeHours.toFixed(2)}</Txt></View>
          <View><Txt muted>Total</Txt><Txt style={{ fontSize: 20, fontWeight: "700" }}>{totals.totalHours.toFixed(2)}</Txt></View>
        </Row>
        {week.data?.map((e) => (
          <View key={e.id}>
            <Divider />
            <Row>
              <Txt>{fmtDate(e.clockIn)}</Txt>
              <Txt muted>{fmtTime(e.clockIn)} – {e.clockOut ? fmtTime(e.clockOut) : "now"}{e.clockOutReason === "lunch" ? " · lunch" : ""}</Txt>
              <Txt>{entryHours(e).toFixed(2)}h</Txt>
            </Row>
            {e.breaks?.length ? <Txt muted style={{ fontSize: 12 }}>Paid break{e.breaks.length === 1 ? "" : "s"}: {e.breaks.length} · {e.breakMinutes} min</Txt> : null}
          </View>
        ))}
      </Card>
      {pp && (
        <Card title="This Pay Period">
          <Txt muted>{fmtDate(pp.start)} – {fmtDate(pp.end)} · Payday {fmtDate(pp.payday)}</Txt>
          <Row>
            <View><Txt muted>Regular</Txt><Txt style={{ fontSize: 20, fontWeight: "700" }}>{periodTotals.regularHours.toFixed(2)}</Txt></View>
            <View><Txt muted>Overtime</Txt><Txt style={{ fontSize: 20, fontWeight: "700" }}>{periodTotals.overtimeHours.toFixed(2)}</Txt></View>
            <View><Txt muted>Total</Txt><Txt style={{ fontSize: 20, fontWeight: "700" }}>{periodTotals.totalHours.toFixed(2)}</Txt></View>
          </Row>
          {!!periodEntries.data?.length && <Txt muted style={{ fontSize: 12 }}>{new Set(periodEntries.data.map((e) => fmtDate(e.clockIn))).size} day{new Set(periodEntries.data.map((e) => fmtDate(e.clockIn))).size === 1 ? "" : "s"} worked so far</Txt>}
        </Card>
      )}
    </Screen>
  );
}
