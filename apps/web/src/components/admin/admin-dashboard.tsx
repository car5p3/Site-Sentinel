"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Activity, Database, HardDrive, RefreshCw, Search, ShieldAlert, Users, Globe2, Bell, Clock3, RotateCw } from "lucide-react";
import { WebsiteRequestError, websiteRequest } from "@/lib/websites.client";

type TabKey = "overview" | "users" | "websites" | "queues" | "storage" | "audit";
type AdminUser = {
  id: string; displayName: string; email: string; role: "USER" | "ADMIN"; createdAt: string; disabledAt: string | null;
  maxWebsites: number; maxPagesPerWebsite: number; maxActiveSchedules: number;
  statistics: { activeSessions: number; websitesCreated: number; monitoringJobsRequested: number };
};
type AdminWebsite = {
  id: string; name: string; rootUrl: string; normalizedHost: string; status: "ACTIVE" | "PAUSED" | "ARCHIVED";
  authorizationAcknowledgedAt: string | null; createdAt: string; storageQuotaBytes: string; workspace: { name: string };
  createdBy: { displayName: string; email: string } | null; _count: { pages: number; monitoringSchedules: number };
  usage: { screenshotCount: number; storageUsedBytes: string; jobsLast30Days: number; attemptsLast30Days: number };
};
type DashboardData = {
  generatedAt: string;
  summary: { totalUsers: number; activeUsers: number; registeredWebsites: number; activelyMonitoredWebsites: number; activeMonitoringConfigurations: number; completedMonitoringJobs: number; failedMonitoringJobs: number; executedMonitoringJobs: number; retryAttemptsOnFailedJobs: number; openIncidents: number; screenshotCount: number; storageUsedBytes: string; baselineScreenshotCount: number; baselineStorageBytes: string };
  dependencies: { database: string; redis: string; worker: string; workers: Array<{ workerId: string; heartbeatAt: string; queues: string[] }>; browser: string };
  queues: Array<{ name: string; status: string; counts: { waiting: number; active: number; delayed: number; completed: number; failed: number; waitingChildren: number } | null }>;
  storage: { byWebsite: Array<{ website: { id: string; name: string } | null; owner: { id: string; email: string; displayName: string } | null; screenshotCount: number; storageUsedBytes: string }>; byUser: Array<{ user: { id: string; email: string; displayName: string } | null; screenshotCount: number; storageUsedBytes: string }>; retention: Record<string, number>; cleanupHistory: Array<{ id: string; status: string; scheduledFor: string; finishedAt: string | null; durationMs: number | null; recordsProcessed: number; storageReclaimedBytes: string; errorCode: string | null; errorSummary: string | null }> };
};
type FailedJob = { id: string; type: string; queueName: string; scheduledFor: string; finishedAt: string | null; attemptCount: number; maxAttempts: number; errorCode: string | null; errorSummary: string | null; website: { id: string; name: string; status: string }; websitePage: { name: string; enabled: boolean } | null };
type FailedDelivery = { id: string; eventType: string; status: string; attemptCount: number; manualRetryCount: number; errorCode: string | null; responseCode: number | null; createdAt: string; updatedAt: string; notificationChannel: { id: string; name: string; provider: string; enabled: boolean } | null; website: { id: string; name: string } | null };
type AuditRow = { id: string; action: string; targetType: string | null; targetId: string | null; createdAt: string; actor: { displayName: string; email: string } | null; workspace: { name: string } | null };

const tabs: Array<{ id: TabKey; label: string }> = [
  { id: "overview", label: "Overview" }, { id: "users", label: "Users" }, { id: "websites", label: "Websites" },
  { id: "queues", label: "Queues" }, { id: "storage", label: "Storage" }, { id: "audit", label: "Audit logs" },
];

