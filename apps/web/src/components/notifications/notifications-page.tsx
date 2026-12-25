"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { BellRing, CircleAlert, LoaderCircle, Mail, Plus, RefreshCw, Send, Trash2, Webhook } from "lucide-react";
import { Button } from "@/components/ui/button";
import { websiteRequest, WebsiteRequestError } from "@/lib/websites.client";

type Provider = "EMAIL" | "SLACK" | "DISCORD" | "WEBHOOK";
type EventType = "WEBSITE_OFFLINE" | "WEBSITE_RECOVERED" | "VISUAL_CHANGE" | "KEYWORD_MISSING" | "DOMAIN_EXPIRING" | "DOMAIN_EXPIRED" | "SSL_EXPIRING" | "SSL_EXPIRED" | "SSL_INVALID" | "INCIDENT_RECOVERED";
interface WebsiteOption { id: string; name: string; rootUrl: string; }
interface Workspace { id: string; name: string; role: string; websites: WebsiteOption[]; }
interface Channel { id: string; workspaceId: string; workspaceName: string; name: string; provider: Provider; enabled: boolean; eventTypes: EventType[]; cooldownSeconds: number; websites: WebsiteOption[]; configSummary: Record<string, unknown>; configurationUnavailable: boolean; }
interface SettingsResponse { workspaces: Workspace[]; channels: Channel[]; }
interface Delivery { id: string; status: string; eventType: string; attemptCount: number; errorCode: string | null; responseCode: number | null; createdAt: string; sentAt: string | null; channel: { id: string; name: string; provider: Provider } | null; website: { id: string; name: string } | null; lastAttempt: { status: string; errorClass: string | null; errorCode: string | null; durationMs: number | null } | null; }
interface DeliveryResponse { deliveries: Delivery[]; total: number; page: number; pageCount: number; }

const events: Array<{ type: EventType; label: string }> = [
  { type: "WEBSITE_OFFLINE", label: "Website offline" }, { type: "WEBSITE_RECOVERED", label: "Website recovery" },
  { type: "VISUAL_CHANGE", label: "Visual change" }, { type: "KEYWORD_MISSING", label: "Missing keyword" },
  { type: "DOMAIN_EXPIRING", label: "Domain expiry reminder" }, { type: "DOMAIN_EXPIRED", label: "Domain expired" },
  { type: "SSL_EXPIRING", label: "SSL expiry reminder" }, { type: "SSL_EXPIRED", label: "SSL expired" }, { type: "SSL_INVALID", label: "Invalid SSL certificate" }, { type: "INCIDENT_RECOVERED", label: "Other incident recovery" },
];

const blankConfig = (provider: Provider): Record<string, string> => provider === "EMAIL"
  ? { host: "", port: "587", secure: "false", username: "", password: "", fromEmail: "", toEmail: "" }
  : { webhookUrl: "", headers: "{}" };

