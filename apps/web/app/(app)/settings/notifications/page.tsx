"use client";
import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ROLES, isInactive, type Role } from "@crewdesk/shared";
import { useAuth } from "@/lib/auth";
import { useAction, useApi } from "@/lib/hooks";
import { api } from "@/lib/api";
import { CompanyNotificationSettings, NotificationSettings, useRoleName } from "@/components/notification-settings";
import { ErrorBox, PageHead } from "@/components/ui";
import { OfficeNotices } from "@/components/office-notices";
import { SettingsTabs } from "@/components/settings-tabs";

/** Owners and admins pick whose notification settings to change: yours, any employee's, or a whole role's. */
function PersonPicker({ employeeId, role }: { employeeId?: string; role?: Role }) {
  const { me } = useAuth();
  const router = useRouter();
  const roleName = useRoleName();
  const staff = useApi<any[]>("/employees");
  const people = (staff.data ?? []).filter((e) => !isInactive(e.status) || e.id === employeeId)
    .sort((a, b) => `${a.firstName} ${a.lastName}`.localeCompare(`${b.firstName} ${b.lastName}`));
  const value = role ? `role:${role}` : employeeId ?? "";
  const go = (v: string) => router.push(
    v.startsWith("role:") ? `/settings/notifications?role=${v.slice(5)}`
      : v && v !== me?.user.id ? `/settings/notifications?employeeId=${v}` : "/settings/notifications",
  );
  return (
    <div className="card row" style={{ gap: 10, alignItems: "flex-end", flexWrap: "wrap" }}>
      <label style={{ width: 320, maxWidth: "100%" }}>Change notification settings for
        <select value={value} onChange={(e) => go(e.target.value)}>
          <option value="">Me ({me?.user.firstName} {me?.user.lastName})</option>
          <optgroup label="Everyone with a role">
            {[...ROLES].reverse().map((r) => <option key={r} value={`role:${r}`}>Every {roleName(r)}</option>)}
          </optgroup>
          <optgroup label="One person">
            {people.filter((e) => e.id !== me?.user.id).map((e) => <option key={e.id} value={e.id}>{e.firstName} {e.lastName}{e.title ? ` · ${e.title}` : ""}</option>)}
          </optgroup>
        </select>
      </label>
      <span className="muted" style={{ fontSize: 13, paddingBottom: 8, flex: "1 1 240px" }}>
        Choose a role to set what everyone in it gets, or a person to set theirs. A person&apos;s own settings come before their role&apos;s.
      </span>
    </div>
  );
}

type TestResult = { devices: number; results: { platform: string; lastSeenAt: string; ok: boolean; error: string | null }[] };

/** Sends a push to your own phones right now, to check notifications reach them. */
function TestPush() {
  const { busy, error, run } = useAction();
  const [result, setResult] = useState<TestResult | null>(null);
  const phone = (p: string) => (p === "ios" ? "iPhone" : p === "android" ? "Android phone" : p);
  return (
    <div className="card stack" id="test-push">
      <div className="row" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
        <div>
          <h2 style={{ margin: 0 }}>Test Push Notifications</h2>
          <p className="muted" style={{ margin: "4px 0 0", fontSize: 13 }}>
            Sends a notification to every phone where you&apos;re signed in to the app (installed from TestFlight, the App Store or
            Google Play; Expo Go can&apos;t receive them). It ignores your settings above.
          </p>
        </div>
        <button className="btn primary" disabled={busy} onClick={() => run(async () => setResult(await api<TestResult>("/notifications/test-push", { method: "POST" })))}>
          {busy ? "Sending…" : "Send a test notification to my phone"}
        </button>
      </div>
      <ErrorBox error={error} />
      {result && (result.devices === 0 ? (
        <p style={{ margin: 0 }}>⚠ No phone is registered for you yet. Install the app (TestFlight or a test build), sign in, and tap <strong>Allow</strong> when it asks about notifications. Then try again.</p>
      ) : (
        <ul style={{ margin: 0, paddingLeft: 18 }}>
          {result.results.map((x, i) => (
            <li key={i}>
              {x.ok ? "✅" : "❌"} {phone(x.platform)} (last signed in {new Date(x.lastSeenAt).toLocaleDateString()}):{" "}
              {x.ok ? "sent. It should pop up within a few seconds." : <>not delivered: <span className="muted">{x.error}</span></>}
            </li>
          ))}
        </ul>
      ))}
    </div>
  );
}

function Settings() {
  const { can } = useAuth();
  const params = useSearchParams();
  const employeeId = params.get("employeeId") ?? undefined;
  const admin = can("admin", "people");
  const asked = params.get("role");
  const role = admin && ROLES.includes(asked as Role) ? (asked as Role) : undefined;
  const roleName = useRoleName();
  const emp = useApi(employeeId && !role ? `/employees/${employeeId}` : null);
  const mine = !employeeId && !role;
  return (
    <>
      <PageHead
        title="Notification Settings"
        sub={role ? `For everyone who is a ${roleName(role)}` : employeeId ? `For ${emp.data ? `${emp.data.firstName} ${emp.data.lastName}` : "…"}` : "Choose what reaches you, and how"}
      />
      <SettingsTabs items={role ? [
        { label: "Role Settings", target: "role-settings" }, { label: "What They're Told", target: "what-told" },
      ] : [
        { label: mine ? "How You're Told" : "How They're Told", target: "how-told" }, { label: mine ? "What You're Told" : "What They're Told", target: "what-told" },
        ...(mine && can("admin", "customers") ? [{ label: "Office Notifications", target: "office-notices" }] : []),
        { label: "Test Push", target: "test-push" }, { label: "Company Settings", target: "company-notifications" },
      ]} />
      {admin && <PersonPicker employeeId={employeeId} role={role} />}
      <NotificationSettings key={role ? `role:${role}` : employeeId ?? "me"} employeeId={role ? undefined : employeeId} role={role} />
      {mine && <OfficeNotices />}
      {mine && <TestPush />}
      {mine && <CompanyNotificationSettings />}
    </>
  );
}

export default function Page() {
  return <Suspense><Settings /></Suspense>;
}
