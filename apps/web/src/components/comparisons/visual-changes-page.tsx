"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Activity, ArrowDown, ArrowUp, CircleAlert, ExternalLink, LoaderCircle, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { websiteRequest, WebsiteRequestError } from "@/lib/websites.client";

interface ComparisonSummary {
  id: string;
  result: string;
  reviewStatus: string;
  changePercentage: number | null;
  changedPixels: string | null;
  detectedAt: string;
  website: { id: string; name: string; rootUrl: string };
  page: { id: string; name: string; url: string };
  viewport: { id: string; name: string; width: number; height: number };
}

interface ListResponse { comparisons: ComparisonSummary[]; total: number; page: number; pageSize: number; pageCount: number; }

const resultOptions = ["ALL", "CHANGED", "WITHIN_TOLERANCE", "UNCHANGED", "NO_BASELINE", "SIZE_MISMATCH", "COMPARISON_FAILED"];
const reviewOptions = ["ALL", "PENDING", "ACKNOWLEDGED", "BASELINE_ACCEPTED", "BASELINE_REJECTED"];

export function VisualChangesPage() {
  const router = useRouter();
  const [rows, setRows] = useState<ComparisonSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [pageCount, setPageCount] = useState(0);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [result, setResult] = useState("ALL");
  const [review, setReview] = useState("ALL");
  const [sortBy, setSortBy] = useState<"detectedAt" | "changePercentage">("detectedAt");
  const [sortOrder, setSortOrder] = useState<"asc" | "desc">("desc");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => {
      setLoading(true);
      const params = new URLSearchParams({ page: String(page), pageSize: "20", sortBy, sortOrder });
      if (search.trim()) params.set("search", search.trim());
      if (result !== "ALL") params.set("result", result);
      if (review !== "ALL") params.set("reviewStatus", review);
      void websiteRequest<ListResponse>(`/visual-comparisons?${params.toString()}`)
        .then((response) => { if (active) { setRows(response.comparisons); setTotal(response.total); setPageCount(response.pageCount); setError(""); } })
        .catch((cause: unknown) => {
          if (!active) return;
          if (cause instanceof WebsiteRequestError && cause.status === 401) router.replace("/login?reason=expired");
          else setError(cause instanceof Error ? cause.message : "Visual changes could not be loaded.");
        })
        .finally(() => { if (active) setLoading(false); });
    }, 180);
    return () => { active = false; clearTimeout(timer); };
  }, [page, review, result, router, search, sortBy, sortOrder]);

  function changeSort(value: "detectedAt" | "changePercentage") {
    if (sortBy === value) setSortOrder((current) => current === "desc" ? "asc" : "desc");
    else { setSortBy(value); setSortOrder("desc"); }
    setPage(1);
  }

  return <section>
    <header className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div><p className="mb-1 text-[11px] font-medium text-muted">Workspace</p><h1 className="text-[25px] font-semibold tracking-[-.04em] text-ink">Visual changes</h1><p className="mt-1 text-[13px] text-muted">Review actual screenshot comparisons from authorized pages.</p></div>
      <div className="rounded-lg border border-line bg-white px-3 py-2 text-[11px] text-muted"><span className="font-semibold text-ink">{total}</span> comparison{total === 1 ? "" : "s"}</div>
    </header>
    <div className="mb-4 grid gap-2 rounded-xl border border-line bg-white p-3 shadow-soft sm:grid-cols-2 xl:grid-cols-[minmax(180px,1fr)_170px_170px_190px]">
      <label className="relative"><span className="sr-only">Search website, page, or viewport</span><Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" /><input value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} placeholder="Search website or page" className="h-9 w-full rounded-lg border border-line pl-9 pr-3 text-xs outline-none focus:border-teal" /></label>
      <label className="text-[10px] font-medium text-muted">Comparison status<select value={result} onChange={(event) => { setResult(event.target.value); setPage(1); }} className="mt-1 h-9 w-full rounded-lg border border-line bg-white px-2 text-xs text-ink">{resultOptions.map((value) => <option key={value} value={value}>{value === "ALL" ? "All statuses" : value.replaceAll("_", " ")}</option>)}</select></label>
      <label className="text-[10px] font-medium text-muted">Review status<select value={review} onChange={(event) => { setReview(event.target.value); setPage(1); }} className="mt-1 h-9 w-full rounded-lg border border-line bg-white px-2 text-xs text-ink">{reviewOptions.map((value) => <option key={value} value={value}>{value === "ALL" ? "All reviews" : value.replaceAll("_", " ")}</option>)}</select></label>
      <label className="text-[10px] font-medium text-muted">Sort by<select value={`${sortBy}:${sortOrder}`} onChange={(event) => { const [field, order] = event.target.value.split(":") as ["detectedAt" | "changePercentage", "asc" | "desc"]; setSortBy(field); setSortOrder(order); setPage(1); }} className="mt-1 h-9 w-full rounded-lg border border-line bg-white px-2 text-xs text-ink"><option value="detectedAt:desc">Newest first</option><option value="detectedAt:asc">Oldest first</option><option value="changePercentage:desc">Largest difference</option><option value="changePercentage:asc">Smallest difference</option></select></label>
    </div>
    {error && <p role="alert" className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-700"><CircleAlert size={14} className="mr-1 inline" />{error}</p>}
    <div className="overflow-hidden rounded-xl border border-line bg-white shadow-soft">
      <div className="hidden grid-cols-[1.1fr_1.15fr_120px_130px_150px_130px_85px] gap-3 border-b border-line bg-slate-50/70 px-4 py-2.5 text-[9px] font-semibold uppercase tracking-[.1em] text-muted xl:grid"><span>Website</span><span>Page</span><button type="button" onClick={() => changeSort("changePercentage")} className="flex items-center gap-1 text-left">Difference {sortBy === "changePercentage" && (sortOrder === "asc" ? <ArrowUp size={11} /> : <ArrowDown size={11} />)}</button><span>Comparison</span><button type="button" onClick={() => changeSort("detectedAt")} className="flex items-center gap-1 text-left">Detected {sortBy === "detectedAt" && (sortOrder === "asc" ? <ArrowUp size={11} /> : <ArrowDown size={11} />)}</button><span>Review</span><span /> </div>
      {loading ? <div className="flex min-h-52 items-center justify-center gap-2 text-xs text-muted" aria-live="polite"><LoaderCircle size={16} className="animate-spin" />Loading visual changes</div> : rows.length ? <div className="divide-y divide-line">{rows.map((row) => <article key={row.id} className="grid gap-2 px-4 py-3 xl:grid-cols-[1.1fr_1.15fr_120px_130px_150px_130px_85px] xl:items-center xl:gap-3">
        <div className="min-w-0"><p className="truncate text-xs font-semibold text-ink">{row.website.name}</p><p className="truncate text-[10px] text-muted">{safeHost(row.website.rootUrl)}</p></div>
        <div className="min-w-0"><p className="truncate text-xs text-ink">{row.page.name}</p><p className="truncate text-[10px] text-muted">{row.page.url}</p></div>
        <div className="text-xs font-semibold text-ink">{row.changePercentage === null ? "—" : `${row.changePercentage.toFixed(2)}%`}<span className="block text-[9px] font-normal text-muted">{row.changedPixels ?? "—"} changed pixels</span></div>
        <Status value={row.result} /><div className="text-[10px] text-muted">{new Date(row.detectedAt).toLocaleString()}<span className="mt-0.5 block">{row.viewport.name} · {row.viewport.width}×{row.viewport.height}</span></div>
        <Status value={row.reviewStatus} /><Button asChild variant="outline" size="sm" className="h-8"><Link href={`/comparisons/${row.id}`}>Review <ExternalLink size={12} /></Link></Button>
      </article>)}</div> : <div className="flex min-h-60 flex-col items-center justify-center px-5 text-center"><Activity size={22} className="text-slate-300" /><h2 className="mt-3 text-sm font-semibold text-ink">No visual comparisons found</h2><p className="mt-1 max-w-md text-xs leading-5 text-muted">Run a visual check on a configured page to add real comparison results. Filters only show stored monitoring data.</p></div>}
      {!loading && pageCount > 1 && <footer className="flex items-center justify-between border-t border-line px-4 py-3"><p className="text-[10px] text-muted">Page {page} of {pageCount}</p><div className="flex gap-2"><Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((current) => current - 1)}>Previous</Button><Button variant="outline" size="sm" disabled={page >= pageCount} onClick={() => setPage((current) => current + 1)}>Next</Button></div></footer>}
    </div>
  </section>;
}

function Status({ value }: { value: string }) {
  const good = ["UNCHANGED", "ACKNOWLEDGED", "BASELINE_ACCEPTED"].includes(value);
  const warning = ["PENDING", "NO_BASELINE", "WITHIN_TOLERANCE"].includes(value);
  return <span className={`inline-flex w-fit rounded-full px-2 py-1 text-[9px] font-semibold ${good ? "bg-emerald-50 text-emerald-700" : warning ? "bg-amber-50 text-amber-700" : "bg-red-50 text-red-700"}`}>{value.replaceAll("_", " ")}</span>;
}

function safeHost(value: string): string { try { return new URL(value).host; } catch { return value; } }
