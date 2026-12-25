"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { ArrowLeft, ArrowRight, CalendarClock, Check, Clock3, Globe2, LoaderCircle, RefreshCw, Search } from "lucide-react";
import type { DomainExpirationRecord } from "@sitesentinel/shared-types";
import { Button } from "@/components/ui/button";
import { WebsiteRequestError, websiteRequest } from "@/lib/websites.client";
import { CertificateExpirationSection } from "./certificate-expiration-section";

interface DomainListResponse { domains: DomainExpirationRecord[]; total: number; page: number; pageSize: number; pageCount: number; }
interface DomainJobResponse { jobId: string; status: "PENDING" | "RUNNING" | "RETRYING" | "QUEUED" | "ACTIVE" | "COMPLETED" | "FAILED" | "CANCELLED"; errorCode: string | null; errorSummary: string | null; }

export function DomainExpirationDashboard({ websiteId }: { websiteId?: string } = {}) {
  const router = useRouter();
  const onExpired = useCallback(() => router.replace("/login?reason=expired"), [router]);
  const [result, setResult] = useState<{ key: string; data?: DomainListResponse; error?: string } | null>(null);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const requestKey = `${websiteId ?? ""}:${page}:${search.trim()}`;
  const current = result?.key === requestKey ? result : null;
  const data = current?.data ?? null;
  const loading = !current;

  const load = useCallback(async (nextPage = page, nextSearch = search) => {
    const key = `${websiteId ?? ""}:${nextPage}:${nextSearch.trim()}`;
    const params = new URLSearchParams({ page: String(nextPage), pageSize: "20" });
    if (websiteId) params.set("websiteId", websiteId);
    if (nextSearch.trim()) params.set("search", nextSearch.trim());
    try { const response = await websiteRequest<DomainListResponse>(`/domain-expiration?${params}`); setResult({ key, data: response }); }
    catch (cause) {
      if (cause instanceof WebsiteRequestError && cause.status === 401) router.replace("/login?reason=expired");
      else setResult({ key, error: cause instanceof Error ? cause.message : "Domain information could not be loaded." });
    }
  }, [page, router, search, websiteId]);

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams({ page: String(page), pageSize: "20" });
    if (websiteId) params.set("websiteId", websiteId);
    if (search.trim()) params.set("search", search.trim());
    void websiteRequest<DomainListResponse>(`/domain-expiration?${params}`)
      .then((response) => { if (active) setResult({ key: requestKey, data: response }); })
      .catch((cause: unknown) => {
        if (!active) return;
        if (cause instanceof WebsiteRequestError && cause.status === 401) router.replace("/login?reason=expired");
        else setResult({ key: requestKey, error: cause instanceof Error ? cause.message : "Domain information could not be loaded." });
      });
    return () => { active = false; };
  }, [page, requestKey, router, search, websiteId]);
  function updateSearch(value: string) { setSearch(value); setPage(1); }

  return <section>
    <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div><p className="text-[10px] font-semibold uppercase tracking-[.14em] text-teal">Registration expiry monitoring</p><h1 className="mt-1 text-[25px] font-semibold tracking-[-.04em] text-ink">Domain expiration</h1><p className="mt-1 max-w-2xl text-xs leading-5 text-muted">Registration dates come from RDAP, trusted WHOIS registries or a date you verify manually. SiteSentinel never estimates an expiration date.</p></div>
      <label className="relative block w-full sm:w-72"><span className="sr-only">Search websites and domains</span><Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" /><input value={search} onChange={(event) => updateSearch(event.target.value)} placeholder="Search websites or domains" className="h-10 w-full rounded-lg border border-line bg-white pl-9 pr-3 text-xs outline-none focus:border-teal" /></label>
    </div>
    {current?.error && <p role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-700">{current.error}</p>}
    <div className="overflow-hidden rounded-xl border border-line bg-white shadow-soft">
      <div className="flex items-center justify-between border-b border-line px-4 py-3"><div><h2 className="text-xs font-semibold text-ink">Registered domains</h2><p className="mt-0.5 text-[10px] text-muted">{data?.total ?? 0} domain{data?.total === 1 ? "" : "s"}</p></div>{loading && <LoaderCircle size={15} className="animate-spin text-teal" aria-label="Loading domain information" />}</div>
      {loading && !data ? <div className="flex min-h-44 items-center justify-center gap-2 text-xs text-muted" aria-live="polite"><LoaderCircle size={16} className="animate-spin" />Loading domain information</div> : current?.error ? <div className="px-5 py-12 text-center text-xs text-muted">Domain information could not be loaded. Try again shortly.</div> : data?.domains.length ? <div className="divide-y divide-line">
        {data.domains.map((item) => <DomainCard key={item.website.id} item={item} onChanged={() => void load()} onExpired={() => router.replace("/login?reason=expired")} />)}
      </div> : <div className="px-5 py-12 text-center"><Globe2 size={22} className="mx-auto text-slate-300" /><h3 className="mt-2 text-xs font-semibold text-ink">No registered domains to show</h3><p className="mx-auto mt-1 max-w-md text-[10px] leading-5 text-muted">Add a website with ownership or written authorization, then enable domain monitoring in its settings or record a manually verified expiry date.</p><Link href="/websites" className="mt-3 inline-flex rounded-lg border border-line px-3 py-2 text-[10px] font-semibold text-ink hover:border-teal hover:text-teal">Open websites</Link></div>}
      {data && data.pageCount > 1 && <div className="flex items-center justify-between border-t border-line px-4 py-3"><span className="text-[10px] text-muted">Page {data.page} of {data.pageCount}</span><div className="flex gap-2"><button type="button" onClick={() => setPage((value) => Math.max(1, value - 1))} disabled={page <= 1 || loading} className="inline-flex items-center gap-1 rounded-md border border-line px-2.5 py-1.5 text-[10px] disabled:opacity-40"><ArrowLeft size={12} />Previous</button><button type="button" onClick={() => setPage((value) => Math.min(data.pageCount, value + 1))} disabled={page >= data.pageCount || loading} className="inline-flex items-center gap-1 rounded-md border border-line px-2.5 py-1.5 text-[10px] disabled:opacity-40">Next<ArrowRight size={12} /></button></div></div>}
    </div>
    <CertificateExpirationSection search={search} onExpired={onExpired} websiteId={websiteId} />
    {!websiteId && <div className="mt-4 grid gap-3 sm:grid-cols-2"><InfoCard icon={<Clock3 size={15} />} title="Lookups are cached for 24 hours" detail="RDAP is discovered through the IANA bootstrap registry. When expiration data is missing, a fixed trusted WHOIS destination may be used." /><InfoCard icon={<CalendarClock size={15} />} title="Reminder events are prepared once" detail="Default milestones are 60, 30, 14, 7 and 1 day before expiry, plus expiry. Renewals cancel superseded pending events." /></div>}
  </section>;
}