export function AdminDashboard() {
  const [tab, setTab] = useState<TabKey>("overview");
  const [dashboard, setDashboard] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [sectionLoading, setSectionLoading] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [userPage, setUserPage] = useState(1);
  const [userPageCount, setUserPageCount] = useState(0);
  const [userSearchInput, setUserSearchInput] = useState("");
  const [userSearch, setUserSearch] = useState("");
  const [editingUser, setEditingUser] = useState<AdminUser | null>(null);
  const [websites, setWebsites] = useState<AdminWebsite[]>([]);
  const [websitePage, setWebsitePage] = useState(1);
  const [websitePageCount, setWebsitePageCount] = useState(0);
  const [websiteSearchInput, setWebsiteSearchInput] = useState("");
  const [websiteSearch, setWebsiteSearch] = useState("");
  const [editingWebsite, setEditingWebsite] = useState<AdminWebsite | null>(null);
  const [jobs, setJobs] = useState<FailedJob[]>([]);
  const [jobPage, setJobPage] = useState(1);
  const [jobPageCount, setJobPageCount] = useState(0);
  const [jobSearchInput, setJobSearchInput] = useState("");
  const [jobSearch, setJobSearch] = useState("");
  const [deliveries, setDeliveries] = useState<FailedDelivery[]>([]);
  const [deliveryPage, setDeliveryPage] = useState(1);
  const [deliveryPageCount, setDeliveryPageCount] = useState(0);
  const [deliverySearchInput, setDeliverySearchInput] = useState("");
  const [deliverySearch, setDeliverySearch] = useState("");
  const [audit, setAudit] = useState<AuditRow[]>([]);
  const [auditPage, setAuditPage] = useState(1);
  const [auditPageCount, setAuditPageCount] = useState(0);
  const [auditSearchInput, setAuditSearchInput] = useState("");
  const [auditSearch, setAuditSearch] = useState("");

  const loadDashboard = useCallback(async (manual = false) => {
    if (manual) setRefreshing(true);
    try {
      const data = await websiteRequest<DashboardData>("/admin/dashboard");
      setDashboard(data);
      setError("");
    } catch (cause) { setError(errorMessage(cause)); }
    finally { setLoading(false); setRefreshing(false); }
  }, []);

  const loadUsers = useCallback(async () => {
    setSectionLoading(true);
    try {
      const result = await websiteRequest<{ users: AdminUser[]; pageCount: number }>(`/admin/users?page=${userPage}&pageSize=20&search=${encodeURIComponent(userSearch)}`);
      setUsers(result.users); setUserPageCount(result.pageCount); setError("");
    } catch (cause) { setError(errorMessage(cause)); }
    finally { setSectionLoading(false); }
  }, [userPage, userSearch]);

  const loadWebsites = useCallback(async () => {
    setSectionLoading(true);
    try {
      const result = await websiteRequest<{ websites: AdminWebsite[]; pageCount: number }>(`/admin/websites?page=${websitePage}&pageSize=20&search=${encodeURIComponent(websiteSearch)}`);
      setWebsites(result.websites); setWebsitePageCount(result.pageCount); setError("");
    } catch (cause) { setError(errorMessage(cause)); }
    finally { setSectionLoading(false); }
  }, [websitePage, websiteSearch]);

  const loadJobs = useCallback(async () => {
    setSectionLoading(true);
    try {
      const result = await websiteRequest<{ jobs: FailedJob[]; pageCount: number }>(`/admin/jobs/failed?page=${jobPage}&pageSize=20&search=${encodeURIComponent(jobSearch)}`);
      setJobs(result.jobs); setJobPageCount(result.pageCount); setError("");
    } catch (cause) { setError(errorMessage(cause)); }
    finally { setSectionLoading(false); }
  }, [jobPage, jobSearch]);

  const loadFailedDeliveries = useCallback(async () => {
    setSectionLoading(true);
    try {
      const result = await websiteRequest<{ deliveries: FailedDelivery[]; pageCount: number }>(`/admin/notification-deliveries/failed?page=${deliveryPage}&pageSize=20&search=${encodeURIComponent(deliverySearch)}`);
      setDeliveries(result.deliveries); setDeliveryPageCount(result.pageCount); setError("");
    } catch (cause) { setError(errorMessage(cause)); }
    finally { setSectionLoading(false); }
  }, [deliveryPage, deliverySearch]);

  const loadAudit = useCallback(async () => {
    setSectionLoading(true);
    try {
      const result = await websiteRequest<{ logs: AuditRow[]; pageCount: number }>(`/admin/audit-logs?page=${auditPage}&pageSize=25&search=${encodeURIComponent(auditSearch)}`);
      setAudit(result.logs); setAuditPageCount(result.pageCount); setError("");
    } catch (cause) { setError(errorMessage(cause)); }
    finally { setSectionLoading(false); }
  }, [auditPage, auditSearch]);

  useEffect(() => { const timer = window.setTimeout(() => { void loadDashboard(); }, 0); return () => window.clearTimeout(timer); }, [loadDashboard]);
  useEffect(() => { const timer = setInterval(() => { void loadDashboard(true); }, 60_000); return () => clearInterval(timer); }, [loadDashboard]);
  useEffect(() => { if (tab !== "users") return; const timer = window.setTimeout(() => { void loadUsers(); }, 0); return () => window.clearTimeout(timer); }, [tab, loadUsers]);
  useEffect(() => { if (tab !== "websites") return; const timer = window.setTimeout(() => { void loadWebsites(); }, 0); return () => window.clearTimeout(timer); }, [tab, loadWebsites]);
  useEffect(() => { if (tab !== "queues") return; const timer = window.setTimeout(() => { void loadJobs(); void loadFailedDeliveries(); }, 0); return () => window.clearTimeout(timer); }, [tab, loadJobs, loadFailedDeliveries]);
  useEffect(() => { if (tab !== "audit") return; const timer = window.setTimeout(() => { void loadAudit(); }, 0); return () => window.clearTimeout(timer); }, [tab, loadAudit]);

  async function runAction(id: string, action: () => Promise<unknown>, refresh: () => Promise<void>) {
    setBusy(id); setError("");
    try { await action(); await refresh(); void loadDashboard(true); }
    catch (cause) { setError(errorMessage(cause)); }
    finally { setBusy(""); }
  }

  async function saveUserLimits(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editingUser) return;
    const form = new FormData(event.currentTarget);
    const body = { maxWebsites: Number(form.get("maxWebsites")), maxPagesPerWebsite: Number(form.get("maxPagesPerWebsite")), maxActiveSchedules: Number(form.get("maxActiveSchedules")) };
    await runAction(`limits:${editingUser.id}`, () => websiteRequest(`/admin/users/${editingUser.id}/limits`, "PATCH", body), async () => { await loadUsers(); setEditingUser(null); });
  }

  async function saveWebsiteLimit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editingWebsite) return;
    const form = new FormData(event.currentTarget);
    const storageQuotaBytes = String(form.get("storageQuotaBytes") ?? "");
    await runAction(`website-limit:${editingWebsite.id}`, () => websiteRequest(`/admin/websites/${editingWebsite.id}/limits`, "PATCH", { storageQuotaBytes }), async () => { await loadWebsites(); setEditingWebsite(null); });
  }

  function searchForm(label: string, value: string, setValue: (value: string) => void, submit: (event: FormEvent<HTMLFormElement>) => void) {
    return <form onSubmit={submit} className="flex gap-2" role="search"><label className="sr-only" htmlFor={`${label}-search`}>Search {label}</label><div className="flex min-w-0 flex-1 items-center gap-2 rounded-lg border border-line bg-white px-3"><Search size={14} className="shrink-0 text-muted" /><input id={`${label}-search`} value={value} onChange={(event) => setValue(event.target.value)} placeholder={`Search ${label.toLowerCase()}…`} className="h-9 min-w-0 flex-1 bg-transparent text-xs outline-none" /></div><button className="rounded-lg border border-line bg-white px-3 text-xs font-medium hover:bg-slate-50">Search</button></form>;
  }

  return <div className="space-y-5">
    <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div><p className="mb-1 text-[11px] font-medium text-muted">Platform operations</p><h1 className="text-[25px] font-semibold tracking-[-.04em] text-ink">Administration</h1><p className="mt-1 text-[13px] text-muted">Users, authorized monitoring, queues, storage and audit activity.</p></div>
      <button type="button" onClick={() => { void loadDashboard(true); if (tab === "users") void loadUsers(); if (tab === "websites") void loadWebsites(); if (tab === "queues") { void loadJobs(); void loadFailedDeliveries(); } if (tab === "audit") void loadAudit(); }} disabled={refreshing} className="inline-flex h-9 items-center justify-center gap-2 rounded-lg border border-line bg-white px-3 text-xs font-medium text-ink hover:bg-slate-50 disabled:opacity-60"><RefreshCw size={14} className={refreshing ? "animate-spin" : ""} />Refresh</button>
    </div>
    {error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{error}</div>}
    <div className="flex gap-1 overflow-x-auto border-b border-line" role="tablist" aria-label="Administration sections">{tabs.map((item) => <button key={item.id} type="button" role="tab" aria-selected={tab === item.id} onClick={() => setTab(item.id)} className={`whitespace-nowrap border-b-2 px-3 py-2.5 text-xs font-medium ${tab === item.id ? "border-teal text-teal" : "border-transparent text-muted hover:text-ink"}`}>{item.label}</button>)}</div>

    {tab === "overview" && <Overview dashboard={dashboard} loading={loading} onOpen={setTab} />}
    {tab === "users" && <section className="space-y-4" aria-label="User management">
      {searchForm("Users", userSearchInput, setUserSearchInput, (event) => { event.preventDefault(); setUserPage(1); setUserSearch(userSearchInput.trim()); })}
      {sectionLoading && <p role="status" className="text-[11px] text-muted">Loading user accounts…</p>}
      <div className="overflow-hidden rounded-xl border border-line bg-white shadow-soft"><div className="overflow-x-auto"><table className="w-full min-w-[1000px] text-left text-xs"><thead className="bg-slate-50 text-[10px] uppercase tracking-wide text-muted"><tr>{["Account", "Role", "Status", "Stats", "Limits", "Actions"].map((title) => <th key={title} className="px-4 py-3 font-semibold">{title}</th>)}</tr></thead><tbody className="divide-y divide-line">{users.map((user) => <tr key={user.id} className="align-top"><td className="px-4 py-3"><p className="font-semibold text-ink">{user.displayName}</p><p className="mt-0.5 text-muted">{user.email}</p><p className="mt-1 text-[10px] text-slate-400">Joined {shortDate(user.createdAt)}</p></td><td className="px-4 py-3"><select aria-label={`Role for ${user.email}`} value={user.role} disabled={busy === `role:${user.id}`} onChange={(event) => { const role = event.target.value as "USER" | "ADMIN"; if (role !== user.role && window.confirm(`Change ${user.email} to ${role}?`)) void runAction(`role:${user.id}`, () => websiteRequest(`/admin/users/${user.id}/role`, "PATCH", { role }), loadUsers); }} className="rounded border border-line bg-white px-2 py-1.5 text-[11px]"><option value="USER">USER</option><option value="ADMIN">ADMIN</option></select></td><td className="px-4 py-3"><StatusBadge value={user.disabledAt ? "Suspended" : "Active"} /></td><td className="px-4 py-3 leading-5 text-muted">{user.statistics.websitesCreated} websites<br />{user.statistics.monitoringJobsRequested} jobs<br />{user.statistics.activeSessions} active sessions</td><td className="px-4 py-3 leading-5 text-muted">{user.maxWebsites} websites<br />{user.maxPagesPerWebsite} pages/site<br />{user.maxActiveSchedules} schedules</td><td className="px-4 py-3"><div className="flex flex-wrap gap-1.5"><button type="button" onClick={() => setEditingUser(user)} className="rounded border border-line px-2 py-1.5 text-[10px] hover:bg-slate-50">Limits</button><button type="button" disabled={busy === `status:${user.id}`} onClick={() => { const suspended = !user.disabledAt; if (window.confirm(`${suspended ? "Suspend" : "Reactivate"} ${user.email}?${suspended ? " This revokes all active sessions." : ""}`)) void runAction(`status:${user.id}`, () => websiteRequest(`/admin/users/${user.id}/status`, "PATCH", { suspended }), loadUsers); }} className="rounded border border-line px-2 py-1.5 text-[10px] hover:bg-slate-50 disabled:opacity-50">{user.disabledAt ? "Reactivate" : "Suspend"}</button><button type="button" disabled={busy === `sessions:${user.id}`} onClick={() => { if (window.confirm(`Revoke all active sessions for ${user.email}?`)) void runAction(`sessions:${user.id}`, () => websiteRequest(`/admin/users/${user.id}/revoke-sessions`, "POST"), loadUsers); }} className="rounded border border-line px-2 py-1.5 text-[10px] hover:bg-slate-50 disabled:opacity-50">Revoke sessions</button></div></td></tr>)}</tbody></table></div>{!users.length && !sectionLoading && <Empty text="No users match this search." />}</div>
      {editingUser && <form onSubmit={saveUserLimits} className="grid gap-3 rounded-xl border border-line bg-white p-4 sm:grid-cols-4"><div className="sm:col-span-4"><h2 className="text-sm font-semibold">Monitoring limits · {editingUser.email}</h2><p className="mt-1 text-[11px] text-muted">Limits are checked when a user registers websites and configures monitoring.</p></div><NumberField label="Websites" name="maxWebsites" initial={editingUser.maxWebsites} min={1} max={10000} /><NumberField label="Pages per website" name="maxPagesPerWebsite" initial={editingUser.maxPagesPerWebsite} min={1} max={1000} /><NumberField label="Active schedules" name="maxActiveSchedules" initial={editingUser.maxActiveSchedules} min={1} max={100000} /><div className="flex items-end gap-2"><button disabled={busy === `limits:${editingUser.id}`} className="h-9 rounded-lg bg-blue-600 px-3 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50">Save limits</button><button type="button" onClick={() => setEditingUser(null)} className="h-9 rounded-lg border border-line px-3 text-xs">Cancel</button></div></form>}
      <Pager page={userPage} pages={userPageCount} onChange={setUserPage} />
    </section>}

    {tab === "websites" && <section className="space-y-4" aria-label="Website management">
      {searchForm("Websites", websiteSearchInput, setWebsiteSearchInput, (event) => { event.preventDefault(); setWebsitePage(1); setWebsiteSearch(websiteSearchInput.trim()); })}
      {sectionLoading && <p role="status" className="text-[11px] text-muted">Loading website records…</p>}
      <div className="overflow-hidden rounded-xl border border-line bg-white shadow-soft"><div className="overflow-x-auto"><table className="w-full min-w-[1000px] text-left text-xs"><thead className="bg-slate-50 text-[10px] uppercase tracking-wide text-muted"><tr>{["Website", "Owner", "Monitoring", "Resources", "Actions"].map((title) => <th key={title} className="px-4 py-3 font-semibold">{title}</th>)}</tr></thead><tbody className="divide-y divide-line">{websites.map((website) => <tr key={website.id}><td className="px-4 py-3"><p className="font-semibold text-ink">{website.name}</p><p className="mt-0.5 max-w-sm truncate text-muted" title={website.rootUrl}>{website.rootUrl}</p><p className="mt-1 text-[10px] text-slate-400">{website.workspace.name} · {website._count.pages} pages · {website._count.monitoringSchedules} enabled schedules</p>{!website.authorizationAcknowledgedAt && <p className="mt-1 text-[10px] text-amber-700">Authorization acknowledgement missing</p>}</td><td className="px-4 py-3">{website.createdBy ? <><p>{website.createdBy.displayName}</p><p className="text-muted">{website.createdBy.email}</p></> : <span className="text-muted">Unattributed</span>}</td><td className="px-4 py-3"><StatusBadge value={website.status} /></td><td className="px-4 py-3 leading-5 text-muted">{website.usage.screenshotCount} screenshots<br />{formatBytes(website.usage.storageUsedBytes)} / {formatBytes(website.storageQuotaBytes)}<br />{website.usage.jobsLast30Days} jobs / 30d</td><td className="px-4 py-3"><div className="flex gap-1.5"><button type="button" disabled={website.status === "ARCHIVED"} onClick={() => { const suspended = website.status === "ACTIVE"; if (window.confirm(`${suspended ? "Suspend" : "Resume"} monitoring for ${website.name}?`)) void runAction(`website:${website.id}`, () => websiteRequest(`/admin/websites/${website.id}/status`, "PATCH", { suspended }), loadWebsites); }} className="rounded border border-line px-2 py-1.5 text-[10px] hover:bg-slate-50">{website.status === "ARCHIVED" ? "Archived" : website.status === "ACTIVE" ? "Suspend monitoring" : "Resume monitoring"}</button><button type="button" onClick={() => setEditingWebsite(website)} className="rounded border border-line px-2 py-1.5 text-[10px] hover:bg-slate-50">Storage limit</button></div></td></tr>)}</tbody></table></div>{!websites.length && !sectionLoading && <Empty text="No websites match this search." />}</div>
      {editingWebsite && <form onSubmit={saveWebsiteLimit} className="flex flex-col gap-3 rounded-xl border border-line bg-white p-4 sm:flex-row sm:items-end"><div className="flex-1"><label htmlFor="website-quota" className="mb-1 block text-xs font-medium">Storage quota · {editingWebsite.name}</label><input id="website-quota" name="storageQuotaBytes" type="number" min="10485760" max="549755813888" step="1" defaultValue={editingWebsite.storageQuotaBytes} required className="h-9 w-full rounded-lg border border-line px-3 text-xs" /><p className="mt-1 text-[10px] text-muted">Enter bytes (10 MiB to 512 GiB).</p></div><button disabled={busy === `website-limit:${editingWebsite.id}`} className="h-9 rounded-lg bg-blue-600 px-3 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50">Save quota</button><button type="button" onClick={() => setEditingWebsite(null)} className="h-9 rounded-lg border border-line px-3 text-xs">Cancel</button></form>}
      <Pager page={websitePage} pages={websitePageCount} onChange={setWebsitePage} />
    </section>}

    {tab === "queues" && <section className="space-y-4" aria-label="Queue management">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{dashboard?.queues.map((queue) => <div key={queue.name} className="rounded-xl border border-line bg-white p-4"><div className="flex items-center justify-between"><h2 className="text-xs font-semibold text-ink">{queue.name}</h2><StatusBadge value={queue.status} /></div>{queue.counts ? <div className="mt-3 grid grid-cols-3 gap-2 text-center">{[["Waiting", queue.counts.waiting], ["Active", queue.counts.active], ["Delayed", queue.counts.delayed], ["Done", queue.counts.completed], ["Failed", queue.counts.failed], ["Children", queue.counts.waitingChildren]].map(([label, value]) => <div key={String(label)} className="rounded-md bg-slate-50 py-2"><p className="text-sm font-semibold">{value}</p><p className="text-[9px] text-muted">{label}</p></div>)}</div> : <p className="mt-3 text-xs text-red-700">Redis queue state unavailable.</p>}</div>)}</div>
      <div className="flex items-end justify-between gap-3"><div><h2 className="text-sm font-semibold">Failed monitoring jobs</h2><p className="mt-1 text-[11px] text-muted">Retries are limited to eligible, authorized monitoring jobs.</p></div></div>
      {searchForm("Failed jobs", jobSearchInput, setJobSearchInput, (event) => { event.preventDefault(); setJobPage(1); setJobSearch(jobSearchInput.trim()); })}
      {sectionLoading && <p role="status" className="text-[11px] text-muted">Loading failed jobs…</p>}
      <div className="overflow-hidden rounded-xl border border-line bg-white"><div className="overflow-x-auto"><table className="w-full min-w-[850px] text-left text-xs"><thead className="bg-slate-50 text-[10px] uppercase tracking-wide text-muted"><tr>{["Job", "Website", "Failed", "Attempts", "Failure", "Action"].map((title) => <th key={title} className="px-4 py-3 font-semibold">{title}</th>)}</tr></thead><tbody className="divide-y divide-line">{jobs.map((job) => <tr key={job.id}><td className="px-4 py-3"><p className="font-semibold">{job.type}</p><p className="text-[10px] text-muted">{job.queueName}</p></td><td className="px-4 py-3">{job.website.name}{job.websitePage && <p className="max-w-xs truncate text-[10px] text-muted">{job.websitePage.name}</p>}</td><td className="px-4 py-3 text-muted">{shortDate(job.finishedAt ?? job.scheduledFor)}</td><td className="px-4 py-3 text-muted">{job.attemptCount} / {job.maxAttempts}</td><td className="max-w-xs px-4 py-3"><p className="font-medium text-red-700">{job.errorCode ?? "Failed"}</p><p className="text-[10px] text-muted">{job.errorSummary ?? "No failure details recorded."}</p></td><td className="px-4 py-3"><button type="button" disabled={busy === `retry:${job.id}`} onClick={() => { if (window.confirm(`Create a new retry for this ${job.type.toLowerCase()} job?`)) void runAction(`retry:${job.id}`, () => websiteRequest(`/admin/jobs/${job.id}/retry`, "POST"), loadJobs); }} className="inline-flex items-center gap-1 rounded border border-line px-2 py-1.5 text-[10px] hover:bg-slate-50 disabled:opacity-50"><RotateCw size={11} />Retry</button></td></tr>)}</tbody></table></div>{!jobs.length && !sectionLoading && <Empty text="No failed jobs match this search." />}</div>
      <Pager page={jobPage} pages={jobPageCount} onChange={setJobPage} />
      <div className="space-y-4 border-t border-line pt-5"><div><h2 className="text-sm font-semibold">Failed notification deliveries</h2><p className="mt-1 text-[11px] text-muted">Retries validate the current channel and may deliver a duplicate if the provider accepted an earlier attempt without acknowledging it.</p></div>
      {searchForm("Failed notifications", deliverySearchInput, setDeliverySearchInput, (event) => { event.preventDefault(); setDeliveryPage(1); setDeliverySearch(deliverySearchInput.trim()); })}
      {sectionLoading && <p role="status" className="text-[11px] text-muted">Loading failed notification deliveries…</p>}
      <div className="overflow-hidden rounded-xl border border-line bg-white"><div className="overflow-x-auto"><table className="w-full min-w-[900px] text-left text-xs"><thead className="bg-slate-50 text-[10px] uppercase tracking-wide text-muted"><tr>{["Channel", "Event", "Website", "Last attempt", "Attempts", "Failure", "Action"].map((title) => <th key={title} className="px-4 py-3 font-semibold">{title}</th>)}</tr></thead><tbody className="divide-y divide-line">{deliveries.map((delivery) => <tr key={delivery.id}><td className="px-4 py-3"><p className="font-semibold">{delivery.notificationChannel?.name ?? "Channel removed"}</p><p className="text-[10px] text-muted">{delivery.notificationChannel?.provider ?? "Unknown provider"}</p></td><td className="px-4 py-3">{delivery.eventType}</td><td className="px-4 py-3">{delivery.website?.name ?? "Platform event"}</td><td className="px-4 py-3 text-muted">{shortDate(delivery.updatedAt)}</td><td className="px-4 py-3 text-muted">{delivery.attemptCount} attempts · {delivery.manualRetryCount} manual retries</td><td className="px-4 py-3 text-red-700">{delivery.errorCode ?? "Failed"}{delivery.responseCode ? ` · HTTP ${delivery.responseCode}` : ""}</td><td className="px-4 py-3"><button type="button" disabled={!delivery.notificationChannel?.enabled || busy === `delivery:${delivery.id}`} onClick={() => { if (window.confirm(`Retry delivery to ${delivery.notificationChannel?.name ?? "this channel"}? The provider may have accepted an earlier request, so a duplicate is possible.`)) void runAction(`delivery:${delivery.id}`, () => websiteRequest(`/admin/notification-deliveries/${delivery.id}/retry`, "POST"), loadFailedDeliveries); }} className="inline-flex items-center gap-1 rounded border border-line px-2 py-1.5 text-[10px] hover:bg-slate-50 disabled:opacity-50"><RotateCw size={11} />{delivery.notificationChannel?.enabled ? "Retry delivery" : "Channel disabled"}</button></td></tr>)}</tbody></table></div>{!deliveries.length && !sectionLoading && <Empty text="No failed notification deliveries match this search." />}</div>
      <Pager page={deliveryPage} pages={deliveryPageCount} onChange={setDeliveryPage} />
      </div>
    </section>}

    {tab === "storage" && <section className="space-y-5" aria-label="Storage management">
      {dashboard ? <><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"><MetricCard label="Stored screenshots" value={dashboard.summary.screenshotCount.toLocaleString()} icon={<HardDrive size={16} />} /><MetricCard label="Storage used" value={formatBytes(dashboard.summary.storageUsedBytes)} icon={<Database size={16} />} /><MetricCard label="Baseline screenshots" value={dashboard.summary.baselineScreenshotCount.toLocaleString()} icon={<ShieldAlert size={16} />} /><MetricCard label="Baseline storage" value={formatBytes(dashboard.summary.baselineStorageBytes)} icon={<HardDrive size={16} />} /></div>
      <div className="grid gap-4 lg:grid-cols-2"><StorageTable title="Storage by user" rows={dashboard.storage.byUser.map((row) => ({ label: row.user ? `${row.user.displayName} · ${row.user.email}` : "System or unassigned", count: row.screenshotCount, bytes: row.storageUsedBytes }))} /><StorageTable title="Storage by website" rows={dashboard.storage.byWebsite.map((row) => ({ label: `${row.website?.name ?? "Removed website"}${row.owner ? ` · ${row.owner.email}` : ""}`, count: row.screenshotCount, bytes: row.storageUsedBytes }))} /></div>
      <div className="rounded-xl border border-line bg-white p-4"><h2 className="text-sm font-semibold">Retention configuration</h2><p className="mt-1 text-[11px] text-muted">Values come from server environment settings and are shown for review.</p><div className="mt-3 grid grid-cols-2 gap-2 text-xs sm:grid-cols-3 lg:grid-cols-5">{Object.entries(dashboard.storage.retention).map(([key, value]) => <div key={key} className="rounded-lg bg-slate-50 p-3"><p className="text-muted">{humanize(key)}</p><p className="mt-1 font-semibold">{value}</p></div>)}</div></div>
      <div className="rounded-xl border border-line bg-white p-4"><h2 className="text-sm font-semibold">Recent cleanup history</h2><div className="mt-3 divide-y divide-line">{dashboard.storage.cleanupHistory.map((row) => <div key={row.id} className="flex flex-col gap-2 py-3 text-xs sm:flex-row sm:items-center sm:justify-between"><div><p className="font-medium">{shortDate(row.scheduledFor)} · {row.status}</p><p className="mt-1 text-[10px] text-muted">{row.recordsProcessed} objects · {formatBytes(row.storageReclaimedBytes)} reclaimed{row.errorCode ? ` · ${row.errorCode}` : ""}</p></div><StatusBadge value={row.status} /></div>)}{dashboard.storage.cleanupHistory.length === 0 && <Empty text="No cleanup runs have been recorded." />}</div></div></> : <LoadingBlock />}
    </section>}

    {tab === "audit" && <section className="space-y-4" aria-label="Audit log management">
      <p className="text-xs text-muted">Audit details and request bodies are omitted from this view. Search covers the action, actor, target type and target identifier.</p>
      {searchForm("Audit logs", auditSearchInput, setAuditSearchInput, (event) => { event.preventDefault(); setAuditPage(1); setAuditSearch(auditSearchInput.trim()); })}
      {sectionLoading && <p role="status" className="text-[11px] text-muted">Loading audit records…</p>}
      <div className="overflow-hidden rounded-xl border border-line bg-white"><div className="overflow-x-auto"><table className="w-full min-w-[720px] text-left text-xs"><thead className="bg-slate-50 text-[10px] uppercase tracking-wide text-muted"><tr>{["Time", "Action", "Actor", "Target", "Workspace"].map((title) => <th key={title} className="px-4 py-3 font-semibold">{title}</th>)}</tr></thead><tbody className="divide-y divide-line">{audit.map((row) => <tr key={row.id}><td className="px-4 py-3 text-muted">{shortDate(row.createdAt)}</td><td className="px-4 py-3 font-semibold">{row.action}</td><td className="px-4 py-3">{row.actor ? <>{row.actor.displayName}<p className="text-[10px] text-muted">{row.actor.email}</p></> : <span className="text-muted">System</span>}</td><td className="px-4 py-3 text-muted">{row.targetType ?? "—"}<p className="max-w-xs truncate text-[10px]">{row.targetId ?? ""}</p></td><td className="px-4 py-3 text-muted">{row.workspace?.name ?? "Platform"}</td></tr>)}</tbody></table></div>{!audit.length && !sectionLoading && <Empty text="No audit records match this search." />}</div>
      <Pager page={auditPage} pages={auditPageCount} onChange={setAuditPage} />
    </section>}
  </div>;
}

