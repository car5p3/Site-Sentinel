"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Activity, AlertTriangle, ArrowUpRight, CalendarClock, CircleAlert, Globe2, Plus, RefreshCw, Search, ShieldCheck, Timer, Waves } from "lucide-react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Line, LineChart, Tooltip, XAxis, YAxis } from "recharts";
import { Button } from "@/components/ui/button";
import { ChartContainer, ChartTooltipStyle } from "@/components/ui/chart";
import { WebsiteRequestError, websiteRequest } from "@/lib/websites.client";
import type { AnalyticsRange, DashboardResponse, WebsiteOverviewRecord, WebsiteOverviewResponse } from "@/lib/analytics.types";

const ranges: Array<{ value: AnalyticsRange; label: string }> = [{ value: "24h", label: "24 hours" }, { value: "7d", label: "7 days" }, { value: "30d", label: "30 days" }, { value: "90d", label: "90 days" }];
type SortBy = "name" | "status" | "uptime" | "responseTime" | "visualChange" | "domainExpiry" | "sslExpiry" | "lastCheck" | "nextCheck";

export function DashboardPage() {
  const router = useRouter();
  const [range, setRange] = useState<AnalyticsRange>("7d");
  const [dashboard, setDashboard] = useState<DashboardResponse | null>(null);
  const [websites, setWebsites] = useState<WebsiteOverviewResponse | null>(null);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [sortBy, setSortBy] = useState<SortBy>("name");
  const [sortOrder, setSortOrder] = useState<"asc" | "desc">("asc");
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);
  const hasLoaded = useRef(false);
  const requestSequence = useRef(0);

  const load = useCallback(async () => {
    const sequence = ++requestSequence.current;
    if (hasLoaded.current) setRefreshing(true); else setLoading(true);
    setError("");
    const params = new URLSearchParams({ range, page: String(page), pageSize: "10", sortBy, sortOrder });
    if (search.trim()) params.set("search", search.trim());
    if (status) params.set("status", status);
    try {
      const [summary, rows] = await Promise.all([
        websiteRequest<DashboardResponse>(`/analytics/dashboard?range=${range}`),
        websiteRequest<WebsiteOverviewResponse>(`/analytics/websites?${params}`),
      ]);
      if (sequence !== requestSequence.current) return;
      setDashboard(summary);
      setWebsites(rows);
      hasLoaded.current = true;
    } catch (cause) {
      if (sequence !== requestSequence.current) return;
      if (cause instanceof WebsiteRequestError && cause.status === 401) router.replace("/login?reason=expired");
      setError(cause instanceof Error ? cause.message : "Dashboard analytics could not be loaded.");
    } finally { if (sequence === requestSequence.current) { setLoading(false); setRefreshing(false); } }
  }, [page, range, router, search, sortBy, sortOrder, status]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, 180);
    return () => window.clearTimeout(timer);
  }, [load, refreshKey]);
  useEffect(() => {
    const timer = window.setInterval(() => { void load(); }, 60_000);
    return () => window.clearInterval(timer);
  }, [load]);

  function sort(column: SortBy) {
    if (sortBy === column) setSortOrder((value) => value === "asc" ? "desc" : "asc");
    else { setSortBy(column); setSortOrder(column === "name" ? "asc" : "desc"); }
    setPage(1);
  }

  if (loading && !dashboard) return <DashboardSkeleton />;
  if (!dashboard && error) return <div className="rounded-xl border border-red-200 bg-white p-7 text-center"><CircleAlert size={22} className="mx-auto text-red-600" /><h1 className="mt-3 text-base font-semibold text-ink">Dashboard unavailable</h1><p role="alert" className="mt-1 text-xs text-red-700">{error}</p><Button className="mt-4" variant="outline" onClick={() => setRefreshKey((value) => value + 1)}>Try again</Button></div>;
  if (!dashboard) return null;

  const summary = dashboard.summary;
  return <section aria-labelledby="dashboard-title" className="space-y-5">
    <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div><p className="mb-1 text-[10px] font-medium text-muted">Workspace overview</p><h1 id="dashboard-title" className="text-[24px] font-semibold tracking-[-.035em] text-ink">Monitoring dashboard</h1><p className="mt-1 text-xs text-muted">Live status and recorded activity across your websites.</p></div>
      <div className="flex flex-wrap items-center gap-2"><div role="group" aria-label="Dashboard date range" className="flex rounded-lg border border-line bg-white p-0.5">{ranges.map((item) => <button key={item.value} type="button" aria-pressed={range === item.value} onClick={() => { setRange(item.value); setPage(1); }} className={`rounded-md px-3 py-1.5 text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${range === item.value ? "bg-blue-600 font-semibold text-white hover:bg-blue-700" : "text-muted hover:bg-slate-100 hover:text-ink"}`}>{item.label}</button>)}</div><Button size="sm" variant="outline" onClick={() => setRefreshKey((value) => value + 1)} disabled={refreshing} aria-label="Refresh dashboard"><RefreshCw size={13} className={refreshing ? "animate-spin" : ""} />Refresh</Button><Button asChild size="sm"><Link href="/websites/new"><Plus size={14} />Add website</Link></Button></div>
    </header>
    {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-700">Dashboard refresh failed. Showing the last loaded data: {error}</p>}
    <section aria-label="Website and monitoring totals" className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
      <Metric title="Registered websites" value={summary.totalWebsites} hint={`${summary.activelyMonitoredWebsites} actively monitored`} icon={<Globe2 size={15} />} tone="teal" />
      <Metric title="Online websites" value={summary.onlineWebsites} hint={`${summary.offlineWebsites} offline · ${summary.unknownWebsites} unknown among active sites`} icon={<ArrowUpRight size={15} />} tone="green" />
      <Metric title="Open incidents" value={summary.openIncidents} hint="Open or acknowledged" icon={<AlertTriangle size={15} />} tone="red" />
      <Metric title="Pending visual changes" value={summary.pendingVisualChanges} hint="Waiting for review" icon={<Activity size={15} />} tone="amber" />
      <Metric title="Domains expiring soon" value={summary.domainsExpiringSoon} hint="Known expiry in the next 30 days" icon={<CalendarClock size={15} />} tone="amber" />
      <Metric title="SSL certificates expiring soon" value={summary.sslCertificatesExpiringSoon} hint="Known expiry in the next 30 days" icon={<ShieldCheck size={15} />} tone="indigo" />
      <Metric title="Average response time" value={summary.averageResponseTimeMs === null ? "—" : `${summary.averageResponseTimeMs} ms`} hint={`${ranges.find((item) => item.value === range)?.label}; maintenance excluded`} icon={<Timer size={15} />} tone="blue" />
      <Metric title="Overall uptime" value={summary.overallUptimePercent === null ? "—" : `${summary.overallUptimePercent.toFixed(2)}%`} hint={summary.uptimeSamples ? `${summary.uptimeSamples} recorded checks` : "No eligible check samples"} icon={<Waves size={15} />} tone="green" />
    </section>

    <section className="grid gap-3 xl:grid-cols-2" aria-label="Monitoring charts">
      <ChartCard title="Response time trend" subtitle="Average recorded HTTP response time per UTC bucket" empty={!dashboard.charts.responseTimeTrend.some((point) => point.responseTimeMs !== null)}>
        <ChartContainer label="Response time trend in milliseconds"><LineChart data={withLabels(dashboard.charts.responseTimeTrend)} margin={{ top: 10, right: 8, bottom: 0, left: -16 }}><CartesianGrid stroke="var(--ss-chart-grid)" vertical={false} /><XAxis dataKey="label" tickLine={false} axisLine={false} minTickGap={28} tick={{ fontSize: 9, fill: "var(--ss-chart-label)" }} /><YAxis tickLine={false} axisLine={false} width={48} tick={{ fontSize: 9, fill: "var(--ss-chart-label)" }} /><Tooltip contentStyle={ChartTooltipStyle()} formatter={(value) => [`${value ?? "—"} ms`, "Average response"]} /><Line type="monotone" dataKey="responseTimeMs" stroke="#2563eb" strokeWidth={2} dot={false} connectNulls={false} /></LineChart></ChartContainer>
      </ChartCard>
      <ChartCard title="Uptime history" subtitle="Successful checks divided by eligible HTTP checks; empty buckets stay unavailable" empty={!dashboard.charts.uptimeHistory.some((point) => point.uptimePercent !== null)}>
        <ChartContainer label="Sample-based uptime history percentage"><AreaChart data={withLabels(dashboard.charts.uptimeHistory)} margin={{ top: 10, right: 8, bottom: 0, left: -16 }}><CartesianGrid stroke="var(--ss-chart-grid)" vertical={false} /><XAxis dataKey="label" tickLine={false} axisLine={false} minTickGap={28} tick={{ fontSize: 9, fill: "var(--ss-chart-label)" }} /><YAxis domain={[0, 100]} tickFormatter={(value) => `${value}%`} tickLine={false} axisLine={false} width={48} tick={{ fontSize: 9, fill: "var(--ss-chart-label)" }} /><Tooltip contentStyle={ChartTooltipStyle()} formatter={(value, _name, item) => [value === null ? "No checks" : `${Number(value).toFixed(2)}% (${item.payload.samples} checks)`, "Uptime"]} /><Area type="stepAfter" dataKey="uptimePercent" stroke="#16a34a" fill="var(--ss-success-fill)" connectNulls={false} /></AreaChart></ChartContainer>
      </ChartCard>
      <ChartCard title="Visual change trend" subtitle="Mean detected pixel difference per UTC bucket" empty={!dashboard.charts.visualChangeTrend.some((point) => point.changePercent !== null)}>
        <ChartContainer label="Visual change percentage trend"><LineChart data={withLabels(dashboard.charts.visualChangeTrend)} margin={{ top: 10, right: 8, bottom: 0, left: -16 }}><CartesianGrid stroke="var(--ss-chart-grid)" vertical={false} /><XAxis dataKey="label" tickLine={false} axisLine={false} minTickGap={28} tick={{ fontSize: 9, fill: "var(--ss-chart-label)" }} /><YAxis tickFormatter={(value) => `${value}%`} tickLine={false} axisLine={false} width={48} tick={{ fontSize: 9, fill: "var(--ss-chart-label)" }} /><Tooltip contentStyle={ChartTooltipStyle()} formatter={(value) => [value === null ? "No comparison" : `${Number(value).toFixed(2)}%`, "Visual difference"]} /><Line type="monotone" dataKey="changePercent" stroke="#7c3aed" strokeWidth={2} dot={false} connectNulls={false} /></LineChart></ChartContainer>
      </ChartCard>
      <ChartCard title="Incident frequency" subtitle="New incident records detected in each UTC bucket" empty={!dashboard.charts.incidentFrequency.some((point) => point.incidentCount > 0)}>
        <ChartContainer label="Incident frequency bar chart"><BarChart data={withLabels(dashboard.charts.incidentFrequency)} margin={{ top: 10, right: 8, bottom: 0, left: -16 }}><CartesianGrid stroke="var(--ss-chart-grid)" vertical={false} /><XAxis dataKey="label" tickLine={false} axisLine={false} minTickGap={28} tick={{ fontSize: 9, fill: "var(--ss-chart-label)" }} /><YAxis allowDecimals={false} tickLine={false} axisLine={false} width={36} tick={{ fontSize: 9, fill: "var(--ss-chart-label)" }} /><Tooltip contentStyle={ChartTooltipStyle()} /><Bar dataKey="incidentCount" name="Incidents" fill="#ef4444" radius={[4, 4, 0, 0]} /></BarChart></ChartContainer>
      </ChartCard>
      <ChartCard title="Expiration overview" subtitle="Current known domain and TLS expiry horizons" empty={!dashboard.charts.expirationOverview.some((item) => item.domains + item.sslCertificates > 0)}>
        <ChartContainer label="Domain and SSL expiration overview"><BarChart data={dashboard.charts.expirationOverview} margin={{ top: 10, right: 8, bottom: 0, left: -16 }}><CartesianGrid stroke="var(--ss-chart-grid)" vertical={false} /><XAxis dataKey="bucket" tickLine={false} axisLine={false} tick={{ fontSize: 8, fill: "var(--ss-chart-label)" }} /><YAxis allowDecimals={false} tickLine={false} axisLine={false} width={36} tick={{ fontSize: 9, fill: "var(--ss-chart-label)" }} /><Tooltip contentStyle={ChartTooltipStyle()} /><Bar dataKey="domains" name="Domains" fill="#f59e0b" radius={[4, 4, 0, 0]} /><Bar dataKey="sslCertificates" name="SSL certificates" fill="#6366f1" radius={[4, 4, 0, 0]} /></BarChart></ChartContainer>
      </ChartCard>
    </section>

    <section className="overflow-hidden rounded-xl border border-line bg-white shadow-soft" aria-labelledby="website-overview-title">
      <div className="flex flex-col gap-3 border-b border-line px-4 py-3 sm:flex-row sm:items-center sm:justify-between"><div><h2 id="website-overview-title" className="text-xs font-semibold text-ink">Website overview</h2><p className="mt-0.5 text-[10px] text-muted">Status is based on the latest non-maintenance HTTP result; missing results remain unknown.</p></div><div className="flex flex-col gap-2 sm:flex-row"><label className="relative"><span className="sr-only">Search websites</span><Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted" /><input value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} placeholder="Search websites" className="h-9 w-full rounded-lg border border-line pl-8 pr-3 text-[11px] outline-none focus:border-teal sm:w-52" /></label><label><span className="sr-only">Filter websites by status</span><select value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }} className="h-9 w-full rounded-lg border border-line bg-white px-2 text-[11px] sm:w-36"><option value="">All statuses</option><option value="UP">Online</option><option value="DOWN">Offline</option><option value="UNKNOWN">Unknown</option><option value="PAUSED">Paused</option><option value="ARCHIVED">Archived</option></select></label></div></div>
      {!websites?.websites.length ? <div className="px-5 py-12 text-center"><Globe2 size={22} className="mx-auto text-slate-300" /><h3 className="mt-2 text-xs font-semibold text-ink">{websites?.total ? "No websites match these filters" : "No websites registered"}</h3><p className="mt-1 text-[10px] text-muted">{websites?.total ? "Try a different search or status filter." : "Register an authorized website to start collecting real monitoring data."}</p>{!websites?.total && <Button asChild size="sm" className="mt-3"><Link href="/websites/new"><Plus size={13} />Add website</Link></Button>}</div> : <div className="overflow-x-auto"><table className="w-full min-w-[1120px] text-left text-[10px]"><thead className="bg-slate-50 text-muted"><tr>{[
        ["name", "Website"], ["status", "Status"], ["uptime", "Uptime"], ["responseTime", "Response"], ["visualChange", "Visual change"], ["domainExpiry", "Domain expiry"], ["sslExpiry", "SSL expiry"], ["lastCheck", "Last check"], ["nextCheck", "Next check"],
      ].map(([key, label]) => <th key={key} className="px-3 py-2 font-medium"><button type="button" onClick={() => sort(key as SortBy)} className="inline-flex items-center gap-1 hover:text-ink">{label}{sortBy === key ? sortOrder === "asc" ? "↑" : "↓" : ""}</button></th>)}<th className="px-3 py-2 font-medium">Actions</th></tr></thead><tbody className="divide-y divide-line">{websites.websites.map((site) => <WebsiteRow key={site.id} site={site} />)}</tbody></table></div>}
      {websites && websites.pageCount > 0 && <footer className="flex items-center justify-between border-t border-line px-4 py-3"><p className="text-[10px] text-muted">{websites.total} website{websites.total === 1 ? "" : "s"} · Page {websites.page} of {websites.pageCount}</p><div className="flex gap-2"><Button size="sm" variant="outline" disabled={page <= 1 || refreshing} onClick={() => setPage((value) => value - 1)}>Previous</Button><Button size="sm" variant="outline" disabled={page >= websites.pageCount || refreshing} onClick={() => setPage((value) => value + 1)}>Next</Button></div></footer>}
    </section>
    <RecentActivity activity={dashboard.activity} />
    <p className="text-[9px] leading-4 text-muted">Availability totals cover active websites; paused and archived sites appear separately in the table. Uptime is calculated from recorded checks; no samples means unavailable, not 0%. Maintenance checks are excluded, while missed or missing checks do not count as failures. Updated {new Date(dashboard.generatedAt).toLocaleTimeString()}.</p>
  </section>;
}