function DomainCard({ item, onChanged, onExpired }: { item: DomainExpirationRecord; onChanged: () => void; onExpired: () => void }) {
  const [date, setDate] = useState(item.source === "MANUAL" && item.expiresAt ? item.expiresAt.slice(0, 10) : "");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<"refresh" | "manual" | "" >("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [showHistory, setShowHistory] = useState(false);

  async function refresh() {
    setBusy("refresh"); setError(""); setMessage("Domain refresh queued.");
    try {
      const queued = await websiteRequest<{ jobId: string }>(`/websites/${item.website.id}/domain-checks`, "POST");
      for (let attempt = 0; attempt < 24; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 1500));
        const status = await websiteRequest<DomainJobResponse>(`/domain-check-jobs/${queued.jobId}`);
        if (status.status === "COMPLETED") { setMessage("Domain information refreshed."); onChanged(); return; }
        if (status.status === "FAILED" || status.status === "CANCELLED") throw new WebsiteRequestError(status.errorSummary ?? status.errorCode ?? "The domain refresh did not complete.", 400);
      }
      setMessage("The refresh is still running. Reload this page later to see the result.");
    } catch (cause) {
      if (cause instanceof WebsiteRequestError && cause.status === 401) onExpired();
      else setError(cause instanceof Error ? cause.message : "Domain information could not be refreshed.");
    } finally { setBusy(""); }
  }

  async function saveManual(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy("manual"); setError(""); setMessage("");
    try {
      await websiteRequest(`/websites/${item.website.id}/domain-expiration`, "PUT", { expiresAt: date, note: note.trim() || undefined });
      setMessage("Manual expiration date saved with your verification history."); setNote(""); onChanged();
    } catch (cause) {
      if (cause instanceof WebsiteRequestError && cause.status === 401) onExpired();
      else setError(cause instanceof Error ? cause.message : "Manual date could not be saved.");
    } finally { setBusy(""); }
  }

  return <article className="px-4 py-4">
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-start">
      <div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><h3 className="text-sm font-semibold text-ink">{item.domain}</h3><StatusPill status={item.status} /><span className="rounded-full bg-slate-100 px-2 py-0.5 text-[9px] font-semibold text-slate-600">{item.source}</span></div><p className="mt-1 text-[10px] text-muted">{item.website.name} · {item.website.rootUrl}</p>
        <dl className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-4"><Detail label="Expiration" value={item.expiresAt ? formatDate(item.expiresAt) : "Not available"} /><Detail label="Remaining" value={item.status === "EXPIRED" || (item.daysRemaining !== null && item.daysRemaining < 0) ? "Expired" : item.daysRemaining === null ? "—" : `${item.daysRemaining} day${item.daysRemaining === 1 ? "" : "s"}`} /><Detail label="Registrar" value={item.registrar ?? "Not reported"} /><Detail label="Registration date" value={item.registeredAt ? formatDate(item.registeredAt) : "Not reported"} /></dl>
        <p className="mt-2 text-[9px] text-muted">Last checked: {item.lastCheckedAt ? formatDateTime(item.lastCheckedAt) : "Never"}{item.lastErrorCode ? ` · ${item.lastErrorCode.replaceAll("_", " ").toLowerCase()}` : ""}</p>
      </div>
      <Button size="sm" variant="outline" onClick={() => void refresh()} disabled={busy !== "" || item.website.status !== "ACTIVE"}><RefreshCw size={13} className={busy === "refresh" ? "animate-spin" : ""} />{busy === "refresh" ? "Refreshing…" : "Refresh domain information"}</Button>
    </div>
    {item.domainStatuses.length > 0 && <p className="mt-3 text-[9px] text-muted">Registry status: {item.domainStatuses.join(", ")}</p>}
    <form onSubmit={(event) => void saveManual(event)} className="mt-4 grid gap-2 rounded-lg border border-line bg-slate-50 p-3 sm:grid-cols-[180px_minmax(0,1fr)_auto] sm:items-end">
      <label className="text-[10px] font-medium text-ink">Manually verified expiry date<input type="date" value={date} onChange={(event) => setDate(event.target.value)} required className="mt-1 h-9 w-full rounded-md border border-line bg-white px-2.5 text-xs outline-none focus:border-teal" /></label>
      <label className="text-[10px] font-medium text-ink">Verification note<input value={note} onChange={(event) => setNote(event.target.value)} maxLength={1000} placeholder="Optional source or confirmation note" className="mt-1 h-9 w-full rounded-md border border-line bg-white px-2.5 text-xs outline-none focus:border-teal" /></label>
      <Button size="sm" type="submit" disabled={busy !== ""}><Check size={13} />{busy === "manual" ? "Saving…" : "Save verified date"}</Button>
    </form>
    {item.manualVerification && <p className="mt-2 text-[9px] text-muted">Manual date verified {formatDateTime(item.manualVerification.verifiedAt)}{item.manualVerification.verifiedBy ? ` by ${item.manualVerification.verifiedBy.displayName}` : ""}. Earlier manual entries remain in history.</p>}
    {(error || message) && <p role={error ? "alert" : "status"} className={`mt-3 rounded-md px-2.5 py-2 text-[10px] ${error ? "bg-red-50 text-red-700" : "bg-emerald-50 text-emerald-700"}`}>{error || message}</p>}
    <button type="button" className="mt-3 text-[10px] font-semibold text-teal hover:underline" onClick={() => setShowHistory((open) => !open)}>{showHistory ? "Hide lookup history" : `View lookup history (${item.history.length})`}</button>
    {showHistory && <div className="mt-2 overflow-x-auto rounded-lg border border-line"><table className="w-full min-w-[600px] text-left text-[10px]"><thead className="bg-slate-50 text-muted"><tr><th className="px-3 py-2 font-medium">Checked</th><th className="px-3 py-2 font-medium">Source</th><th className="px-3 py-2 font-medium">Expiration</th><th className="px-3 py-2 font-medium">Status</th><th className="px-3 py-2 font-medium">Note</th></tr></thead><tbody className="divide-y divide-line">{item.history.map((check) => <tr key={check.id}><td className="px-3 py-2">{formatDateTime(check.checkedAt)}</td><td className="px-3 py-2">{check.source}</td><td className="px-3 py-2">{check.expiresAt ? formatDate(check.expiresAt) : "—"}</td><td className="px-3 py-2">{check.status}</td><td className="max-w-64 truncate px-3 py-2">{check.verificationNote ?? check.errorCode ?? "—"}</td></tr>)}</tbody></table></div>}
  </article>;
}

