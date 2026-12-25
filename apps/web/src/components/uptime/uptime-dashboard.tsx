"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Activity, ArrowLeft, ArrowRight, Clock3, Globe2, LoaderCircle, Search } from "lucide-react";
import type { UptimeCheckRecord } from "@sitesentinel/shared-types";
import { websiteRequest, WebsiteRequestError } from "@/lib/websites.client";

interface UptimeListItem {
  website: { id: string; name: string };
  page: { id: string; name: string; url: string };
  currentStatus: "UNKNOWN" | "UP" | "DOWN" | "MAINTENANCE";
  latestCheck: UptimeCheckRecord | null;
  uptimeEnabled: boolean;
  keywordEnabled: boolean;
}

interface UptimeListResponse {
  pages: UptimeListItem[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
}

export function UptimeDashboard() {
  const router = useRouter();
  const [result, setResult] = useState<{ key: string; data?: UptimeListResponse; error?: string } | null>(null);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const requestKey = `${page}:${search.trim()}`;
  const currentResult = result?.key === requestKey ? result : null;
  const data = currentResult?.data ?? null;
  const loading = currentResult === null;
  const error = currentResult?.error ?? "";

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams({ page: String(page), pageSize: "20" });
    if (search.trim()) params.set("search", search.trim());
    void websiteRequest<UptimeListResponse>(`/uptime?${params}`)
      .then((response) => { if (active) setResult({ key: requestKey, data: response }); })
      .catch((cause: unknown) => {
        if (!active) return;
        if (cause instanceof WebsiteRequestError && cause.status === 401) router.replace("/login?reason=expired");
        else setResult({ key: requestKey, error: cause instanceof Error ? cause.message : "Uptime history could not be loaded." });
      });
    return () => { active = false; };
  }, [page, requestKey, router, search]);

  function updateSearch(value: string) { setSearch(value); setPage(1); }

  return <section>
    <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div><p className="text-[10px] font-semibold uppercase tracking-[.14em] text-teal">HTTP and HTTPS monitoring</p><h1 className="mt-1 text-[25px] font-semibold tracking-[-.04em] text-ink">Uptime</h1><p className="mt-1 text-xs text-muted">Availability and keyword check results for the registered pages in your workspace.</p></div>
      <label className="relative block w-full sm:w-72"><span className="sr-only">Search websites and pages</span><Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" /><input value={search} onChange={(event) => updateSearch(event.target.value)} placeholder="Search websites or pages" className="h-10 w-full rounded-lg border border-line bg-white pl-9 pr-3 text-xs outline-none focus:border-teal" /></label>
    </div>
    {error && <p role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-700">{error}</p>}
    <div className="overflow-hidden rounded-xl border border-line bg-white shadow-soft">
      <div className="flex items-center justify-between border-b border-line px-4 py-3"><div><h2 className="text-xs font-semibold text-ink">Registered pages</h2><p className="mt-0.5 text-[10px] text-muted">{data?.total ?? 0} configured page{data?.total === 1 ? "" : "s"}</p></div>{loading && <LoaderCircle size={15} className="animate-spin text-teal" aria-label="Loading uptime history" />}</div>
      {loading && !data ? <div className="flex min-h-44 items-center justify-center gap-2 text-xs text-muted" aria-live="polite"><LoaderCircle size={16} className="animate-spin" />Loading uptime history</div> : data?.pages.length ? <div className="divide-y divide-line">
        {data.pages.map((item) => <article key={item.page.id} className="grid gap-3 px-4 py-3 sm:grid-cols-[minmax(0,1fr)_120px_120px_auto] sm:items-center">
          <div className="min-w-0"><p className="text-[10px] font-medium text-muted">{item.website.name}</p><h3 className="mt-0.5 truncate text-xs font-semibold text-ink">{item.page.name}</h3><p className="mt-1 truncate text-[10px] text-muted">{item.page.url}</p></div>
          <div><p className="text-[9px] uppercase tracking-wide text-muted">Current status</p><StatusPill status={item.currentStatus} /></div>
          <div><p className="text-[9px] uppercase tracking-wide text-muted">Latest response</p><p className="mt-1 text-xs font-semibold text-ink">{item.latestCheck?.responseTimeMs === null || item.latestCheck?.responseTimeMs === undefined ? "—" : `${item.latestCheck.responseTimeMs} ms`}</p><p className="mt-0.5 text-[10px] text-muted">{item.latestCheck?.httpStatusCode ? `HTTP ${item.latestCheck.httpStatusCode}` : "No HTTP result"}</p></div>
          <div className="flex items-center gap-2"><span className="text-[9px] text-muted">{item.uptimeEnabled ? "Uptime" : "Uptime off"}{item.keywordEnabled ? " · Keywords" : ""}</span><Link className="rounded-lg border border-line px-3 py-2 text-[10px] font-semibold text-ink hover:border-teal hover:text-teal" href={`/websites/${item.website.id}#uptime-${item.page.id}`}>View history</Link></div>
          {item.latestCheck?.keywordErrorCode && <p className="sm:col-span-4 rounded-md bg-amber-50 px-2.5 py-2 text-[10px] text-amber-800">Keyword check: {item.latestCheck.keywordErrorCode === "KEYWORDS_NOT_FOUND" ? "expected text was not found" : item.latestCheck.keywordErrorCode.replaceAll("_", " ").toLowerCase()}</p>}
        </article>)}
      </div> : <div className="px-5 py-12 text-center"><Globe2 size={22} className="mx-auto text-slate-300" /><h3 className="mt-2 text-xs font-semibold text-ink">No uptime checks configured</h3><p className="mx-auto mt-1 max-w-md text-[10px] leading-5 text-muted">Register a website page, enable uptime or keyword monitoring in its settings, and run a manual check to start its real history.</p><Link href="/websites" className="mt-3 inline-flex rounded-lg border border-line px-3 py-2 text-[10px] font-semibold text-ink hover:border-teal hover:text-teal">Open websites</Link></div>}
      {data && data.pageCount > 1 && <div className="flex items-center justify-between border-t border-line px-4 py-3"><span className="text-[10px] text-muted">Page {data.page} of {data.pageCount}</span><div className="flex gap-2"><button type="button" onClick={() => setPage((value) => Math.max(1, value - 1))} disabled={page <= 1 || loading} className="inline-flex items-center gap-1 rounded-md border border-line px-2.5 py-1.5 text-[10px] disabled:opacity-40"><ArrowLeft size={12} />Previous</button><button type="button" onClick={() => setPage((value) => Math.min(data.pageCount, value + 1))} disabled={page >= data.pageCount || loading} className="inline-flex items-center gap-1 rounded-md border border-line px-2.5 py-1.5 text-[10px] disabled:opacity-40">Next<ArrowRight size={12} /></button></div></div>}
    </div>
    <div className="mt-4 grid gap-3 sm:grid-cols-2"><Summary icon={<Activity size={15} />} title="Checks use lightweight HTTP requests" detail="They do not launch Chromium and never save response bodies." /><Summary icon={<Clock3 size={15} />} title="Maintenance is excluded" detail="Checks inside a scheduled maintenance window are recorded separately and excluded from uptime and downtime totals." /></div>
  </section>;
}

function StatusPill({ status }: { status: UptimeListItem["currentStatus"] }) {
  const styles = status === "UP" ? "bg-emerald-50 text-emerald-700" : status === "DOWN" ? "bg-red-50 text-red-700" : status === "MAINTENANCE" ? "bg-amber-50 text-amber-800" : "bg-slate-100 text-slate-500";
  return <span className={`mt-1 inline-flex rounded-full px-2 py-0.5 text-[9px] font-semibold ${styles}`}>{status === "UP" ? "Available" : status === "DOWN" ? "Unavailable" : status === "MAINTENANCE" ? "Maintenance" : "No check yet"}</span>;
}

function Summary({ icon, title, detail }: { icon: React.ReactNode; title: string; detail: string }) { return <div className="rounded-xl border border-line bg-white p-4"><div className="flex items-center gap-2 text-teal">{icon}<h2 className="text-[11px] font-semibold text-ink">{title}</h2></div><p className="mt-2 text-[10px] leading-5 text-muted">{detail}</p></div>; }