function Metric({ title, value, hint, icon, tone }: { title: string; value: string | number; hint: string; icon: React.ReactNode; tone: string }) {
  const tones: Record<string, string> = { teal: "bg-teal/10 text-teal", green: "bg-emerald-50 text-emerald-700", red: "bg-rose-50 text-rose-700", amber: "bg-amber-50 text-amber-700", indigo: "bg-indigo-50 text-indigo-700", blue: "bg-sky-50 text-sky-700" };
  return <article className="rounded-xl border border-line bg-white p-3 shadow-soft"><div className="flex items-center justify-between gap-2"><h2 className="text-[10px] font-medium text-muted">{title}</h2><span className={`flex h-7 w-7 items-center justify-center rounded-lg ${tones[tone]}`}>{icon}</span></div><p className="mt-2 text-xl font-semibold tracking-tight text-ink">{value}</p><p className="mt-1 truncate text-[9px] text-muted">{hint}</p></article>;
}

function ChartCard({ title, subtitle, empty, children }: { title: string; subtitle: string; empty: boolean; children: React.ReactNode }) {
  return <article className="rounded-xl border border-line bg-white p-3 shadow-soft sm:p-4"><h2 className="text-xs font-semibold text-ink">{title}</h2><p className="mt-1 text-[9px] text-muted">{subtitle}</p>{empty ? <div className="flex h-40 flex-col items-center justify-center text-center sm:h-44 lg:h-56"><Activity size={20} className="text-slate-300" /><p className="mt-2 text-[10px] font-medium text-ink">No measurements in this range</p><p className="mt-1 max-w-xs text-[9px] text-muted">A chart appears when real monitoring results are recorded.</p></div> : <div className="mt-2">{children}</div>}</article>;
}

