"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Activity, CircleAlert, LoaderCircle, Play, RefreshCw } from "lucide-react";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { UptimeCheckRecord, UptimePageStats } from "@sitesentinel/shared-types";
import { Button } from "@/components/ui/button";
import { websiteRequest, WebsiteRequestError } from "@/lib/websites.client";

export function UptimePagePanel({ websiteId, pageId, configured }: { websiteId: string; pageId: string; configured: boolean }) {
  const router = useRouter();
  const [stats, setStats] = useState<UptimePageStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState("");
  const [queuedMessage, setQueuedMessage] = useState("");

  const refresh = useCallback(async () => {
    try {
      const result = await websiteRequest<UptimePageStats>(`/websites/${websiteId}/pages/${pageId}/uptime`);
      setStats(result);
      setError("");
      return result;
    } catch (cause) {
      if (cause instanceof WebsiteRequestError && cause.status === 401) router.replace("/login?reason=expired");
      else setError(cause instanceof Error ? cause.message : "Uptime history could not be loaded.");
      return null;
    } finally { setLoading(false); }
  }, [pageId, router, websiteId]);

  useEffect(() => {
    if (!configured) return;
    const timer = window.setTimeout(() => { void refresh(); }, 0);
    return () => window.clearTimeout(timer);
  }, [configured, refresh]);

  async function runCheck() {
    setRunning(true); setError(""); setQueuedMessage("");
    try {
      const queued = await websiteRequest<{ jobId: string; status: string; queuedAt: string }>(`/websites/${websiteId}/pages/${pageId}/uptime-checks`, "POST", {});
      setQueuedMessage("HTTP check queued. Waiting for the worker result…");
      let attempts = 0;
      const poll = async () => {
        attempts += 1;
        const result = await refresh();
        if (result?.latestCheck?.monitoringJobId === queued.jobId) {
          setQueuedMessage("");
          setRunning(false);
          return;
        }
        if (attempts < 12) window.setTimeout(() => { void poll(); }, 1500);
        else { setQueuedMessage(`Check ${queued.jobId.slice(0, 8)} is still processing. Refresh this panel to load its result.`); setRunning(false); }
      };
      window.setTimeout(() => { void poll(); }, 800);
    } catch (cause) {
      if (cause instanceof WebsiteRequestError && cause.status === 401) router.replace("/login?reason=expired");
      else setError(cause instanceof Error ? cause.message : "The HTTP check could not be queued.");
      setRunning(false);
    }
  }

  const responsePoints = [...(stats?.recentChecks ?? [])].filter((check) => check.responseTimeMs !== null).reverse().map((check) => ({ time: formatTime(check.checkedAt), responseTimeMs: check.responseTimeMs }));
  const currentOutageMs = stats?.outages.filter((outage) => outage.status !== "RESOLVED").reduce((total, outage) => total + Math.max(0, new Date(outage.lastSeenAt ?? outage.detectedAt).getTime() - new Date(outage.detectedAt).getTime()), 0) ?? 0;

  return <section id={`uptime-${pageId}`} className="border-t border-line px-4 py-4">
    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between"><div><div className="flex items-center gap-2"><Activity size={14} className="text-teal" /><h3 className="text-xs font-semibold text-ink">HTTP uptime and keyword history</h3></div><p className="mt-1 text-[10px] text-muted">Lightweight HTTP checks for this registered page.</p></div><div className="flex gap-2"><Button size="sm" variant="outline" disabled={loading || running} onClick={() => void refresh()}><RefreshCw size={12} />Refresh</Button><Button size="sm" disabled={running || loading || (!stats?.configuration.uptimeEnabled && !stats?.configuration.keywordEnabled)} onClick={() => void runCheck()}><Play size={12} />{running ? "Checking…" : "Run uptime check"}</Button></div></div>
    {!configured ? <p className="mt-3 rounded-lg bg-slate-50 px-3 py-2 text-[10px] text-muted">Configure uptime or keyword monitoring for this page in Website Settings before running an HTTP check.</p> : error && <p role="alert" className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[10px] text-red-700">{error}</p>}
    {queuedMessage && <p role="status" className="mt-3 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-[10px] text-sky-800">{queuedMessage}</p>}
    {configured && loading && !stats ? <div className="flex min-h-28 items-center justify-center gap-2 text-[10px] text-muted" aria-live="polite"><LoaderCircle size={14} className="animate-spin" />Loading HTTP history</div> : configured && stats ? <>
      <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-4"><Metric label="Current availability" value={stats.currentStatus === "UP" ? "Available" : stats.currentStatus === "DOWN" ? "Unavailable" : stats.currentStatus === "MAINTENANCE" ? "Maintenance" : "No checks yet"} detail={stats.latestCheck ? `${stats.latestCheck.httpStatusCode ? `HTTP ${stats.latestCheck.httpStatusCode}` : stats.latestCheck.errorCode ?? stats.latestCheck.status} · ${dateTime(stats.latestCheck.checkedAt)}` : "Run a manual check to start history."} tone={stats.currentStatus} /><Metric label="24-hour uptime" value={percent(stats.uptime24h.uptimePercent)} detail={`${stats.uptime24h.successfulChecks}/${stats.uptime24h.totalChecks} checks · ${duration(stats.uptime24h.downtimeMs)} downtime`} /><Metric label="7-day uptime" value={percent(stats.uptime7d.uptimePercent)} detail={`${stats.uptime7d.successfulChecks}/${stats.uptime7d.totalChecks} checks · ${duration(stats.uptime7d.downtimeMs)} downtime`} /><Metric label="30-day uptime" value={percent(stats.uptime30d.uptimePercent)} detail={`${stats.uptime30d.successfulChecks}/${stats.uptime30d.totalChecks} checks · ${duration(stats.uptime30d.downtimeMs)} downtime`} /></div>
      <div className="mt-3 grid gap-3 lg:grid-cols-[minmax(0,1.6fr)_minmax(250px,1fr)]"><div className="rounded-lg border border-line p-3"><div className="mb-2 flex items-center justify-between"><h4 className="text-[10px] font-semibold text-ink">Response time</h4><span className="text-[9px] text-muted">Last {responsePoints.length} checks</span></div>{responsePoints.length ? <div className="h-40 w-full"><ResponsiveContainer width="100%" height="100%"><LineChart data={responsePoints} margin={{ top: 5, right: 8, bottom: 0, left: -20 }}><CartesianGrid strokeDasharray="3 3" stroke="#e8edf0" /><XAxis dataKey="time" tick={{ fontSize: 9, fill: "#82909a" }} minTickGap={28} /><YAxis tick={{ fontSize: 9, fill: "#82909a" }} unit=" ms" width={48} /><Tooltip formatter={(value) => [`${value} ms`, "Response time"]} contentStyle={{ borderRadius: 8, fontSize: 10 }} /><Line type="monotone" dataKey="responseTimeMs" stroke="#168c84" strokeWidth={2} dot={{ r: 2 }} activeDot={{ r: 4 }} /></LineChart></ResponsiveContainer></div> : <EmptyChart text="Response-time data will appear after the first HTTP check." />}</div><div className="rounded-lg border border-line p-3"><h4 className="text-[10px] font-semibold text-ink">Response statistics</h4><div className="mt-3 grid grid-cols-2 gap-y-3"><SmallStat label="Average" value={ms(stats.averageResponseTimeMs)} /><SmallStat label="Minimum" value={ms(stats.minimumResponseTimeMs)} /><SmallStat label="Maximum" value={ms(stats.maximumResponseTimeMs)} /><SmallStat label="P95" value={ms(stats.p95ResponseTimeMs)} /><SmallStat label="Last successful" value={dateTime(stats.lastSuccessfulCheckAt)} /><SmallStat label="Last failed" value={dateTime(stats.lastFailedCheckAt)} /></div>{currentOutageMs > 0 && <p className="mt-3 rounded-md bg-red-50 px-2 py-1.5 text-[9px] font-medium text-red-700">Observed outage time through last failed check: {duration(currentOutageMs)}</p>}</div></div>
      <div className="mt-3 grid gap-3 lg:grid-cols-2"><div className="rounded-lg border border-line p-3"><h4 className="text-[10px] font-semibold text-ink">Uptime history</h4><div className="mt-2 flex h-8 items-end gap-1" role="img" aria-label="Recent uptime checks in chronological order">{[...stats.recentChecks].reverse().map((check) => <span key={check.id} title={`${dateTime(check.checkedAt)} · ${statusLabel(check)}`} className={`min-w-[3px] flex-1 rounded-t-sm ${check.status === "SUCCESS" ? "bg-emerald-500" : check.status === "MAINTENANCE" ? "bg-amber-400" : check.status === "FAILURE" ? "bg-red-500" : "bg-orange-400"}`} style={{ height: check.status === "SUCCESS" ? "100%" : check.status === "MAINTENANCE" ? "45%" : "75%" }} />)}</div><div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[9px] text-muted"><Legend color="bg-emerald-500" text="Available" /><Legend color="bg-red-500" text="HTTP failure" /><Legend color="bg-orange-400" text="Connection error" /><Legend color="bg-amber-400" text="Maintenance miss" /></div><p className="mt-2 text-[9px] text-muted">Maintenance misses are shown in history and excluded from the uptime percentage.</p></div><div className="rounded-lg border border-line p-3"><h4 className="text-[10px] font-semibold text-ink">HTTP status history</h4>{stats.recentChecks.some((check) => check.httpStatusCode !== null) ? <div className="mt-2 max-h-32 space-y-1 overflow-auto">{stats.recentChecks.filter((check) => check.httpStatusCode !== null).slice(0, 8).map((check) => <div key={check.id} className="flex items-center justify-between text-[9px]"><span className="text-muted">{dateTime(check.checkedAt)}</span><span className={`font-semibold ${check.status === "SUCCESS" ? "text-emerald-700" : "text-red-700"}`}>HTTP {check.httpStatusCode} · {ms(check.responseTimeMs)}</span></div>)}</div> : <p className="mt-2 text-[10px] text-muted">No HTTP status has been received yet.</p>}</div></div>
      <div className="mt-3 rounded-lg border border-line p-3"><h4 className="text-[10px] font-semibold text-ink">Recent failures and keyword checks</h4>{stats.recentChecks.some(isNoteworthy) ? <div className="mt-2 divide-y divide-line">{stats.recentChecks.filter(isNoteworthy).slice(0, 8).map((check) => <CheckRow key={check.id} check={check} />)}</div> : <p className="mt-2 text-[10px] text-muted">No HTTP or keyword failures recorded.</p>}</div>
      <div className="mt-3 grid gap-3 lg:grid-cols-2"><div className="rounded-lg border border-line p-3"><h4 className="text-[10px] font-semibold text-ink">Monitoring configuration</h4><div className="mt-2 grid gap-x-4 gap-y-2 text-[9px] sm:grid-cols-2"><SmallStat label="Uptime monitoring" value={stats.configuration.uptimeEnabled ? `Every ${stats.configuration.uptimeIntervalMinutes} min` : "Disabled"} /><SmallStat label="Keyword monitoring" value={stats.configuration.keywordEnabled ? `Every ${stats.configuration.keywordIntervalMinutes} min` : "Disabled"} /><SmallStat label="HTTP timeout" value={`${stats.configuration.uptimeTimeoutMs} ms`} /><SmallStat label="Expected HTTP status" value={stats.configuration.expectedStatusCodes.join(", ")} /><SmallStat label="Redirect limit" value={String(stats.configuration.maxRedirects)} /><SmallStat label="Body read limit" value={`${Math.round(stats.configuration.maxResponseBytes / 1024)} KB`} /><SmallStat label="Keyword behavior" value={stats.configuration.keywordMatchMode === "ALL" ? "All keywords" : "Any keyword"} /><SmallStat label="Case matching" value={stats.configuration.keywordCaseSensitive ? "Sensitive" : "Insensitive"} /></div>{stats.configuration.requiredKeywords.length > 0 && <p className="mt-2 break-words text-[9px] text-muted">Expected keywords: {stats.configuration.requiredKeywords.join(", ")}</p>}</div><div className="rounded-lg border border-line p-3"><h4 className="text-[10px] font-semibold text-ink">Outages</h4>{stats.outages.length ? <div className="mt-2 divide-y divide-line">{stats.outages.slice(0, 6).map((outage) => <div key={outage.id} className="py-2 first:pt-0"><div className="flex items-center justify-between gap-2"><span className={`rounded-full px-2 py-0.5 text-[8px] font-semibold ${outage.status === "RESOLVED" ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"}`}>{outage.status}</span><span className="text-[9px] text-muted">{outage.failureCount} failed check{outage.failureCount === 1 ? "" : "s"}</span></div><p className="mt-1 text-[9px] text-muted">Started {dateTime(outage.detectedAt)}{outage.resolvedAt ? ` · recovered ${dateTime(outage.resolvedAt)}` : " · ongoing"}</p>{outage.details && <p className="mt-1 text-[9px] text-ink">{outage.details}</p>}</div>)}</div> : <p className="mt-2 text-[10px] text-muted">An outage opens after three consecutive HTTP failures.</p>}</div></div>
    </> : configured ? <div className="mt-3 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-3 text-[10px] text-amber-900"><CircleAlert size={14} className="mt-0.5 shrink-0" />Uptime history is unavailable. Refresh to try again.</div> : null}
  </section>;
}

function Metric({ label, value, detail, tone }: { label: string; value: string; detail: string; tone?: UptimePageStats["currentStatus"] }) { const color = tone === "UP" ? "text-emerald-700" : tone === "DOWN" ? "text-red-700" : tone === "MAINTENANCE" ? "text-amber-800" : "text-ink"; return <div className="rounded-lg border border-line bg-slate-50/60 px-3 py-2.5"><p className="text-[9px] font-medium text-muted">{label}</p><p className={`mt-1 text-sm font-semibold ${color}`}>{value}</p><p className="mt-1 truncate text-[9px] text-muted">{detail}</p></div>; }
function SmallStat({ label, value }: { label: string; value: string }) { return <div><p className="text-[8px] uppercase tracking-wide text-muted">{label}</p><p className="mt-0.5 truncate text-[9px] font-medium text-ink">{value}</p></div>; }
function EmptyChart({ text }: { text: string }) { return <div className="flex h-40 items-center justify-center text-center text-[10px] text-muted">{text}</div>; }
function Legend({ color, text }: { color: string; text: string }) { return <span className="inline-flex items-center gap-1"><i className={`h-2 w-2 rounded-sm ${color}`} />{text}</span>; }
function CheckRow({ check }: { check: UptimeCheckRecord }) { const keywordOnly = check.status === "SUCCESS" && !!check.keywordErrorCode; const label = keywordOnly ? "Keyword failure" : check.status === "MAINTENANCE" ? "Maintenance miss" : check.errorCode ?? `HTTP ${check.httpStatusCode ?? "request failure"}`; return <div className="flex flex-col gap-1 py-2 first:pt-0 sm:flex-row sm:items-center sm:justify-between"><span className="text-[9px] text-muted">{dateTime(check.checkedAt)}</span><span className={`text-[9px] font-medium ${check.status === "MAINTENANCE" ? "text-amber-800" : "text-red-700"}`}>{label}{check.keywordErrorCode && check.keywordErrorCode !== "MAINTENANCE_WINDOW" ? ` · ${check.keywordErrorCode.replaceAll("_", " ").toLowerCase()}` : ""}{check.failureMessage ? ` · ${check.failureMessage}` : ""}</span></div>; }
function isNoteworthy(check: UptimeCheckRecord) { return check.status !== "SUCCESS" || Boolean(check.keywordErrorCode); }
function statusLabel(check: UptimeCheckRecord) { return check.status === "SUCCESS" ? check.keywordErrorCode ? `Available · ${check.keywordErrorCode}` : "Available" : check.failureMessage ?? check.errorCode ?? check.status; }
function percent(value: number | null) { return value === null ? "—" : `${value.toFixed(2)}%`; }
function ms(value: number | null) { return value === null ? "—" : `${value} ms`; }
function duration(value: number) { const seconds = Math.floor(value / 1000); const days = Math.floor(seconds / 86400); const hours = Math.floor((seconds % 86400) / 3600); const minutes = Math.floor((seconds % 3600) / 60); if (days) return `${days}d ${hours}h`; if (hours) return `${hours}h ${minutes}m`; if (minutes) return `${minutes}m`; return `${seconds}s`; }
function dateTime(value: string | null) { return value ? new Date(value).toLocaleString() : "—"; }
function formatTime(value: string) { return new Date(value).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }); }