function Overview({ dashboard, loading, onOpen }: { dashboard: DashboardData | null; loading: boolean; onOpen: (tab: TabKey) => void }) {
  if (loading && !dashboard) return <LoadingBlock />;
  if (!dashboard) return <div className="rounded-xl border border-line bg-white p-8 text-center text-sm text-muted">Platform overview is unavailable. Refresh to try again.</div>;
  const summary = dashboard.summary;
  const cards = [
    ["Total users", summary.totalUsers, Users, "users"], ["Active users", summary.activeUsers, Activity, "users"],
    ["Registered websites", summary.registeredWebsites, Globe2, "websites"], ["Active monitored websites", summary.activelyMonitoredWebsites, Activity, "websites"],
    ["Monitoring configurations", summary.activeMonitoringConfigurations, Clock3, "queues"], ["Monitoring jobs executed", summary.executedMonitoringJobs, Activity, "queues"], ["Completed jobs", summary.completedMonitoringJobs, Activity, "queues"],
    ["Failed jobs", summary.failedMonitoringJobs, RotateCw, "queues"], ["Retry attempts", summary.retryAttemptsOnFailedJobs, RotateCw, "queues"],
    ["Open incidents", summary.openIncidents, Bell, "overview"], ["Screenshots", `${summary.screenshotCount.toLocaleString()} · ${formatBytes(summary.storageUsedBytes)}`, HardDrive, "storage"],
  ] as const;
  return <div className="space-y-5">
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{cards.map(([label, value, Icon, destination]) => destination === "overview" ? <div key={label} className="rounded-xl border border-line bg-white p-4 text-left shadow-soft"><div className="flex items-center justify-between"><p className="text-[11px] font-medium text-muted">{label}</p><Icon size={15} className="text-teal" /></div><p className="mt-3 text-xl font-semibold tracking-tight text-ink">{value}</p></div> : <button key={label} type="button" onClick={() => onOpen(destination)} className="rounded-xl border border-line bg-white p-4 text-left shadow-soft transition hover:border-teal/40"><div className="flex items-center justify-between"><p className="text-[11px] font-medium text-muted">{label}</p><Icon size={15} className="text-teal" /></div><p className="mt-3 text-xl font-semibold tracking-tight text-ink">{value}</p></button>)}</div>
    <div className="rounded-xl border border-line bg-white p-4"><div className="flex items-center justify-between"><div><h2 className="text-sm font-semibold">Service health</h2><p className="mt-1 text-[11px] text-muted">Worker status uses an expiring Redis heartbeat. Browser status uses its health endpoint.</p></div><Database size={16} className="text-muted" /></div><div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4"><HealthItem label="Database" status={dashboard.dependencies.database} /><HealthItem label="Redis" status={dashboard.dependencies.redis} /><HealthItem label={`Workers (${dashboard.dependencies.workers.length})`} status={dashboard.dependencies.worker} /><HealthItem label="Browser service" status={dashboard.dependencies.browser} /></div>{dashboard.dependencies.workers.map((worker) => <p key={worker.workerId} className="mt-2 text-[10px] text-muted">{worker.workerId} · heartbeat {shortDate(worker.heartbeatAt)} · {worker.queues.length} queues</p>)}</div>
    <div className="grid gap-4 lg:grid-cols-2"><div className="rounded-xl border border-line bg-white p-4"><div className="flex items-center justify-between"><h2 className="text-sm font-semibold">Queue sizes</h2><button onClick={() => onOpen("queues")} className="text-[11px] font-medium text-teal">Review failed jobs</button></div><div className="mt-3 divide-y divide-line">{dashboard.queues.map((queue) => <div key={queue.name} className="flex items-center justify-between gap-3 py-2.5 text-xs"><span className="truncate font-medium">{queue.name}</span><span className="shrink-0 text-muted">{queue.counts ? `${queue.counts.waiting} waiting · ${queue.counts.active} active · ${queue.counts.delayed} delayed · ${queue.counts.failed} failed` : "Unavailable"}</span></div>)}</div></div><div className="rounded-xl border border-line bg-white p-4"><div className="flex items-center justify-between"><h2 className="text-sm font-semibold">Storage by website</h2><button onClick={() => onOpen("storage")} className="text-[11px] font-medium text-teal">View storage</button></div><div className="mt-3 divide-y divide-line">{dashboard.storage.byWebsite.slice(0, 6).map((row) => <div key={row.website?.id ?? row.owner?.id ?? row.storageUsedBytes} className="flex items-center justify-between gap-3 py-2.5 text-xs"><span className="truncate">{row.website?.name ?? "Removed website"}</span><span className="shrink-0 font-medium">{formatBytes(row.storageUsedBytes)}</span></div>)}{dashboard.storage.byWebsite.length === 0 && <Empty text="No screenshot storage is recorded." />}</div></div></div>
  </div>;
}

