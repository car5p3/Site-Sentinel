"use client";

import { useCallback, useEffect, useState } from "react";
import { Activity, AlertCircle, CheckCircle2, Clock3, Filter, LoaderCircle, RotateCcw, Search, XCircle } from "lucide-react";
import type { MonitoringHistoryItem, MonitoringHistoryResponse, MonitoringJobState, MonitoringJobType } from "@sitesentinel/shared-types";
import { Button } from "@/components/ui/button";
import { websiteRequest, WebsiteRequestError } from "@/lib/websites.client";

const types: Array<{ value: MonitoringJobType | ""; label: string }> = [{ value: "", label: "All job types" }, { value: "VISUAL", label: "Visual" }, { value: "UPTIME", label: "Uptime and keywords" }, { value: "DOMAIN", label: "Domain expiry" }, { value: "CERTIFICATE", label: "TLS certificate" }];
const statuses: Array<{ value: MonitoringJobState | ""; label: string }> = [{ value: "", label: "All states" }, { value: "PENDING", label: "Pending" }, { value: "RUNNING", label: "Running" }, { value: "RETRYING", label: "Retrying" }, { value: "COMPLETED", label: "Completed" }, { value: "FAILED", label: "Failed" }, { value: "SKIPPED", label: "Skipped" }, { value: "MISSED", label: "Missed" }, { value: "CANCELLED", label: "Cancelled" }];

export function MonitoringHistoryPage({ websiteId }: { websiteId?: string } = {}) {
  const [jobs, setJobs] = useState<MonitoringHistoryItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageCount, setPageCount] = useState(0);
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [type, setType] = useState<MonitoringJobType | "">("");
  const [status, setStatus] = useState<MonitoringJobState | "">("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async (nextPage = page) => {
    setLoading(true);
    setError(null);
    const params = new URLSearchParams({ page: String(nextPage), pageSize: "20" });
    if (search) params.set("search", search);
    if (type) params.set("type", type);
    if (status) params.set("status", status);
    if (websiteId) params.set("websiteId", websiteId);
    try {
      const response = await websiteRequest<MonitoringHistoryResponse>(`/monitoring-jobs?${params.toString()}`);
      setJobs(response.jobs);
      setTotal(response.total);
      setPage(response.page);
      setPageCount(response.pageCount);
    } catch (cause) {
      setError(cause instanceof WebsiteRequestError ? cause.message : "Monitoring history could not be loaded.");
    } finally { setLoading(false); }
  }, [page, search, status, type, websiteId]);

  useEffect(() => { const timer = window.setTimeout(() => { void load(page); }, 0); return () => window.clearTimeout(timer); }, [load, page]);

  async function retry(job: MonitoringHistoryItem) {
    setRetryingId(job.id);
    setNotice(null);
    try {
      const queued = await websiteRequest<{ jobId: string }>(`/monitoring-jobs/${job.id}/retry`, "POST");
      setNotice(`Retry queued (${queued.jobId.slice(0, 8)}).`);
      await load(1);
      setPage(1);
    } catch (cause) {
      setError(cause instanceof WebsiteRequestError ? cause.message : "The monitoring job could not be retried.");
    } finally { setRetryingId(null); }
  }

  function applyFilters(event: React.FormEvent<HTMLFormElement>) { event.preventDefault(); setPage(1); setSearch(searchInput.trim()); }

  return <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6 lg:px-8">
    <header className="mb-5 flex flex-wrap items-start justify-between gap-3"><div><div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wide text-teal"><Activity size={14} />Operations</div><h1 className="mt-1 text-xl font-semibold text-ink">Monitoring history</h1><p className="mt-1 text-xs text-muted">Scheduled and manual checks across websites in your workspace.</p></div><div className="rounded-lg border border-line bg-white px-3 py-2 text-xs text-muted"><span className="font-semibold text-ink">{total}</span> recorded jobs</div></header>

    <form onSubmit={applyFilters} className="mb-4 grid gap-2 rounded-lg border border-line bg-white p-3 shadow-soft sm:grid-cols-2 xl:grid-cols-[minmax(180px,1fr)_180px_180px_auto]"><label className="relative"><span className="sr-only">Search monitoring history</span><Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" /><input value={searchInput} onChange={(event) => setSearchInput(event.target.value)} placeholder="Website, page, URL or error" className="h-9 w-full rounded-lg border border-line pl-9 pr-3 text-xs outline-none focus:border-teal" /></label><label><span className="sr-only">Filter by job type</span><select value={type} onChange={(event) => { setType(event.target.value as MonitoringJobType | ""); setPage(1); }} className="h-9 w-full rounded-lg border border-line bg-white px-2 text-xs"><option value="">All job types</option>{types.slice(1).map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label><label><span className="sr-only">Filter by status</span><select value={status} onChange={(event) => { setStatus(event.target.value as MonitoringJobState | ""); setPage(1); }} className="h-9 w-full rounded-lg border border-line bg-white px-2 text-xs"><option value="">All states</option>{statuses.slice(1).map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label><Button type="submit" size="sm" variant="outline"><Filter size={13} />Search</Button></form>

    {notice && <div role="status" className="mb-3 rounded-lg border border-teal/20 bg-teal/5 px-3 py-2 text-xs text-teal">{notice}</div>}
    {error && <div role="alert" className="mb-3 flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700"><AlertCircle size={14} className="mt-0.5 shrink-0" />{error}</div>}
    <section aria-label="Monitoring job history" className="overflow-hidden rounded-xl border border-line bg-white shadow-soft">
      {loading ? <div className="flex min-h-52 items-center justify-center gap-2 text-xs text-muted" aria-live="polite"><LoaderCircle size={16} className="animate-spin" />Loading monitoring history</div> : jobs.length === 0 ? <div className="flex min-h-52 flex-col items-center justify-center px-4 text-center"><Clock3 size={22} className="text-slate-300" /><h2 className="mt-3 text-sm font-semibold text-ink">No monitoring jobs found</h2><p className="mt-1 max-w-md text-xs text-muted">Jobs appear after a manual check or once a configured monitoring schedule runs.</p></div> : <div className="divide-y divide-line">{jobs.map((job) => <HistoryRow key={job.id} job={job} busy={retryingId === job.id} onRetry={() => void retry(job)} />)}</div>}
    </section>
    <footer className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted"><span>{total === 0 ? "No jobs" : `Page ${page} of ${Math.max(pageCount, 1)}`}</span><div className="flex gap-2"><Button size="sm" variant="outline" disabled={loading || page <= 1} onClick={() => setPage((value) => Math.max(1, value - 1))}>Previous</Button><Button size="sm" variant="outline" disabled={loading || page >= pageCount} onClick={() => setPage((value) => value + 1)}>Next</Button></div></footer>
  </main>;
}