function WebsiteRow({ site }: { site: WebsiteOverviewRecord }) {
  const statusStyles: Record<string, string> = { UP: "bg-emerald-50 text-emerald-700", DOWN: "bg-rose-50 text-rose-700", UNKNOWN: "bg-slate-100 text-slate-600", PAUSED: "bg-amber-50 text-amber-800", ARCHIVED: "bg-slate-100 text-slate-500" };
  return <tr className="align-middle"><td className="max-w-64 px-3 py-2.5"><Link href={`/websites/${site.id}`} className="block truncate font-semibold text-ink hover:text-teal">{site.name}</Link><span className="mt-0.5 block truncate text-[9px] text-muted">{site.rootUrl}</span></td><td className="px-3 py-2.5"><span aria-label={`Website status ${site.currentStatus}`} className={`rounded-full px-2 py-1 text-[9px] font-semibold ${statusStyles[site.currentStatus] ?? statusStyles.UNKNOWN}`}>{site.currentStatus}</span></td><td className="px-3 py-2.5">{site.uptimePercent === null ? "—" : `${site.uptimePercent.toFixed(2)}%`}</td><td className="px-3 py-2.5">{site.latestResponseTimeMs === null ? "—" : `${site.latestResponseTimeMs} ms`}</td><td className="px-3 py-2.5">{site.latestVisualChangePercent === null ? "—" : `${site.latestVisualChangePercent.toFixed(2)}%`}</td><td className="px-3 py-2.5">{dateOnly(site.domainExpiresAt)}</td><td className="px-3 py-2.5">{dateOnly(site.sslExpiresAt)}</td><td className="px-3 py-2.5">{dateTime(site.lastCheckAt)}</td><td className="px-3 py-2.5">{dateTime(site.nextScheduledAt)}</td><td className="px-3 py-2.5"><div className="flex gap-1"><Button asChild size="sm" variant="outline"><Link href={`/websites/${site.id}`}>Open</Link></Button><Button asChild size="sm" variant="ghost"><Link href={`/websites/${site.id}/settings`}>Settings</Link></Button></div></td></tr>;
}