export function NotificationsPage() {
  const router = useRouter();
  const [settings, setSettings] = useState<SettingsResponse | null>(null);
  const [history, setHistory] = useState<DeliveryResponse | null>(null);
  const [selectedWorkspace, setSelectedWorkspace] = useState("");
  const [editing, setEditing] = useState<Channel | null>(null);
  const [name, setName] = useState("");
  const [provider, setProvider] = useState<Provider>("EMAIL");
  const [config, setConfig] = useState<Record<string, string>>(blankConfig("EMAIL"));
  const [clearSmtpCredentials, setClearSmtpCredentials] = useState(false);
  const [selectedWebsites, setSelectedWebsites] = useState<string[]>([]);
  const [selectedEvents, setSelectedEvents] = useState<EventType[]>(events.map((event) => event.type));
  const [cooldown, setCooldown] = useState("300");
  const [deliveryStatus, setDeliveryStatus] = useState("ALL");
  const [deliveryPage, setDeliveryPage] = useState(1);
  const [saving, setSaving] = useState(false);
  const [actionId, setActionId] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [reload, setReload] = useState(0);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [nextSettings, nextHistory] = await Promise.all([
        websiteRequest<SettingsResponse>("/notifications"),
        websiteRequest<DeliveryResponse>(`/notifications/deliveries?page=${deliveryPage}&pageSize=20${deliveryStatus !== "ALL" ? `&status=${deliveryStatus}` : ""}`),
      ]);
      setSettings(nextSettings);
      setHistory(nextHistory);
      setSelectedWorkspace((current) => current || nextSettings.workspaces[0]?.id || "");
      setError("");
    } catch (cause) {
      if (cause instanceof WebsiteRequestError && cause.status === 401) {
        router.replace("/login?reason=expired");
        setError("Your session expired. Sign in again to manage notification channels.");
      } else setError(cause instanceof Error ? cause.message : "Notification settings could not be loaded.");
    } finally { setLoading(false); }
  }, [deliveryPage, deliveryStatus, router]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, 0);
    return () => window.clearTimeout(timer);
  }, [load, reload]);

  const workspace = useMemo(() => settings?.workspaces.find((item) => item.id === (editing?.workspaceId ?? selectedWorkspace)), [editing?.workspaceId, selectedWorkspace, settings]);
  const canWrite = !workspace || workspace.role !== "VIEWER";

  function beginCreate() {
    setEditing(null); setName(""); setProvider("EMAIL"); setConfig(blankConfig("EMAIL")); setClearSmtpCredentials(false); setSelectedEvents(events.map((event) => event.type)); setSelectedWebsites(workspace?.websites.map((site) => site.id) ?? []); setCooldown("300"); setError(""); setNotice("");
  }

  function beginEdit(channel: Channel) {
    setEditing(channel); setSelectedWorkspace(channel.workspaceId); setName(channel.name); setProvider(channel.provider); setClearSmtpCredentials(false); setSelectedEvents(channel.eventTypes); setSelectedWebsites(channel.websites.map((site) => site.id)); setCooldown(String(channel.cooldownSeconds));
    const summary = channel.configSummary;
    if (channel.provider === "EMAIL") setConfig({ host: String(summary.host ?? ""), port: String(summary.port ?? "587"), secure: String(summary.secure === true), username: "", password: "", fromEmail: String(summary.fromEmail ?? ""), toEmail: String(summary.toEmail ?? "") });
    else setConfig({ webhookUrl: "", headers: channel.provider === "WEBHOOK" ? "" : "{}" });
    setError(""); setNotice("");
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setSaving(true); setError(""); setNotice("");
    try {
      let providerConfig: Record<string, unknown>;
      if (provider === "EMAIL") providerConfig = { ...config, port: Number(config.port), secure: config.secure === "true", ...(clearSmtpCredentials ? { username: null, password: null } : {}) };
      else {
        let headers: unknown;
        try { headers = JSON.parse(config.headers || "{}"); } catch { throw new Error("Custom webhook headers must be valid JSON."); }
        providerConfig = { webhookUrl: config.webhookUrl, ...(editing && provider === "WEBHOOK" && !config.headers.trim() ? {} : { headers }) };
      }
      const body = { name: name.trim(), provider, config: providerConfig, eventTypes: selectedEvents, websiteIds: selectedWebsites, cooldownSeconds: Number(cooldown) };
      if (editing) await websiteRequest(`/notifications/channels/${editing.id}`, "PATCH", body);
      else await websiteRequest("/notifications/channels", "POST", { workspaceId: selectedWorkspace, ...body });
      setNotice(editing ? "Notification channel updated." : "Notification channel added."); setEditing(null); setName(""); setReload((value) => value + 1);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "The notification channel could not be saved."); }
    finally { setSaving(false); }
  }

  async function channelAction(channel: Channel, action: "test" | "toggle" | "delete") {
    if (action === "delete" && !window.confirm(`Remove ${channel.name}? Existing delivery history will be retained.`)) return;
    setActionId(channel.id); setError(""); setNotice("");
    try {
      if (action === "test") { const result = await websiteRequest<{ deliveryId: string }>(`/notifications/channels/${channel.id}/test`, "POST"); setNotice(`Test delivery ${result.deliveryId} queued. Check delivery history for its result.`); }
      if (action === "toggle") await websiteRequest(`/notifications/channels/${channel.id}`, "PATCH", { enabled: !channel.enabled });
      if (action === "delete") await websiteRequest(`/notifications/channels/${channel.id}`, "DELETE");
      setReload((value) => value + 1);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "The channel action failed."); }
    finally { setActionId(""); }
  }

  async function retry(delivery: Delivery) {
    if (!window.confirm("Retry this notification? A provider may have accepted an earlier attempt before its response was lost, so retrying can send a duplicate.")) return;
    setActionId(delivery.id); setError("");
    try { await websiteRequest(`/notifications/deliveries/${delivery.id}/retry`, "POST"); setNotice("Delivery retry queued."); setReload((value) => value + 1); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "The failed delivery could not be retried."); }
    finally { setActionId(""); }
  }

  if (loading && !settings) return <div className="flex min-h-60 items-center justify-center gap-2 text-sm text-muted"><LoaderCircle size={17} className="animate-spin" />Loading notification settings</div>;
  if (!settings && error) return <section className="mx-auto max-w-xl rounded-xl border border-red-200 bg-red-50 p-5 text-center"><CircleAlert className="mx-auto text-red-600" /><p role="alert" className="mt-2 text-sm text-red-800">{error}</p><Button className="mt-3" variant="outline" onClick={() => setReload((value) => value + 1)}>Try again</Button></section>;

  const formVisible = Boolean(editing) || !settings?.channels.length || notice === "Add a notification channel to get started.";
  return <section className="space-y-5">
    <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between"><div><p className="mb-1 text-[11px] font-medium text-muted">Workspace</p><h1 className="text-[25px] font-semibold tracking-[-.04em] text-ink">Notifications</h1><p className="mt-1 text-[13px] text-muted">Manage delivery channels, event preferences and delivery history.</p></div><div className="flex gap-2"><Button variant="outline" size="sm" onClick={() => setReload((value) => value + 1)}><RefreshCw size={13} />Refresh</Button><Button size="sm" onClick={() => { beginCreate(); setNotice("Add a notification channel to get started."); }}><Plus size={14} />Add channel</Button></div></header>
    {(error || notice) && <p role={error ? "alert" : "status"} className={`rounded-lg border px-3 py-2 text-xs ${error ? "border-red-200 bg-red-50 text-red-700" : "border-emerald-200 bg-emerald-50 text-emerald-800"}`}>{error || notice}</p>}
    <div className="grid gap-5 xl:grid-cols-[minmax(320px,.9fr)_minmax(400px,1.1fr)]">
      <section className="rounded-xl border border-line bg-white p-4 shadow-soft">
        <div className="mb-3 flex items-center justify-between"><div><h2 className="text-sm font-semibold text-ink">Channels</h2><p className="mt-1 text-[10px] text-muted">Credentials are encrypted and never shown after saving.</p></div></div>
        <label className="mb-3 block text-[10px] font-medium text-muted">Workspace<select value={selectedWorkspace} onChange={(event) => { const nextId = event.target.value; setSelectedWorkspace(nextId); if (!editing) setSelectedWebsites(settings?.workspaces.find((item) => item.id === nextId)?.websites.map((site) => site.id) ?? []); }} disabled={Boolean(editing)} className="mt-1 h-9 w-full rounded-lg border border-line bg-white px-2 text-xs text-ink">{settings?.workspaces.map((item) => <option value={item.id} key={item.id}>{item.name}{item.role === "VIEWER" ? " · read only" : ""}</option>)}</select></label>
        {!settings?.channels.length ? <div className="rounded-lg border border-dashed border-line p-5 text-center text-xs text-muted"><BellRing className="mx-auto mb-2 text-slate-400" size={20} />No channels configured yet.</div> : <div className="space-y-2">{settings.channels.map((channel) => { const channelCanWrite = settings.workspaces.find((item) => item.id === channel.workspaceId)?.role !== "VIEWER"; return <article key={channel.id} className={`rounded-lg border p-3 ${channel.enabled ? "border-line" : "border-slate-200 bg-slate-50"}`}><div className="flex items-start justify-between gap-2"><div className="flex min-w-0 items-start gap-2"><span className="mt-0.5 rounded-md bg-blue-50 p-1.5 text-blue-700">{channel.provider === "EMAIL" ? <Mail size={14} /> : <Webhook size={14} />}</span><div className="min-w-0"><h3 className="truncate text-xs font-semibold text-ink">{channel.name}</h3><p className="text-[10px] text-muted">{channel.workspaceName} · {channel.provider} · {channel.enabled ? "Enabled" : "Disabled"}</p><p className="mt-1 text-[10px] text-muted">{channel.websites.length ? channel.websites.map((site) => site.name).join(", ") : "No websites assigned"}</p>{channel.configurationUnavailable && <p className="mt-1 text-[10px] text-red-700">Configuration unavailable. Check the encryption key or edit this channel.</p>}</div></div><span className="shrink-0 rounded-full bg-slate-100 px-2 py-1 text-[9px] text-slate-600">{channel.eventTypes.length} events</span></div><div className="mt-3 flex flex-wrap gap-1.5"><Button size="sm" variant="outline" className="h-7 px-2 text-[10px]" disabled={actionId === channel.id || !channelCanWrite} onClick={() => void channelAction(channel, "test")}><Send size={11} />Test send</Button><Button size="sm" variant="outline" className="h-7 px-2 text-[10px]" disabled={!channelCanWrite || actionId === channel.id} onClick={() => beginEdit(channel)}>Edit</Button><Button size="sm" variant="outline" className="h-7 px-2 text-[10px]" disabled={!channelCanWrite || actionId === channel.id} onClick={() => void channelAction(channel, "toggle")}>{channel.enabled ? "Disable" : "Enable"}</Button><Button size="sm" variant="outline" className="h-7 px-2 text-[10px] text-red-700" disabled={!channelCanWrite || actionId === channel.id} onClick={() => void channelAction(channel, "delete")} aria-label={`Remove ${channel.name}`}><Trash2 size={11} />Remove</Button></div></article>; })}</div>}
      </section>

      {formVisible && <form onSubmit={(event) => void submit(event)} className="rounded-xl border border-line bg-white p-4 shadow-soft"><div className="mb-3 flex items-center justify-between"><div><h2 className="text-sm font-semibold text-ink">{editing ? "Edit channel" : "Add channel"}</h2><p className="mt-1 text-[10px] text-muted">Event messages contain dashboard links and monitoring values.</p></div>{editing && <Button size="sm" variant="ghost" type="button" onClick={() => setEditing(null)}>Close</Button>}</div>
        {settings?.workspaces.length ? <><div className="grid gap-3 sm:grid-cols-2"><label className="text-[10px] font-medium text-muted">Channel name<input required maxLength={160} value={name} onChange={(event) => setName(event.target.value)} className="mt-1 h-9 w-full rounded-lg border border-line px-2 text-xs text-ink outline-none focus:border-teal" /></label><label className="text-[10px] font-medium text-muted">Provider<select value={provider} disabled={Boolean(editing)} onChange={(event) => { const next = event.target.value as Provider; setProvider(next); setConfig(blankConfig(next)); setClearSmtpCredentials(false); }} className="mt-1 h-9 w-full rounded-lg border border-line bg-white px-2 text-xs text-ink">{["EMAIL", "SLACK", "DISCORD", "WEBHOOK"].map((value) => <option key={value}>{value}</option>)}</select></label></div>
        <fieldset className="mt-3 rounded-lg border border-line p-3"><legend className="px-1 text-[10px] font-semibold text-ink">{provider === "EMAIL" ? "SMTP settings" : "Webhook settings"}</legend>{provider === "EMAIL" ? <div className="grid gap-2 sm:grid-cols-2">{field("SMTP host", "host", config, setConfig, { required: !editing })}{field("SMTP port", "port", config, setConfig, { type: "number", required: !editing })}<label className="text-[10px] text-muted">TLS<select value={config.secure} onChange={(event) => setConfig((old) => ({ ...old, secure: event.target.value }))} className="mt-1 h-9 w-full rounded-lg border border-line bg-white px-2 text-xs text-ink"><option value="false">STARTTLS / standard</option><option value="true">Implicit TLS</option></select></label>{field("SMTP username (optional)", "username", config, setConfig, { autoComplete: "off", disabled: clearSmtpCredentials })}{field(editing && Boolean(editing.configSummary.passwordConfigured) ? "SMTP password (leave blank to keep saved value)" : "SMTP password (optional)", "password", config, setConfig, { type: "password", autoComplete: "new-password", disabled: clearSmtpCredentials })}{editing && Boolean(editing.configSummary.usernameConfigured) && <label className="flex items-center gap-2 text-[10px] text-muted"><input type="checkbox" checked={clearSmtpCredentials} onChange={(event) => setClearSmtpCredentials(event.target.checked)} />Remove saved SMTP credentials</label>}{field("From email", "fromEmail", config, setConfig, { required: !editing })}{field("Recipient email(s), comma separated", "toEmail", config, setConfig, { required: !editing })}</div> : <div className="space-y-2">{field("Webhook URL", "webhookUrl", config, setConfig, { type: "password", autoComplete: "new-password", placeholder: editing && editing.configSummary.endpointConfigured ? "Saved endpoint is configured; enter a replacement to change it" : "https://…", required: !editing })}{provider === "WEBHOOK" && <><label className="block text-[10px] text-muted">Custom headers as JSON (optional)<textarea value={config.headers} onChange={(event) => setConfig((old) => ({ ...old, headers: event.target.value }))} rows={3} className="mt-1 w-full rounded-lg border border-line p-2 font-mono text-[11px] text-ink" /></label>{editing && <p className="text-[10px] text-muted">Leave blank to keep saved headers; enter <code>{"{}"}</code> to clear them.</p>}</> }<p className="text-[10px] text-muted">Webhook destinations must resolve to public addresses. Slack and Discord require their official incoming webhook host.</p></div>}</fieldset>
        <div className="mt-3 grid gap-3 sm:grid-cols-2"><fieldset className="rounded-lg border border-line p-3"><legend className="px-1 text-[10px] font-semibold text-ink">Websites</legend><div className="max-h-36 space-y-1 overflow-auto">{workspace?.websites.length ? workspace.websites.map((site) => <label key={site.id} className="flex items-center gap-2 text-[11px] text-ink"><input type="checkbox" checked={selectedWebsites.includes(site.id)} onChange={(event) => setSelectedWebsites((old) => event.target.checked ? [...old, site.id] : old.filter((id) => id !== site.id))} />{site.name}</label>) : <p className="text-[10px] text-muted">No websites in this workspace.</p>}</div></fieldset><div><label className="block text-[10px] font-medium text-muted">Cooldown (seconds)<input type="number" min={0} max={86400} value={cooldown} onChange={(event) => setCooldown(event.target.value)} className="mt-1 h-9 w-full rounded-lg border border-line px-2 text-xs text-ink" /></label><fieldset className="mt-2 rounded-lg border border-line p-3"><legend className="px-1 text-[10px] font-semibold text-ink">Events</legend><div className="space-y-1">{events.map((item) => <label key={item.type} className="flex items-center gap-2 text-[10px] text-ink"><input type="checkbox" checked={selectedEvents.includes(item.type)} onChange={(event) => setSelectedEvents((old) => event.target.checked ? [...old, item.type] : old.filter((value) => value !== item.type))} />{item.label}</label>)}</div></fieldset></div></div>
        <div className="mt-3 flex justify-end gap-2"><Button variant="outline" type="button" onClick={() => { setEditing(null); setNotice(""); }}>Cancel</Button><Button type="submit" disabled={saving || !canWrite || selectedEvents.length === 0 || selectedWebsites.length === 0}>{saving ? <><LoaderCircle size={13} className="animate-spin" />Saving</> : editing ? "Save changes" : "Add channel"}</Button></div>{!canWrite && <p className="mt-2 text-right text-[10px] text-amber-700">Viewer role cannot change notification settings.</p>}</> : <p className="rounded-lg bg-slate-50 p-3 text-xs text-muted">Create or join a workspace to configure channels.</p>}</form>}
    </div>

    <section className="overflow-hidden rounded-xl border border-line bg-white shadow-soft"><header className="flex flex-col gap-2 border-b border-line px-4 py-3 sm:flex-row sm:items-center sm:justify-between"><div><h2 className="text-sm font-semibold text-ink">Delivery history</h2><p className="mt-1 text-[10px] text-muted">Provider errors are stored as sanitized codes.</p></div><label className="text-[10px] text-muted">Status<select value={deliveryStatus} onChange={(event) => { setDeliveryStatus(event.target.value); setDeliveryPage(1); }} className="ml-2 h-8 rounded-lg border border-line bg-white px-2 text-xs text-ink"><option value="ALL">All statuses</option>{["PENDING", "SENDING", "RETRYING", "SENT", "FAILED", "SKIPPED"].map((value) => <option key={value}>{value}</option>)}</select></label></header>{!history?.deliveries.length ? <div className="p-8 text-center text-xs text-muted"><Send size={18} className="mx-auto mb-2 text-slate-300" />No matching deliveries yet. A test message is sent only when you choose Test send.</div> : <div className="overflow-x-auto"><table className="w-full min-w-[720px] text-left text-[10px]"><thead className="bg-slate-50 text-[9px] uppercase tracking-wide text-muted"><tr><th className="px-3 py-2">Channel / event</th><th className="px-3 py-2">Website</th><th className="px-3 py-2">Delivery time</th><th className="px-3 py-2">Attempts</th><th className="px-3 py-2">Status / failure</th><th className="px-3 py-2">Action</th></tr></thead><tbody className="divide-y divide-line">{history.deliveries.map((delivery) => <tr key={delivery.id}><td className="px-3 py-2.5"><span className="block font-semibold text-ink">{delivery.channel?.name ?? "Removed channel"}</span><span className="text-muted">{delivery.eventType.replaceAll("_", " ")}</span></td><td className="px-3 py-2.5 text-ink">{delivery.website?.name ?? "—"}</td><td className="px-3 py-2.5 text-muted">{new Date(delivery.sentAt ?? delivery.createdAt).toLocaleString()}</td><td className="px-3 py-2.5 text-ink">{delivery.attemptCount}</td><td className="px-3 py-2.5"><span className={`rounded-full px-2 py-1 text-[9px] font-semibold ${delivery.status === "SENT" ? "bg-emerald-50 text-emerald-700" : delivery.status === "FAILED" ? "bg-red-50 text-red-700" : delivery.status === "SKIPPED" ? "bg-slate-100 text-slate-600" : "bg-amber-50 text-amber-800"}`}>{delivery.status}</span>{delivery.errorCode && <span className="ml-2 text-red-700">{delivery.errorCode}</span>}</td><td className="px-3 py-2.5">{delivery.status === "FAILED" ? <Button size="sm" variant="outline" className="h-7 px-2 text-[10px]" disabled={actionId === delivery.id} onClick={() => void retry(delivery)}>{actionId === delivery.id ? "Retrying…" : "Retry"}</Button> : "—"}</td></tr>)}</tbody></table></div>}{(history?.pageCount ?? 0) > 1 && <footer className="flex items-center justify-between border-t border-line px-4 py-3 text-[10px] text-muted"><span>Page {deliveryPage} of {history?.pageCount}</span><div className="flex gap-2"><Button size="sm" variant="outline" disabled={deliveryPage <= 1} onClick={() => setDeliveryPage((value) => value - 1)}>Previous</Button><Button size="sm" variant="outline" disabled={deliveryPage >= (history?.pageCount ?? 1)} onClick={() => setDeliveryPage((value) => value + 1)}>Next</Button></div></footer>}</section>
  </section>;
}

function field(label: string, key: string, config: Record<string, string>, setConfig: (update: (old: Record<string, string>) => Record<string, string>) => void, options: { type?: string; required?: boolean; placeholder?: string; autoComplete?: string; disabled?: boolean } = {}) {
  return <label className="block text-[10px] font-medium text-muted">{label}<input type={options.type ?? "text"} required={options.required} autoComplete={options.autoComplete} placeholder={options.placeholder} disabled={options.disabled} value={config[key] ?? ""} onChange={(event) => setConfig((old) => ({ ...old, [key]: event.target.value }))} className="mt-1 h-9 w-full rounded-lg border border-line px-2 text-xs text-ink outline-none focus:border-teal disabled:bg-slate-50" /></label>;
}