function HistoryRow({ job, busy, onRetry }: { job: MonitoringHistoryItem; busy: boolean; onRetry: () => void }) {
  const retryable = job.status === "FAILED";
  const Icon = job.status === "COMPLETED" ? CheckCircle2 : job.status === "FAILED" || job.status === "CANCELLED" ? XCircle : Clock3;
  return <article className="px-3 py-3 sm:px-4"><div className="flex flex-wrap items-start justify-between gap-3"><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><span className="text-xs font-semibold text-ink">{job.website.name}</span><span className="text-[10px] text-slate-300">/</span><span className="text-[11px] text-muted">{job.page?.name ?? typeLabel(job.type)}</span><StatusBadge status={job.status} /><span className="rounded-full bg-slate-100 px-2 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-slate-600">{typeLabel(job.type)}</span></div>{job.page && <p className="mt-1 truncate text-[10px] text-muted">{job.page.url}</p>}
      <div className="mt-2 grid gap-x-5 gap-y-1 text-[10px] text-muted sm:grid-cols-2 lg:grid-cols-4"><span>Scheduled: {formatDate(job.scheduledFor)}</span><span>Last check: {job.finishedAt ? formatDate(job.finishedAt) : job.startedAt ? `Started ${formatDate(job.startedAt)}` : "Not started"}</span><span>Next check: {job.nextScheduledAt ? formatDate(job.nextScheduledAt) : "—"}</span><span>Duration: {job.durationMs === null ? "—" : formatDuration(job.durationMs)}</span></div>
      {(job.errorCode || job.errorSummary) && <p className="mt-2 rounded-md border border-rose-100 bg-rose-50 px-2 py-1.5 text-[10px] text-rose-700"><strong>{job.errorCode ?? "Check failed"}</strong>{job.errorSummary ? ` · ${job.errorSummary}` : ""}</p>}
      <p className="mt-1 text-[9px] text-slate-400">Attempt {Math.max(1, job.attemptCount)} of {job.maxAttempts}{job.workerId ? ` · Worker ${job.workerId}` : ""}{job.retryOfJobId ? " · Manual retry" : ""}</p></div>
    {retryable && <Button size="sm" variant="outline" disabled={busy} onClick={onRetry}>{busy ? <LoaderCircle size={13} className="animate-spin" /> : <RotateCcw size={13} />}Retry</Button>}
    <span className="sr-only">{Icon === CheckCircle2 ? "Completed" : "Monitoring job"}</span></div></article>;
}

function StatusBadge({ status }: { status: MonitoringJobState }) {
  const tone = status === "COMPLETED" ? "bg-emerald-50 text-emerald-700" : status === "FAILED" || status === "CANCELLED" ? "bg-rose-50 text-rose-700" : status === "SKIPPED" || status === "MISSED" ? "bg-amber-50 text-amber-700" : "bg-blue-50 text-blue-700";
  return <span className={`rounded-full px-2 py-0.5 text-[9px] font-semibold ${tone}`}>{status}</span>;
}

function typeLabel(type: MonitoringJobType): string { return ({ VISUAL: "Visual capture", UPTIME: "HTTP and keyword", DOMAIN: "Domain expiry", CERTIFICATE: "TLS certificate" })[type]; }
function formatDate(value: string): string { const date = new Date(value); return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString(); }
function formatDuration(value: number): string { return value < 1000 ? `${value} ms` : `${(value / 1000).toFixed(1)} s`; }