function RecentActivity({ activity }: { activity: DashboardResponse["activity"] }) {
  const groups = [
    { title: "Visual changes", href: (id: string) => `/comparisons/${id}`, rows: activity.visualChanges.map((row) => ({ id: row.id, title: `${row.website.name} · ${row.websitePage.name}`, detail: `${row.changePercentage === null ? "No percentage" : `${row.changePercentage.toFixed(2)}% difference`} · ${row.reviewStatus}`, at: row.completedAt })) },
    { title: "Recent incidents", href: (id: string) => `/incidents/${id}`, rows: activity.incidents.map((row) => ({ id: row.id, title: `${row.website.name} · ${row.title}`, detail: `${row.severity} · ${row.status}`, at: row.lastDetectedAt })) },
    { title: "Website recoveries", href: (id: string) => `/incidents/${id}`, rows: activity.recoveries.map((row) => ({ id: row.incident.id, title: row.incident.website.name, detail: row.summary, at: row.createdAt })) },
    { title: "Pending baseline approvals", href: () => "/baselines", rows: activity.pendingBaselines.map((row) => ({ id: row.id, title: `${row.website.name} · ${row.page.name}`, detail: `Version ${row.version} · ${row.viewport}`, at: row.createdAt })) },
    { title: "Upcoming expirations", href: (id: string) => `/websites/${id}`, rows: activity.upcomingExpirations.map((row) => ({ id: `${row.kind}:${row.website.id}`, title: `${row.website.name} · ${row.kind === "SSL" ? "SSL certificate" : "Domain"}`, detail: `${row.daysRemaining} day${row.daysRemaining === 1 ? "" : "s"} remaining`, at: row.expiresAt, websiteId: row.website.id })) },
    { title: "Monitoring failures", href: () => "/history", rows: activity.monitoringFailures.map((row) => ({ id: row.id, title: `${row.website.name}${row.websitePage ? ` · ${row.websitePage.name}` : ""}`, detail: `${row.type} · ${row.errorCode ?? row.status}`, at: row.scheduledFor })) },
  ];
  return <section aria-labelledby="recent-activity-title"><div className="mb-2 flex items-end justify-between"><div><h2 id="recent-activity-title" className="text-sm font-semibold text-ink">Recent activity</h2><p className="mt-0.5 text-[10px] text-muted">Latest database records from monitoring and review workflows</p></div><Link href="/history" className="text-[10px] font-semibold text-teal hover:underline">Monitoring history</Link></div><div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{groups.map((group) => <article key={group.title} className="rounded-xl border border-line bg-white p-3 shadow-soft"><h3 className="text-[11px] font-semibold text-ink">{group.title}</h3>{group.rows.length ? <ul className="mt-2 divide-y divide-line">{group.rows.map((row) => { const href = "websiteId" in row ? `/websites/${row.websiteId}` : group.href(row.id); return <li key={row.id} className="py-2 first:pt-0 last:pb-0"><Link href={href} className="block"><span className="block truncate text-[10px] font-medium text-ink hover:text-teal">{row.title}</span><span className="mt-0.5 block truncate text-[9px] text-muted">{row.detail}</span><time className="mt-1 block text-[9px] text-slate-400">{dateTime(row.at)}</time></Link></li>; })}</ul> : <p className="mt-2 rounded-md bg-slate-50 px-2 py-3 text-center text-[9px] text-muted">No records</p>}</article>)}</div></section>;
}

function DashboardSkeleton() { return <div aria-label="Loading dashboard" className="space-y-5"><div className="h-12 animate-pulse rounded-lg bg-slate-100" /><div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">{Array.from({ length: 8 }, (_, index) => <div key={index} className="h-24 animate-pulse rounded-xl border border-line bg-white" />)}</div><div className="grid gap-3 xl:grid-cols-2">{Array.from({ length: 5 }, (_, index) => <div key={index} className="h-72 animate-pulse rounded-xl border border-line bg-white" />)}</div><div className="h-60 animate-pulse rounded-xl border border-line bg-white" /></div>; }

function withLabels<T extends { at: string }>(rows: T[]) { return rows.map((row) => ({ ...row, label: new Date(row.at).toLocaleDateString(undefined, { month: "short", day: "numeric", ...(rows.length <= 25 ? { hour: "numeric" as const } : {}) }) })); }
function dateOnly(value: string | null): string { return value ? new Date(value).toLocaleDateString() : "—"; }
function dateTime(value: string | null): string { return value ? new Date(value).toLocaleString() : "—"; }
