"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Activity, ArrowRight, CircleAlert, LoaderCircle, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { websiteRequest, WebsiteRequestError } from "@/lib/websites.client";

interface IncidentRow {
  id: string; type: string; severity: string; status: string; title: string; details: string | null;
  occurrenceCount: number; detectedAt: string; lastDetectedAt: string; durationMs: number;
  website: { id: string; name: string; rootUrl: string }; page: { id: string; name: string; url: string } | null;
}
interface IncidentListResponse { incidents: IncidentRow[]; websites: Array<{ id: string; name: string }>; total: number; page: number; pageSize: number; pageCount: number; }

const statuses = ["ALL", "OPEN", "ACKNOWLEDGED", "RESOLVED"];
const severities = ["ALL", "CRITICAL", "HIGH", "MEDIUM", "LOW", "INFO"];

export function IncidentsPage() {
  const router = useRouter();
  const [data, setData] = useState<IncidentListResponse | null>(null);
  const [status, setStatus] = useState("ALL");
  const [severity, setSeverity] = useState("ALL");
  const [websiteId, setWebsiteId] = useState("ALL");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [retryCount, setRetryCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => {
      setLoading(true);
      const query = new URLSearchParams({ page: String(page), pageSize: "20" });
      if (status !== "ALL") query.set("status", status);
      if (severity !== "ALL") query.set("severity", severity);
      if (websiteId !== "ALL") query.set("websiteId", websiteId);
      if (search.trim()) query.set("search", search.trim());
      void websiteRequest<IncidentListResponse>(`/incidents?${query.toString()}`)
        .then((result) => { if (active) { setData(result); setError(""); } })
        .catch((cause: unknown) => {
          if (!active) return;
          if (cause instanceof WebsiteRequestError && cause.status === 401) {
            router.replace("/login?reason=expired");
            setError("Your session expired. Sign in again to view incidents.");
          } else setError(cause instanceof Error ? cause.message : "Incidents could not be loaded.");
        })
        .finally(() => { if (active) setLoading(false); });
    }, 160);
    return () => { active = false; clearTimeout(timer); };
  }, [page, retryCount, router, search, severity, status, websiteId]);

  function updateFilter(update: () => void) { update(); setPage(1); }

  return <section>
    <header className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div><p className="mb-1 text-[11px] font-medium text-muted">Monitoring</p><h1 className="text-[25px] font-semibold tracking-[-.04em] text-ink">Incidents</h1><p className="mt-1 text-[13px] text-muted">Confirmed website conditions and their review history.</p></div>
      <div className="rounded-lg border border-line bg-white px-3 py-2 text-[11px] text-muted"><span className="font-semibold text-ink">{data?.total ?? 0}</span> incident{data?.total === 1 ? "" : "s"}</div>
    </header>
    <div className="mb-4 grid gap-2 rounded-lg border border-line bg-white p-3 shadow-soft sm:grid-cols-2 xl:grid-cols-[minmax(180px,1fr)_160px_150px_180px]">
      <label className="relative"><span className="sr-only">Search incidents, websites or pages</span><Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" /><input value={search} onChange={(event) => updateFilter(() => setSearch(event.target.value))} placeholder="Search incidents or websites" className="h-9 w-full rounded-lg border border-line pl-9 pr-3 text-xs outline-none focus:border-teal" /></label>
      <label className="text-[10px] font-medium text-muted">Status<select value={status} onChange={(event) => updateFilter(() => setStatus(event.target.value))} className="mt-1 h-9 w-full rounded-lg border border-line bg-white px-2 text-xs text-ink">{statuses.map((value) => <option key={value}>{value === "ALL" ? "All statuses" : value}</option>)}</select></label>
      <label className="text-[10px] font-medium text-muted">Severity<select value={severity} onChange={(event) => updateFilter(() => setSeverity(event.target.value))} className="mt-1 h-9 w-full rounded-lg border border-line bg-white px-2 text-xs text-ink">{severities.map((value) => <option key={value}>{value === "ALL" ? "All severities" : value}</option>)}</select></label>
      <label className="text-[10px] font-medium text-muted">Website<select value={websiteId} onChange={(event) => updateFilter(() => setWebsiteId(event.target.value))} className="mt-1 h-9 w-full rounded-lg border border-line bg-white px-2 text-xs text-ink"><option value="ALL">All websites</option>{data?.websites.map((website) => <option key={website.id} value={website.id}>{website.name}</option>)}</select></label>
    </div>
    {error && data && <p role="alert" className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-700"><CircleAlert size={14} className="mr-1 inline" />{error}</p>}
    <div className="overflow-hidden rounded-xl border border-line bg-white shadow-soft">
      {loading ? <div className="flex min-h-52 items-center justify-center gap-2 text-xs text-muted" aria-live="polite"><LoaderCircle size={16} className="animate-spin" />Loading incidents</div> : !data && error ? <div className="flex min-h-60 flex-col items-center justify-center px-5 text-center"><CircleAlert size={22} className="text-red-500" /><h2 className="mt-3 text-sm font-semibold text-ink">Incidents could not be loaded</h2><p role="alert" className="mt-1 max-w-md text-xs leading-5 text-red-700">{error}</p><Button variant="outline" size="sm" className="mt-3" onClick={() => { setError(""); setLoading(true); setRetryCount((value) => value + 1); }}>Try again</Button></div> : data?.incidents.length ? <div className="divide-y divide-line">{data.incidents.map((incident) => <article key={incident.id} className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0"><div className="mb-1 flex flex-wrap items-center gap-2"><Severity value={incident.severity} /><Status value={incident.status} /><span className="text-[9px] font-semibold uppercase tracking-wide text-muted">{label(incident.type)}</span></div><h2 className="truncate text-xs font-semibold text-ink">{incident.title}</h2><p className="mt-0.5 truncate text-[10px] text-muted">{incident.website.name}{incident.page ? ` · ${incident.page.name}` : ""} · {incident.occurrenceCount} occurrence{incident.occurrenceCount === 1 ? "" : "s"}</p></div>
        <div className="flex shrink-0 items-center justify-between gap-3 sm:justify-end"><time className="text-[10px] text-muted">Last detected {new Date(incident.lastDetectedAt).toLocaleString()}</time><Button asChild variant="outline" size="sm" className="h-8"><Link href={`/incidents/${incident.id}`}>Details <ArrowRight size={12} /></Link></Button></div>
      </article>)}</div> : <div className="flex min-h-60 flex-col items-center justify-center px-5 text-center"><Activity size={22} className="text-slate-300" /><h2 className="mt-3 text-sm font-semibold text-ink">No incidents found</h2><p className="mt-1 max-w-md text-xs leading-5 text-muted">Incident history appears when an authorized monitoring check confirms a configured condition.</p></div>}
      {!loading && (data?.pageCount ?? 0) > 1 && <footer className="flex items-center justify-between border-t border-line px-4 py-3"><p className="text-[10px] text-muted">Page {page} of {data?.pageCount}</p><div className="flex gap-2"><Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>Previous</Button><Button variant="outline" size="sm" disabled={page >= (data?.pageCount ?? 1)} onClick={() => setPage((value) => value + 1)}>Next</Button></div></footer>}
    </div>
  </section>;
}

export function Severity({ value }: { value: string }) {
  const styles: Record<string, string> = { CRITICAL: "bg-red-100 text-red-800", HIGH: "bg-orange-100 text-orange-800", MEDIUM: "bg-amber-100 text-amber-800", LOW: "bg-blue-50 text-blue-700", INFO: "bg-slate-100 text-slate-700" };
  return <span className={`inline-flex w-fit rounded-full px-2 py-1 text-[9px] font-semibold ${styles[value] ?? styles.INFO}`}>{value}</span>;
}

export function Status({ value }: { value: string }) {
  const style = value === "RESOLVED" ? "bg-emerald-50 text-emerald-700" : value === "ACKNOWLEDGED" ? "bg-sky-50 text-sky-700" : "bg-red-50 text-red-700";
  return <span className={`inline-flex w-fit rounded-full px-2 py-1 text-[9px] font-semibold ${style}`}>{value}</span>;
}

export function label(value: string): string { return value.replaceAll("_", " "); }
