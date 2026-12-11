"use client";
import { Fragment, useState } from "react";
import Link from "next/link";
import {
  DELIVERY_MODES,
  NOTIFICATION_CATEGORY_INFO,
  NOTIFICATION_KINDS,
  type DeliveryMode,
  type NotificationCategory,
  type NotificationKindPreference,
  type NotificationPreference,
  type Role,
  formatPhone,
  formatPhoneTyping,
} from "@crewdesk/shared";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useAction, useApi } from "@/lib/hooks";
import { useMenuData } from "@/lib/menus";
import { ErrorBox } from "./ui";

const MODE_LABELS: Record<DeliveryMode, string> = { never: "Off", no_app: "Only if no app", always: "Always" };
type Setting = { app: boolean; email: DeliveryMode; sms: DeliveryMode };

/** A role's name as the company calls it ("Manager", "Technician"…), capitalised. */
export function useRoleName() {
  const { label } = useMenuData();
  return (r: string) => { const l = label("role", r) || r; return l[0].toUpperCase() + l.slice(1); };
}

/**
 * The notifications matrix: one row per category, each opening to its notifications so any of them can be set on
 * its own. For one person (`employeeId`, or yourself), or for everyone with a role (`role`).
 */
export function NotificationSettings({ employeeId, role }: { employeeId?: string; role?: Role }) {
  const { me } = useAuth();
  const roleName = useRoleName();
  const self = !role && (!employeeId || employeeId === me?.user.id);
  const url = role ? `/notifications/role-preferences?role=${role}` : `/notifications/preferences${employeeId ? `?employeeId=${employeeId}` : ""}`;
  const { data, setData, error } = useApi(url);
  const [phone, setPhone] = useState<string | null>(null);
  const [open, setOpen] = useState<Set<NotificationCategory>>(new Set());
  const { busy, error: saveError, run } = useAction();

  if (!data) return <ErrorBox error={error} />;
  const employee = data.employee;
  const prefs: NotificationPreference[] = data.preferences;
  const kinds: NotificationKindPreference[] = data.kinds;
  const theirRole = role ? null : roleName(employee.role);

  const save = (body: object) => run(async () => setData(await api(url, { method: "PUT", body })));
  const setCategory = (p: NotificationPreference, patch: Partial<Setting>) => {
    const { category, app, email, sms } = { ...p, ...patch };
    save({ preferences: [{ category, app, email, sms }] });
  };
  const setKind = (k: NotificationKindPreference, patch: Partial<Setting>) => {
    const { kind, app, email, sms } = { ...k, ...patch };
    save({ kinds: [{ kind, app, email, sms }] });
  };
  // Everything in the category to its row: the row's values are kept as set here, and the ones set apart follow it.
  const matchAll = (p: NotificationPreference) =>
    save({ preferences: [{ category: p.category, app: p.app, email: p.email, sms: p.sms }], resetCategories: [p.category] });
  const toggle = (c: NotificationCategory) => setOpen((s) => { const n = new Set(s); if (n.has(c)) n.delete(c); else n.add(c); return n; });
  const allOpen = open.size === prefs.length;
  const smsOff = !role && !employee.smsOptIn;

  const controls = (value: Setting, onChange: (patch: Partial<Setting>) => void, label: string) => (
    <>
      <td data-label="App & inbox">
        <label className="check"><input type="checkbox" aria-label={`${label}: app and inbox`} checked={value.app} disabled={busy} onChange={(e) => onChange({ app: e.target.checked })} /> {value.app ? "On" : "Muted"}</label>
      </td>
      <td data-label="Email">
        <select aria-label={`${label}: email`} value={value.email} disabled={busy} onChange={(e) => onChange({ email: e.target.value as DeliveryMode })} style={{ width: 150 }}>
          {DELIVERY_MODES.map((m) => <option key={m} value={m}>{MODE_LABELS[m]}</option>)}
        </select>
      </td>
      <td data-label="Text">
        <select aria-label={`${label}: text`} value={value.sms} disabled={busy || smsOff} onChange={(e) => onChange({ sms: e.target.value as DeliveryMode })} style={{ width: 150 }}
          title={smsOff ? "Turn on texts above first" : ""}>
          {DELIVERY_MODES.map((m) => <option key={m} value={m}>{MODE_LABELS[m]}</option>)}
        </select>
      </td>
    </>
  );

  return (
    <>
      {role ? (
        <RoleCard role={role} data={data} busy={busy} onApply={() => {
          if (!window.confirm(`Put all ${data.people} ${roleName(role)} people on these settings? Any notification settings they changed themselves are cleared.`)) return;
          run(async () => setData(await api(`/notifications/role-preferences/apply?role=${role}`, { method: "POST" })));
        }} />
      ) : (
        <div className="card" id="how-told">
          <h2>How {self ? "You" : `${employee.firstName}`} Get{self ? "" : "s"} Notified</h2>
          <div className="formgrid">
            <div>
              <div className="muted">Phone app</div>
              {data.hasApp ? "Signed in on a phone" : <span>Not installed{self ? ": install the Crewdesk app to get push alerts" : ""}</span>}
            </div>
            <div>
              <div className="muted">Email</div>
              {employee.email}
              {!data.channels.email && <div className="muted">Email isn&apos;t set up on this server yet.</div>}
            </div>
            <div>
              <div className="muted">Mobile number for texts</div>
              {self ? (
                <form className="row" onSubmit={(e) => {
                  e.preventDefault();
                  run(async () => {
                    await api("/employees/me/profile", { method: "PATCH", body: { phone: phone ?? employee.phone ?? "" } });
                    setData(await api(url));
                    setPhone(null);
                  });
                }}>
                  <input type="tel" inputMode="tel" value={phone ?? formatPhone(employee.phone)} onChange={(e) => setPhone(formatPhoneTyping(e.target.value))} placeholder="(555) 555-5555" style={{ width: 170 }} />
                  {phone !== null && <button className="btn sm">Save</button>}
                </form>
              ) : (formatPhone(employee.phone) || "—")}
              {employee.phone && !employee.phoneTextable && <div className="muted">This doesn&apos;t look like a mobile number we can text.</div>}
            </div>
          </div>
          <div style={{ marginTop: 14 }}>
            <label className="check">
              <input
                type="checkbox"
                checked={employee.smsOptIn}
                disabled={busy || !employee.phoneTextable}
                onChange={(e) => save({ smsOptIn: e.target.checked })}
              />
              {self
                ? "Yes, text me Crewdesk notifications. Message & data rates may apply; reply STOP to opt out."
                : `${employee.firstName} agreed to receive texts (only check this if they told you so)`}
            </label>
            {employee.smsOptIn && employee.smsOptInAt && <div className="muted" style={{ marginLeft: 22 }}>Opted in {new Date(employee.smsOptInAt).toLocaleDateString()}</div>}
            {!data.channels.sms && <div className="muted" style={{ marginLeft: 22 }}>Texts are turned off for your company, so none will be sent.</div>}
          </div>
        </div>
      )}

      <div className="card" id="what-told">
        <div className="row" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
          <div>
            <h2 style={{ margin: 0 }}>{role ? `What ${roleName(role)} People Are Told` : self ? "What You're Told" : `What ${employee.firstName} Is Told`}</h2>
            <p className="muted" style={{ margin: "4px 0 0", fontSize: 13 }}>
              Open a group to set each notification in it on its own. A notification follows its group until it&apos;s set apart.
            </p>
          </div>
          <button className="btn sm" type="button" onClick={() => setOpen(allOpen ? new Set() : new Set(prefs.map((p) => p.category)))}>
            {allOpen ? "Close all" : "Open all"}
          </button>
        </div>
        <div className="tablewrap notif-matrix">
          <table>
            <thead>
              <tr>
                <th>Notification</th>
                <th>App &amp; inbox</th>
                <th>Email</th>
                <th>Text</th>
              </tr>
            </thead>
            <tbody>
              {prefs.map((p) => {
                const info = NOTIFICATION_CATEGORY_INFO[p.category];
                const inside = kinds.filter((k) => NOTIFICATION_KINDS[k.kind].category === p.category);
                const apart = inside.filter((k) => k.source !== "category").length;
                const isOpen = open.has(p.category);
                return (
                  <Fragment key={p.category}>
                    <tr className={`notif-cat${isOpen ? " open" : ""}`}>
                      <td>
                        <button type="button" className="notif-toggle" aria-expanded={isOpen} onClick={() => toggle(p.category)}>
                          <span className="notif-chev" aria-hidden>{isOpen ? "▾" : "▸"}</span>
                          <strong>{info.label}</strong>
                          <span className="muted notif-count">{inside.length} notification{inside.length === 1 ? "" : "s"}</span>
                        </button>
                        <div className="muted">{info.description}</div>
                        <div className="notif-src">
                          {p.source === "role" && <span className="badge">{theirRole} setting</span>}
                          {p.source === "here" && (
                            <button type="button" className="linkbtn" disabled={busy} onClick={() => save({ clearCategories: [p.category] })}>
                              {role ? "Put back to Crewdesk's standard" : `Use the ${theirRole} setting`}
                            </button>
                          )}
                          {apart > 0 && (
                            <span>
                              {" "}<span className="badge">{apart} set apart</span>{" "}
                              <button type="button" className="linkbtn" disabled={busy} onClick={() => matchAll(p)}>Make all match</button>
                            </span>
                          )}
                        </div>
                      </td>
                      {controls(p, (patch) => setCategory(p, patch), info.label)}
                    </tr>
                    {isOpen && inside.map((k) => {
                      const kind = NOTIFICATION_KINDS[k.kind];
                      return (
                        <tr key={k.kind} className={`notif-kind${k.source !== "category" ? " apart" : ""}`}>
                          <td>
                            <div>{kind.label}</div>
                            <div className="muted">{kind.description}</div>
                            <div className="notif-src">
                              {k.source === "category" && <span className="muted">Follows the group</span>}
                              {k.source === "role" && <span className="badge">Set for {theirRole} people</span>}
                              {k.source === "here" && (
                                <>
                                  <span className="badge">Set apart</span>{" "}
                                  <button type="button" className="linkbtn" disabled={busy} onClick={() => save({ clearKinds: [k.kind] })}>Follow the group</button>
                                </>
                              )}
                            </div>
                          </td>
                          {controls(k, (patch) => setKind(k, patch), kind.label)}
                        </tr>
                      );
                    })}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
        <ErrorBox error={saveError} />
        <p className="muted">
          &ldquo;Only if no app&rdquo; sends email or text when {role ? "they aren't" : self ? "you aren't" : "they aren't"} signed in to the Crewdesk app on any phone. Changes save automatically.
          {role
            ? ` Texts only reach people who agreed to receive them. Anyone who changes their own settings keeps them; a person's own choice comes first.`
            : ` Anything not changed here follows the ${theirRole} settings an admin chose, or Crewdesk's standard.`}
        </p>
      </div>
    </>
  );
}

/** On a role's page: who it reaches, and the button that puts everyone with the role back on its settings. */
function RoleCard({ role, data, busy, onApply }: { role: Role; data: { people: number; ownSettings: number }; busy: boolean; onApply: () => void }) {
  const roleName = useRoleName();
  return (
    <div className="card stack" id="role-settings">
      <div>
        <h2 style={{ margin: 0 }}>Settings for {roleName(role)} People</h2>
        <p className="muted" style={{ margin: "4px 0 0" }}>
          Everyone who is a {roleName(role)} gets these unless they change their own. Changes here reach them right away.
        </p>
      </div>
      <div className="row" style={{ gap: 12, flexWrap: "wrap", alignItems: "center" }}>
        <span>
          {data.people} {data.people === 1 ? "person has" : "people have"} this role
          {data.ownSettings > 0 && <> · <strong>{data.ownSettings}</strong> changed their own settings, which come first</>}
        </span>
        {data.ownSettings > 0 && (
          <button type="button" className="btn sm" disabled={busy} onClick={onApply}>Put everyone on these settings</button>
        )}
      </div>
      <p className="muted" style={{ margin: 0, fontSize: 13 }}>
        What each role can <em>do</em> is set in <Link href="/settings/permissions">Permissions → Role Access</Link>.
      </p>
    </div>
  );
}

/** Owner switch for company-wide texting, plus which providers the server has configured. */
export function CompanyNotificationSettings() {
  const { can } = useAuth();
  const { data, setData } = useApi(can("admin", "people") ? "/notifications/company-settings" : null);
  const { busy, error, run } = useAction();
  if (!data) return null;
  return (
    <div className="card" id="company-notifications">
      <h2>Company Settings</h2>
      <label className="check">
        <input type="checkbox" checked={data.smsEnabled} disabled={!can("owner", "company") || busy}
          onChange={(e) => run(async () => setData(await api("/notifications/company-settings", { method: "PUT", body: { smsEnabled: e.target.checked } })))} />
        Allow text messages (each text costs a few cents through your SMS provider)
      </label>
      <ErrorBox error={error} />
      <p className="muted">
        Email provider: {data.emailConfigured ? "connected" : "not configured (set SMTP_URL on the server)"} ·
        SMS provider: {data.smsConfigured ? "connected" : "not configured (set the TWILIO_* variables on the server)"}
        {!can("owner", "company") && " · Only the owner can change these."}
      </p>
    </div>
  );
}
