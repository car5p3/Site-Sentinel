"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ArrowLeft, ArrowRight, Globe2, LoaderCircle, Plus, Search, Trash2 } from "lucide-react";
import type { WebsiteListResponse, WebsiteRecord } from "@sitesentinel/shared-types";
import { Button } from "@/components/ui/button";
import { websiteRequest, WebsiteRequestError } from "@/lib/websites.client";

const statusLabels = { ALL: "All websites", ACTIVE: "Monitoring active", PAUSED: "Paused", ARCHIVED: "Archived" } as const;

export function WebsiteList() {
  const router = useRouter();
  const [result, setResult] = useState<WebsiteListResponse | null>(null);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<keyof typeof statusLabels>("ALL");
  const [page, setPage] = useState(1);
  const [refreshToken, setRefreshToken] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<WebsiteRecord | null>(null);

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams({ page: String(page), pageSize: "10", status });
    if (search.trim()) params.set("search", search.trim());
    void websiteRequest<WebsiteListResponse>(`/websites?${params.toString()}`)
      .then((payload) => { if (active) { setError(""); setResult(payload); } })
      .catch((cause: unknown) => {
        if (!active) return;
        if (cause instanceof WebsiteRequestError && cause.status === 401) router.replace("/login?reason=expired");
        else setError(cause instanceof Error ? cause.message : "Websites could not be loaded.");
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [page, refreshToken, router, search, status]);

  async function toggleMonitoring(website: WebsiteRecord) {
    setBusyId(website.id);
    setError("");
    try {
      await websiteRequest(`/websites/${website.id}`, "PATCH", { monitoringEnabled: !website.monitoringEnabled });
      setRefreshToken((value) => value + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The website could not be updated.");
    } finally {
      setBusyId(null);
    }
  }

  async function deleteWebsite() {
    if (!deleteTarget) return;
    setBusyId(deleteTarget.id);
    setError("");
    try {
      await websiteRequest(`/websites/${deleteTarget.id}`, "DELETE");
      setDeleteTarget(null);
      setRefreshToken((value) => value + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The website could not be removed.");
    } finally {
      setBusyId(null);
    }
  }

  return <section>
    <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div><p className="mb-1 text-[11px] font-medium text-muted">Workspace / Monitoring targets</p><h1 className="text-[25px] font-semibold tracking-[-.04em] text-ink">Websites</h1><p className="mt-1 text-[13px] text-muted">Manage authorized sites and the pages you choose to monitor.</p></div>
      <Button asChild><Link href="/websites/new"><Plus size={15} />Add website</Link></Button>
    </div>

    <div className="mb-3 flex flex-col gap-2 sm:flex-row">
      <label className="relative block flex-1"><span className="sr-only">Search websites</span><Search aria-hidden="true" size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" /><input value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} placeholder="Search name, domain or description" className="h-10 w-full rounded-lg border border-line bg-white pl-9 pr-3 text-xs text-ink outline-none focus:border-teal" /></label>
      <label><span className="sr-only">Filter websites by status</span><select value={status} onChange={(event) => { setStatus(event.target.value as keyof typeof statusLabels); setPage(1); }} className="h-10 min-w-44 rounded-lg border border-line bg-white px-3 text-xs text-ink outline-none focus:border-teal">{Object.entries(statusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
    </div>

    {error && <p role="alert" className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-700">{error}</p>}
    <div className="overflow-hidden rounded-xl border border-line bg-white shadow-soft">
      {loading ? <div className="flex min-h-44 items-center justify-center gap-2 text-xs text-muted" aria-live="polite"><LoaderCircle size={16} className="animate-spin" />Loading websites</div> : result?.websites.length ? <>
        <div className="overflow-x-auto"><table className="w-full min-w-[700px] text-left text-xs">
          <thead className="border-b border-line bg-slate-50/80 text-[10px] uppercase tracking-[.08em] text-muted"><tr><th className="px-4 py-3 font-semibold">Website</th><th className="px-4 py-3 font-semibold">Pages</th><th className="px-4 py-3 font-semibold">Monitoring</th><th className="px-4 py-3 font-semibold">Updated</th><th className="px-4 py-3 text-right font-semibold">Actions</th></tr></thead>
          <tbody className="divide-y divide-line">{result.websites.map((website) => <tr key={website.id} className="hover:bg-slate-50/60">
            <td className="px-4 py-3.5"><Link href={`/websites/${website.id}`} className="group flex max-w-[390px] items-center gap-3"><span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-accent/10 text-accent"><Globe2 size={15} /></span><span className="min-w-0"><span className="block truncate font-semibold text-ink group-hover:text-teal">{website.name}</span><span className="mt-0.5 block truncate text-[10px] text-muted">{website.rootUrl}</span></span></Link></td>
            <td className="px-4 py-3.5 text-muted">{website._count?.pages ?? 0} registered</td>
            <td className="px-4 py-3.5"><span className={`rounded-full px-2 py-1 text-[10px] font-medium ${website.monitoringEnabled ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"}`}>{website.monitoringEnabled ? "Enabled" : website.status === "ARCHIVED" ? "Archived" : "Paused"}</span></td>
            <td className="px-4 py-3.5 text-muted">{new Date(website.updatedAt).toLocaleDateString()}</td>
            <td className="px-4 py-3.5"><div className="flex justify-end gap-1"><Button size="sm" variant="outline" disabled={busyId === website.id || website.status === "ARCHIVED"} onClick={() => void toggleMonitoring(website)}>{busyId === website.id ? "Saving…" : website.monitoringEnabled ? "Pause" : "Resume"}</Button><Button size="icon" variant="ghost" aria-label={`Remove ${website.name}`} disabled={busyId === website.id} onClick={() => setDeleteTarget(website)}><Trash2 size={14} /></Button></div></td>
          </tr>)}</tbody>
        </table></div>
        <div className="flex flex-col gap-2 border-t border-line px-4 py-3 sm:flex-row sm:items-center sm:justify-between"><span className="text-[10px] text-muted">{result.total} website{result.total === 1 ? "" : "s"}</span><div className="flex items-center justify-between gap-3 sm:justify-end"><span className="text-[10px] text-muted">Page {result.page} of {Math.max(1, result.pageCount)}</span><Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}><ArrowLeft size={13} />Previous</Button><Button size="sm" variant="outline" disabled={page >= result.pageCount} onClick={() => setPage((value) => value + 1)}>Next<ArrowRight size={13} /></Button></div></div>
      </> : <div className="px-5 py-14 text-center"><span className="mx-auto flex h-10 w-10 items-center justify-center rounded-xl bg-accent/10 text-accent"><Globe2 size={19} /></span><h2 className="mt-3 text-sm font-semibold text-ink">{search || status !== "ALL" ? "No websites match these filters" : "No websites registered yet"}</h2><p className="mx-auto mt-1 max-w-md text-xs leading-5 text-muted">{search || status !== "ALL" ? "Try another search or status filter." : "Add a website you own or are authorized to monitor, then choose its pages and settings."}</p>{!search && status === "ALL" && <Button asChild className="mt-4"><Link href="/websites/new"><Plus size={14} />Add your first website</Link></Button>}</div>}
    </div>

    {deleteTarget && <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/35 p-4" role="presentation"><div role="dialog" aria-modal="true" aria-labelledby="delete-website-title" className="w-full max-w-md rounded-xl border border-line bg-white p-5 shadow-xl"><h2 id="delete-website-title" className="text-base font-semibold text-ink">Remove {deleteTarget.name}?</h2><p className="mt-2 text-xs leading-5 text-muted">This permanently removes the website, its pages and stored monitoring history from this workspace.</p>{error && <p role="alert" className="mt-3 text-xs text-red-700">{error}</p>}<div className="mt-5 flex justify-end gap-2"><Button variant="outline" onClick={() => setDeleteTarget(null)}>Cancel</Button><Button className="bg-red-600 hover:bg-red-700" disabled={busyId === deleteTarget.id} onClick={() => void deleteWebsite()}>{busyId === deleteTarget.id ? "Removing…" : "Remove website"}</Button></div></div></div>}
  </section>;
}