function Detail({ label, value }: { label: string; value: string }) { return <div className="min-w-0"><dt className="text-[9px] uppercase tracking-wide text-muted">{label}</dt><dd className="mt-1 truncate text-[10px] font-semibold text-ink">{value}</dd></div>; }
function StatusPill({ status }: { status: DomainExpirationRecord["status"] }) { const style = status === "ACTIVE" ? "bg-emerald-50 text-emerald-700" : status === "EXPIRING" ? "bg-amber-50 text-amber-800" : status === "EXPIRED" ? "bg-red-50 text-red-700" : "bg-slate-100 text-slate-500"; return <span className={`rounded-full px-2 py-0.5 text-[9px] font-semibold ${style}`}>{status === "EXPIRING" ? "Expiring soon" : status}</span>; }
function InfoCard({ icon, title, detail }: { icon: React.ReactNode; title: string; detail: string }) { return <div className="rounded-xl border border-line bg-white p-4"><div className="flex items-center gap-2 text-teal">{icon}<h2 className="text-[11px] font-semibold text-ink">{title}</h2></div><p className="mt-2 text-[10px] leading-5 text-muted">{detail}</p></div>; }
function formatDate(value: string): string { return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone: "UTC" }).format(new Date(value)); }
function formatDateTime(value: string): string { return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(value)); }