function MetricCard({ label, value, icon }: { label: string; value: string; icon: React.ReactNode }) { return <div className="rounded-xl border border-line bg-white p-4"><div className="flex items-center justify-between"><p className="text-[11px] font-medium text-muted">{label}</p><span className="text-teal">{icon}</span></div><p className="mt-3 text-xl font-semibold">{value}</p></div>; }
function HealthItem({ label, status }: { label: string; status: string }) { return <div className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2"><span className="text-xs text-ink">{label}</span><StatusBadge value={status} /></div>; }
function StatusBadge({ value }: { value: string }) { const good = ["ok", "ACTIVE", "Active", "COMPLETED"].includes(value); const warn = ["PAUSED", "RETRYING", "RUNNING"].includes(value); return <span className={`inline-flex rounded-full px-2 py-1 text-[9px] font-semibold ${good ? "bg-emerald-50 text-emerald-700" : warn ? "bg-amber-50 text-amber-700" : "bg-red-50 text-red-700"}`}>{value}</span>; }
function Empty({ text }: { text: string }) { return <p className="px-4 py-7 text-center text-xs text-muted">{text}</p>; }
function LoadingBlock() { return <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-label="Loading administration data">{Array.from({ length: 8 }, (_, index) => <div key={index} className="h-24 animate-pulse rounded-xl border border-line bg-slate-100" />)}</div>; }
function Pager({ page, pages, onChange }: { page: number; pages: number; onChange: (page: number) => void }) { return <div className="flex items-center justify-end gap-2"><span className="mr-2 text-[11px] text-muted">Page {pages ? page : 0} of {pages}</span><button type="button" disabled={page <= 1} onClick={() => onChange(page - 1)} className="rounded border border-line px-3 py-1.5 text-[11px] disabled:opacity-40">Previous</button><button type="button" disabled={page >= pages} onClick={() => onChange(page + 1)} className="rounded border border-line px-3 py-1.5 text-[11px] disabled:opacity-40">Next</button></div>; }
function NumberField({ label, name, initial, min, max }: { label: string; name: string; initial: number; min: number; max: number }) { return <label className="block text-xs font-medium">{label}<input type="number" name={name} min={min} max={max} defaultValue={initial} required className="mt-1 h-9 w-full rounded-lg border border-line px-3 text-xs" /></label>; }
function StorageTable({ title, rows }: { title: string; rows: Array<{ label: string; count: number; bytes: string }> }) { return <div className="rounded-xl border border-line bg-white p-4"><h2 className="text-sm font-semibold">{title}</h2><div className="mt-2 divide-y divide-line">{rows.map((row) => <div key={row.label} className="flex items-center justify-between gap-3 py-2.5 text-xs"><span className="min-w-0 truncate">{row.label}<span className="ml-2 text-[10px] text-muted">{row.count} objects</span></span><span className="shrink-0 font-medium">{formatBytes(row.bytes)}</span></div>)}{rows.length === 0 && <Empty text="No storage usage is recorded." />}</div></div>; }
function formatBytes(value: string) { const bytes = Number(value); if (!Number.isFinite(bytes) || bytes <= 0) return "0 B"; const units = ["B", "KiB", "MiB", "GiB", "TiB"]; const index = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024))); return `${(bytes / 1024 ** index).toLocaleString(undefined, { maximumFractionDigits: 1 })} ${units[index]}`; }
function shortDate(value: string | null) { return value ? new Date(value).toLocaleString() : "—"; }
function humanize(value: string) { return value.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/([A-Z])/g, " $1").trim(); }
function errorMessage(cause: unknown) { if (cause instanceof WebsiteRequestError && cause.status === 401) return "Your session expired. Sign in again to continue."; if (cause instanceof WebsiteRequestError && cause.status === 403) return "Administrator permission is required for this action."; return cause instanceof Error ? cause.message : "The administrative request could not be completed."; }
