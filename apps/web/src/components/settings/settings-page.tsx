"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { websiteRequest } from "@/lib/websites.client";

type Theme = "LIGHT" | "DARK" | "SYSTEM";
type EventType = "WEBSITE_OFFLINE" | "WEBSITE_RECOVERED" | "VISUAL_CHANGE" | "KEYWORD_MISSING" | "DOMAIN_EXPIRING" | "DOMAIN_EXPIRED" | "SSL_EXPIRING" | "SSL_EXPIRED" | "SSL_INVALID" | "INCIDENT_RECOVERED";
type Preferences = {
  visualIntervalMinutes: number; uptimeIntervalMinutes: number; defaultViewportKeys: string[]; visualAlertPercent: number; monitoringTimezone: string;
  screenshotFullPage: boolean; screenshotWaitUntil: string; screenshotTimeoutMs: number; defaultNotificationChannelIds: string[];
  notificationEventPreferences: EventType[]; notificationCooldownSeconds: number; notifyRecovery: boolean; domainExpiryReminderDays: number[];
  certificateExpiryReminderDays: number[]; theme: Theme; sidebarCollapsed: boolean;
};
type SettingsData = {
  profile: { id: string; displayName: string; email: string; pendingEmail: string | null; emailVerifiedAt: string | null; createdAt: string; role: string };
  preferences: Preferences;
  sessions: Session[];
  notificationChannels: Array<{ id: string; name: string; provider: string; enabled: boolean; workspace: { id: string; name: string } }>;
  account: { websiteCount: number; limits: { maxWebsites: number; maxPagesPerWebsite: number; maxActiveSchedules: number }; storageUsedBytes: string; storageQuotaBytes: string; screenshotCount: number };
};
type Session = { id: string; createdAt: string; lastActivityAt: string | null; expiresAt: string; ipAddress: string | null; userAgent: string | null; current: boolean };
type Viewport = { id: string; key: string; name: string; width: number; height: number; deviceScaleFactor: number };

const events: Array<[EventType, string]> = [
  ["WEBSITE_OFFLINE", "Website offline"], ["WEBSITE_RECOVERED", "Website recovered"], ["VISUAL_CHANGE", "Visual change"],
  ["KEYWORD_MISSING", "Expected keyword missing"], ["DOMAIN_EXPIRING", "Domain expiry reminder"], ["DOMAIN_EXPIRED", "Domain expired"],
  ["SSL_EXPIRING", "Certificate expiry reminder"], ["SSL_EXPIRED", "Certificate expired"], ["SSL_INVALID", "Invalid certificate"], ["INCIDENT_RECOVERED", "Incident resolved"],
];

const inputClass = "mt-1 h-9 w-full rounded-lg border border-line bg-white px-3 text-xs text-ink outline-none focus:border-teal";
const labelClass = "block text-[11px] font-medium text-ink";
const cardClass = "rounded-xl border border-line bg-white p-4 shadow-soft sm:p-5";

export function SettingsPage() {
  const router = useRouter();
  const [data, setData] = useState<SettingsData | null>(null);
  const [viewports, setViewports] = useState<Viewport[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [emailPassword, setEmailPassword] = useState("");
  const [passwordForm, setPasswordForm] = useState({ currentPassword: "", newPassword: "", confirmNewPassword: "" });
  const [preferences, setPreferences] = useState<Preferences | null>(null);
  const [deleteForm, setDeleteForm] = useState({ currentPassword: "", confirmation: "" });

  async function load() {
    setLoading(true);
    setLoadError("");
    try {
      const [settings, viewportResult] = await Promise.all([
        websiteRequest<SettingsData>("/settings"),
        websiteRequest<{ viewports: Viewport[] }>("/viewports"),
      ]);
      setData(settings);
      setDisplayName(settings.profile.displayName);
      setEmail(settings.profile.email);
      setPreferences(settings.preferences);
      setViewports(viewportResult.viewports);
    } catch (requestError) {
      setLoadError(requestError instanceof Error ? requestError.message : "Settings could not be loaded.");
    } finally { setLoading(false); }
  }

  useEffect(() => {
    let mounted = true;
    void Promise.all([
      websiteRequest<SettingsData>("/settings"),
      websiteRequest<{ viewports: Viewport[] }>("/viewports"),
    ]).then(([settings, viewportResult]) => {
      if (!mounted) return;
      setData(settings);
      setDisplayName(settings.profile.displayName);
      setEmail(settings.profile.email);
      setPreferences(settings.preferences);
      setViewports(viewportResult.viewports);
    }).catch((requestError: unknown) => {
      if (mounted) setLoadError(requestError instanceof Error ? requestError.message : "Settings could not be loaded.");
    }).finally(() => { if (mounted) setLoading(false); });
    return () => { mounted = false; };
  }, []);

  async function action<T>(key: string, callback: () => Promise<T>, success?: (result: T) => void) {
    setBusy(key); setMessage(""); setError("");
    try { const result = await callback(); success?.(result); }
    catch (requestError) { setError(requestError instanceof Error ? requestError.message : "The settings request failed."); }
    finally { setBusy(""); }
  }

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!data) return;
    const body: Record<string, string> = {};
    if (displayName.trim() !== data.profile.displayName) body.displayName = displayName.trim();
    if (email.trim().toLowerCase() !== data.profile.email) {
      body.email = email.trim().toLowerCase();
      body.currentPassword = emailPassword;
    }
    if (!Object.keys(body).length) { setMessage("Profile details are already up to date."); return; }
    await action("profile", () => websiteRequest<{ profile: { displayName: string; email: string; pendingEmail: string | null }; message?: string }>("/settings/profile", "PATCH", body), (result) => {
      setMessage(result.message ?? "Profile updated.");
      if (data) setData({ ...data, profile: { ...data.profile, displayName: result.profile.displayName, email: result.profile.email, pendingEmail: result.profile.pendingEmail } });
      setEmailPassword("");
      router.refresh();
    });
  }

  async function savePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await action("password", () => websiteRequest("/settings/password", "PATCH", passwordForm), () => {
      setPasswordForm({ currentPassword: "", newPassword: "", confirmNewPassword: "" });
      setMessage("Password changed. Other active sessions were signed out.");
      void load();
    });
  }

  async function savePreferences(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!preferences) return;
    await action("preferences", () => websiteRequest<{ preferences: Preferences }>("/settings/preferences", "PATCH", preferences), (result) => {
      setPreferences(result.preferences);
      setMessage("Preferences saved. Monitoring defaults apply to websites created from now on.");
      window.dispatchEvent(new CustomEvent("sitesentinel:settings-updated", { detail: { theme: result.preferences.theme, sidebarCollapsed: result.preferences.sidebarCollapsed } }));
    });
  }

  async function revokeSession(session: Session) {
    await action(`session:${session.id}`, () => websiteRequest<{ currentSession: boolean }>(`/settings/sessions/${session.id}`, "DELETE"), (result) => {
      if (result.currentSession) { router.replace("/login"); router.refresh(); return; }
      setMessage("Session revoked.");
      if (data) setData({ ...data, sessions: data.sessions.filter((row) => row.id !== session.id) });
    });
  }

  async function logoutAll() {
    await action("logout-all", () => websiteRequest("/auth/logout-all", "POST"), () => { router.replace("/login"); router.refresh(); });
  }

  async function deleteAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await action("delete-account", () => websiteRequest("/settings/account", "DELETE", deleteForm), () => { router.replace("/login?account=deleted"); router.refresh(); });
  }

  function updatePreference<K extends keyof Preferences>(key: K, value: Preferences[K]) {
    setPreferences((current) => current ? { ...current, [key]: value } : current);
  }

  if (loading) return <div role="status" aria-label="Loading settings" className="space-y-4"><div className="h-7 w-48 animate-pulse rounded bg-slate-200" /><div className="h-44 animate-pulse rounded-xl bg-slate-200" /><div className="h-60 animate-pulse rounded-xl bg-slate-200" /></div>;
  if (loadError || !data || !preferences) return <section className={cardClass}><h1 className="text-lg font-semibold text-ink">Settings</h1><p role="alert" className="mt-2 text-xs text-red-700">{loadError || "Settings are unavailable."}</p><button type="button" onClick={() => void load()} className="mt-4 rounded-lg border border-line px-3 py-2 text-xs font-medium text-ink">Retry</button></section>;

  const selectedViewports = new Set(preferences.defaultViewportKeys);
  const selectedChannels = new Set(preferences.defaultNotificationChannelIds);
  const selectedEvents = new Set(preferences.notificationEventPreferences);
  const formatBytes = (raw: string) => { const value = Number(raw); if (!value) return "0 B"; const units = ["B", "KB", "MB", "GB", "TB"]; const power = Math.min(units.length - 1, Math.floor(Math.log(value) / Math.log(1024))); return `${(value / 1024 ** power).toFixed(power ? 1 : 0)} ${units[power]}`; };
  const formatDate = (value: string | null) => value ? new Date(value).toLocaleString() : "Not available";

  return <div className="space-y-5">
    <header><p className="text-[10px] font-semibold uppercase tracking-[.16em] text-teal">Preferences</p><h1 className="mt-1 text-xl font-semibold tracking-tight text-ink">User settings</h1><p className="mt-1 text-xs text-muted">Manage your profile, account security, monitoring defaults, and appearance.</p></header>
    {(message || error) && <div role={error ? "alert" : "status"} className={`rounded-lg border px-3 py-2 text-xs ${error ? "border-red-200 bg-red-50 text-red-800" : "border-emerald-200 bg-emerald-50 text-emerald-800"}`}>{error || message}</div>}

    <section className={cardClass} aria-labelledby="profile-heading"><div className="mb-4"><h2 id="profile-heading" className="text-sm font-semibold text-ink">Profile</h2><p className="mt-1 text-[11px] text-muted">Account created {formatDate(data.profile.createdAt)} · {data.profile.role}</p></div>
      <form onSubmit={(event) => void saveProfile(event)} className="grid gap-3 sm:grid-cols-2">
        <label className={labelClass}>Full name<input aria-label="Full name" value={displayName} onChange={(event) => setDisplayName(event.target.value)} className={inputClass} maxLength={160} /></label>
        <label className={labelClass}>Email address<input aria-label="Email address" type="email" value={email} onChange={(event) => setEmail(event.target.value)} className={inputClass} maxLength={320} /><span className="mt-1 block text-[10px] font-normal text-muted">{data.profile.emailVerifiedAt ? `Verified ${formatDate(data.profile.emailVerifiedAt)}` : "Email verification status not recorded"}</span></label>
        {email.trim().toLowerCase() !== data.profile.email && <label className={`${labelClass} sm:col-span-2`}>Current password to request email change<input aria-label="Current password for email change" type="password" autoComplete="current-password" value={emailPassword} onChange={(event) => setEmailPassword(event.target.value)} className={inputClass} required /></label>}
        {data.profile.pendingEmail && <p className="sm:col-span-2 text-[11px] text-amber-700">Verification is pending for {data.profile.pendingEmail}. The current address remains active until confirmed.</p>}
        <div className="sm:col-span-2"><button disabled={busy === "profile"} className="rounded-lg bg-blue-600 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60">{busy === "profile" ? "Saving…" : "Save profile"}</button></div>
      </form>
    </section>

    <section className={cardClass} aria-labelledby="security-heading"><div className="mb-4 flex flex-wrap items-center justify-between gap-2"><div><h2 id="security-heading" className="text-sm font-semibold text-ink">Security</h2><p className="mt-1 text-[11px] text-muted">Password changes require your current password and sign out other sessions.</p></div><button type="button" disabled={busy === "logout-all"} onClick={() => { if (window.confirm("Sign out all active devices? This device will also be signed out.")) void logoutAll(); }} className="rounded-lg border border-line px-3 py-2 text-[11px] font-medium text-ink disabled:opacity-60">Sign out all devices</button></div>
      <form onSubmit={(event) => void savePassword(event)} className="grid gap-3 sm:grid-cols-3">
        <label className={labelClass}>Current password<input aria-label="Current password" autoComplete="current-password" type="password" value={passwordForm.currentPassword} onChange={(event) => setPasswordForm({ ...passwordForm, currentPassword: event.target.value })} className={inputClass} required /></label>
        <label className={labelClass}>New password<input aria-label="New password" autoComplete="new-password" type="password" value={passwordForm.newPassword} onChange={(event) => setPasswordForm({ ...passwordForm, newPassword: event.target.value })} className={inputClass} minLength={12} required /></label>
        <label className={labelClass}>Confirm new password<input aria-label="Confirm new password" autoComplete="new-password" type="password" value={passwordForm.confirmNewPassword} onChange={(event) => setPasswordForm({ ...passwordForm, confirmNewPassword: event.target.value })} className={inputClass} required /></label>
        <div className="sm:col-span-3"><button disabled={busy === "password"} className="rounded-lg border border-line px-3 py-2 text-xs font-medium text-ink disabled:opacity-60">{busy === "password" ? "Changing…" : "Change password"}</button></div>
      </form>
      <div className="mt-5 border-t border-line pt-4"><h3 className="text-xs font-semibold text-ink">Active sessions</h3>{!data.sessions.length ? <p className="mt-2 text-xs text-muted">No active sessions.</p> : <ul className="mt-2 divide-y divide-line">{data.sessions.map((session) => <li key={session.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between"><div className="min-w-0"><p className="text-[11px] font-medium text-ink">{session.current ? "This device" : session.userAgent || "Unknown device"}</p><p className="mt-0.5 text-[10px] text-muted">Created {formatDate(session.createdAt)} · Last activity {formatDate(session.lastActivityAt)}{session.ipAddress ? ` · ${session.ipAddress}` : ""}</p></div><button type="button" disabled={busy === `session:${session.id}`} onClick={() => { if (window.confirm(`Revoke ${session.current ? "this session" : "this device session"}?`)) void revokeSession(session); }} className="self-start rounded border border-line px-2.5 py-1.5 text-[10px] text-ink disabled:opacity-60">{busy === `session:${session.id}` ? "Revoking…" : "Revoke session"}</button></li>)}</ul>}</div>
    </section>

    <form onSubmit={(event) => void savePreferences(event)} className="space-y-5">
      <section className={cardClass} aria-labelledby="monitoring-defaults-heading"><div className="mb-4"><h2 id="monitoring-defaults-heading" className="text-sm font-semibold text-ink">Monitoring defaults for new websites</h2><p className="mt-1 text-[11px] text-muted">These values are copied only when you create a website. Saving them does not change existing websites.</p></div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <label className={labelClass}>Visual interval<select aria-label="Default visual interval" value={preferences.visualIntervalMinutes} onChange={(event) => updatePreference("visualIntervalMinutes", Number(event.target.value))} className={inputClass}>{[15, 30, 60, 180, 360, 720, 1440].map((value) => <option key={value} value={value}>{value < 60 ? `${value} minutes` : `${value / 60} hour${value === 60 ? "" : "s"}`}</option>)}</select></label>
          <label className={labelClass}>Uptime interval<select aria-label="Default uptime interval" value={preferences.uptimeIntervalMinutes} onChange={(event) => updatePreference("uptimeIntervalMinutes", Number(event.target.value))} className={inputClass}>{[1, 5, 10, 15, 30, 60].map((value) => <option key={value} value={value}>{value} minutes</option>)}</select></label>
          <label className={labelClass}>Visual alert threshold (%)<input aria-label="Default visual threshold" type="number" min={0} max={100} step={0.1} value={preferences.visualAlertPercent} onChange={(event) => updatePreference("visualAlertPercent", Number(event.target.value))} className={inputClass} /></label>
          <label className={labelClass}>Timezone<input aria-label="Default timezone" value={preferences.monitoringTimezone} onChange={(event) => updatePreference("monitoringTimezone", event.target.value)} className={inputClass} maxLength={64} placeholder="UTC or Asia/Karachi" /></label>
          <label className={labelClass}>Screenshot wait condition<select aria-label="Default screenshot wait condition" value={preferences.screenshotWaitUntil} onChange={(event) => updatePreference("screenshotWaitUntil", event.target.value)} className={inputClass}>{["load", "domcontentloaded", "networkidle", "commit"].map((value) => <option key={value}>{value}</option>)}</select></label>
          <label className={labelClass}>Screenshot timeout (ms)<input aria-label="Default screenshot timeout" type="number" min={1000} max={120000} step={1000} value={preferences.screenshotTimeoutMs} onChange={(event) => updatePreference("screenshotTimeoutMs", Number(event.target.value))} className={inputClass} /></label>
        </div>
        <label className="mt-3 flex items-center gap-2 text-[11px] text-ink"><input type="checkbox" checked={preferences.screenshotFullPage} onChange={(event) => updatePreference("screenshotFullPage", event.target.checked)} />Capture full pages by default</label>
        <fieldset className="mt-4"><legend className="text-[11px] font-semibold text-ink">Default viewports</legend><p className="mt-1 text-[10px] text-muted">Choose at least one viewport for new visual checks.</p><div className="mt-2 grid gap-2 sm:grid-cols-3">{viewports.map((viewport) => <label key={viewport.id} className="flex items-center gap-2 rounded-lg border border-line px-3 py-2 text-[11px] text-ink"><input type="checkbox" checked={selectedViewports.has(viewport.key)} disabled={selectedViewports.has(viewport.key) && preferences.defaultViewportKeys.length === 1} onChange={(event) => updatePreference("defaultViewportKeys", event.target.checked ? [...preferences.defaultViewportKeys, viewport.key] : preferences.defaultViewportKeys.filter((key) => key !== viewport.key))} />{viewport.name} · {viewport.width}×{viewport.height}</label>)}</div></fieldset>
      </section>

      <section className={cardClass} aria-labelledby="notification-preferences-heading"><div className="mb-4"><h2 id="notification-preferences-heading" className="text-sm font-semibold text-ink">Notification defaults for new websites</h2><p className="mt-1 text-[11px] text-muted">Select channels that you can manage. These assignments and preferences apply to new websites only.</p></div>
        {data.notificationChannels.length ? <fieldset><legend className="text-[11px] font-semibold text-ink">Default channels</legend><div className="mt-2 grid gap-2 sm:grid-cols-2">{data.notificationChannels.map((channel) => <label key={channel.id} className={`flex items-start gap-2 rounded-lg border border-line px-3 py-2 text-[11px] ${channel.enabled ? "text-ink" : "text-muted"}`}><input type="checkbox" disabled={!channel.enabled && !selectedChannels.has(channel.id)} checked={selectedChannels.has(channel.id)} onChange={(event) => updatePreference("defaultNotificationChannelIds", event.target.checked ? [...preferences.defaultNotificationChannelIds, channel.id] : preferences.defaultNotificationChannelIds.filter((id) => id !== channel.id))} /><span><span className="block font-medium">{channel.name} · {channel.provider}</span><span className="text-[10px] text-muted">{channel.workspace.name}{channel.enabled ? "" : " · disabled"}</span></span></label>)}</div></fieldset> : <p className="rounded-lg bg-slate-50 p-3 text-xs text-muted">No notification channels are available. Add a channel on the Notifications page first.</p>}
        <fieldset className="mt-4"><legend className="text-[11px] font-semibold text-ink">Event preferences</legend><div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{events.map(([value, title]) => <label key={value} className="flex items-center gap-2 text-[11px] text-ink"><input type="checkbox" checked={selectedEvents.has(value)} onChange={(event) => updatePreference("notificationEventPreferences", event.target.checked ? [...preferences.notificationEventPreferences, value] : preferences.notificationEventPreferences.filter((item) => item !== value))} />{title}</label>)}</div></fieldset>
        <div className="mt-4 grid gap-3 sm:grid-cols-2"><label className={labelClass}>Notification cooldown (seconds)<input aria-label="Notification cooldown" type="number" min={0} max={86400} value={preferences.notificationCooldownSeconds} onChange={(event) => updatePreference("notificationCooldownSeconds", Number(event.target.value))} className={inputClass} /></label><label className="flex items-center gap-2 self-end pb-2 text-[11px] text-ink"><input type="checkbox" checked={preferences.notifyRecovery} onChange={(event) => updatePreference("notifyRecovery", event.target.checked)} />Send recovery notifications</label><label className={labelClass}>Domain reminders (days before expiry)<input aria-label="Domain reminder days" value={preferences.domainExpiryReminderDays.join(", ")} onChange={(event) => updatePreference("domainExpiryReminderDays", parseDays(event.target.value))} className={inputClass} /><span className="mt-1 block text-[10px] font-normal text-muted">Comma separated values from 1 to 365, for example 60, 30, 14, 7, 1.</span></label><label className={labelClass}>Certificate reminders (days before expiry)<input aria-label="Certificate reminder days" value={preferences.certificateExpiryReminderDays.join(", ")} onChange={(event) => updatePreference("certificateExpiryReminderDays", parseDays(event.target.value))} className={inputClass} /><span className="mt-1 block text-[10px] font-normal text-muted">Comma separated values from 1 to 365.</span></label></div>
      </section>

      <section className={cardClass} aria-labelledby="appearance-heading"><div className="mb-4"><h2 id="appearance-heading" className="text-sm font-semibold text-ink">Appearance</h2><p className="mt-1 text-[11px] text-muted">Theme and sidebar width are saved to your account.</p></div><fieldset><legend className="text-[11px] font-semibold text-ink">Theme</legend><div className="mt-2 flex flex-wrap gap-2">{(["LIGHT", "DARK", "SYSTEM"] as const).map((value) => <label key={value} className={`cursor-pointer rounded-lg border px-3 py-2 text-[11px] ${preferences.theme === value ? "border-teal bg-teal/5 font-semibold text-teal" : "border-line text-ink"}`}><input className="sr-only" type="radio" name="theme" checked={preferences.theme === value} onChange={() => updatePreference("theme", value)} />{value === "SYSTEM" ? "System" : value[0] + value.slice(1).toLowerCase()}</label>)}</div></fieldset><label className="mt-4 flex items-center gap-2 text-[11px] text-ink"><input type="checkbox" checked={preferences.sidebarCollapsed} onChange={(event) => updatePreference("sidebarCollapsed", event.target.checked)} />Keep the sidebar collapsed</label><div className="mt-4"><button disabled={busy === "preferences"} className="rounded-lg bg-blue-600 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60">{busy === "preferences" ? "Saving…" : "Save preferences"}</button></div></section>
    </form>

    <section className={cardClass} aria-labelledby="account-heading"><h2 id="account-heading" className="text-sm font-semibold text-ink">Account usage</h2><div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4"><Stat label="Registered websites" value={`${data.account.websiteCount} / ${data.account.limits.maxWebsites}`} /><Stat label="Page limit per website" value={String(data.account.limits.maxPagesPerWebsite)} /><Stat label="Active schedule limit" value={String(data.account.limits.maxActiveSchedules)} /><Stat label="Screenshots stored" value={String(data.account.screenshotCount)} /><Stat label="Storage used" value={formatBytes(data.account.storageUsedBytes)} /><Stat label="Storage quota" value={formatBytes(data.account.storageQuotaBytes)} /></div></section>

    <section className="rounded-xl border border-red-200 bg-white p-4 sm:p-5" aria-labelledby="delete-account-heading"><h2 id="delete-account-heading" className="text-sm font-semibold text-red-800">Delete account</h2><p className="mt-1 text-[11px] leading-5 text-muted">Deletion requires your current password and typed confirmation. Personal workspaces and their screenshot objects are removed. Shared workspaces remain owned by their other members; transfer workspace ownership first when no other owner exists. The final active administrator cannot be deleted.</p><form onSubmit={(event) => void deleteAccount(event)} className="mt-4 grid gap-3 sm:grid-cols-2"><label className={labelClass}>Current password<input aria-label="Account deletion password" type="password" autoComplete="current-password" value={deleteForm.currentPassword} onChange={(event) => setDeleteForm({ ...deleteForm, currentPassword: event.target.value })} className={inputClass} required /></label><label className={labelClass}>Type DELETE MY ACCOUNT<input aria-label="Account deletion confirmation" value={deleteForm.confirmation} onChange={(event) => setDeleteForm({ ...deleteForm, confirmation: event.target.value })} className={inputClass} required /></label><div className="sm:col-span-2"><button type="submit" disabled={busy === "delete-account" || deleteForm.confirmation !== "DELETE MY ACCOUNT" || !deleteForm.currentPassword} className="rounded-lg bg-red-700 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">{busy === "delete-account" ? "Deleting account…" : "Delete account"}</button></div></form></section>
  </div>;
}

function Stat({ label, value }: { label: string; value: string }) { return <div className="rounded-lg bg-slate-50 px-3 py-2"><p className="text-[10px] text-muted">{label}</p><p className="mt-1 text-sm font-semibold text-ink">{value}</p></div>; }
function parseDays(value: string): number[] { return [...new Set(value.split(",").map((part) => Number(part.trim())).filter((part) => Number.isInteger(part) && part >= 1 && part <= 365))].sort((a, b) => b - a); }
