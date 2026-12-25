"use client";

import { useCallback, useEffect, useState } from "react";
import { ArrowLeft, ArrowRight, ChevronDown, ChevronUp, CircleAlert, LoaderCircle, RefreshCw, ShieldCheck } from "lucide-react";
import type { CertificateExpirationRecord } from "@sitesentinel/shared-types";
import { Button } from "@/components/ui/button";
import { WebsiteRequestError, websiteRequest } from "@/lib/websites.client";

interface CertificateListResponse { certificates: CertificateExpirationRecord[]; total: number; page: number; pageSize: number; pageCount: number; }
interface CertificateJobResponse { jobId: string; status: "PENDING" | "RUNNING" | "RETRYING" | "QUEUED" | "ACTIVE" | "COMPLETED" | "FAILED" | "CANCELLED"; errorCode: string | null; errorSummary: string | null; }

export function CertificateExpirationSection({ search, onExpired, websiteId }: { search: string; onExpired: () => void; websiteId?: string }) {
  const [result, setResult] = useState<{ key: string; data?: CertificateListResponse; error?: string } | null>(null);
  const [pageState, setPageState] = useState({ search, page: 1 });
  const page = pageState.search === search ? pageState.page : 1;
  const key = `${page}:${search.trim()}`;
  const current = result?.key === key ? result : null;
  const data = current?.data ?? null;
  const loading = !current;

  const load = useCallback(async () => {
    const params = certificateParams(page, search, websiteId);
    try { setResult({ key, data: await websiteRequest<CertificateListResponse>(`/certificate-expiration?${params}`) }); }
    catch (cause) {
      if (cause instanceof WebsiteRequestError && cause.status === 401) onExpired();
      else setResult({ key, error: cause instanceof Error ? cause.message : "Certificate information could not be loaded." });
    }
  }, [key, onExpired, page, search, websiteId]);

  useEffect(() => {
    let active = true;
    const params = certificateParams(page, search, websiteId);
    void websiteRequest<CertificateListResponse>(`/certificate-expiration?${params}`)
      .then((response) => { if (active) setResult({ key, data: response }); })
      .catch((cause: unknown) => {
        if (!active) return;
        if (cause instanceof WebsiteRequestError && cause.status === 401) onExpired();
        else setResult({ key, error: cause instanceof Error ? cause.message : "Certificate information could not be loaded." });
      });
    return () => { active = false; };
  }, [key, onExpired, page, search, websiteId]);

  return <section className="mt-6 overflow-hidden rounded-xl border border-indigo-200 bg-white shadow-soft" aria-labelledby="certificate-heading">
    <div className="flex items-center justify-between gap-3 border-b border-indigo-100 bg-indigo-50/60 px-4 py-3">
      <div className="flex items-center gap-2.5"><span className="rounded-lg bg-indigo-100 p-2 text-indigo-700"><ShieldCheck size={16} /></span><div><h2 id="certificate-heading" className="text-xs font-semibold text-ink">SSL/TLS certificates</h2><p className="mt-0.5 text-[10px] text-muted">TLS trust, hostname verification and certificate validity are tracked separately from domain registration.</p></div></div>
      {loading && <LoaderCircle size={15} className="animate-spin text-indigo-600" aria-label="Loading certificate information" />}
    </div>
    {current?.error && <p role="alert" className="m-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-700">{current.error}</p>}
    {loading && !data ? <div className="flex min-h-32 items-center justify-center gap-2 text-xs text-muted" aria-live="polite"><LoaderCircle size={16} className="animate-spin" />Loading certificate information</div> : current?.error ? <div className="px-5 py-8 text-center text-xs text-muted">Certificate information could not be loaded. Try again shortly.</div> : data?.certificates.length ? <div><div className="divide-y divide-indigo-100">{data.certificates.map((record) => <CertificateCard key={record.website.id} record={record} onChanged={() => void load()} onExpired={onExpired} />)}</div>{data.pageCount > 1 && <div className="flex items-center justify-between border-t border-indigo-100 px-4 py-3"><span className="text-[10px] text-muted">Page {data.page} of {data.pageCount}</span><div className="flex gap-2"><button type="button" onClick={() => setPageState({ search, page: Math.max(1, page - 1) })} disabled={page <= 1 || loading} className="inline-flex items-center gap-1 rounded-md border border-line px-2.5 py-1.5 text-[10px] disabled:opacity-40"><ArrowLeft size={12} />Previous</button><button type="button" onClick={() => setPageState({ search, page: Math.min(data.pageCount, page + 1) })} disabled={page >= data.pageCount || loading} className="inline-flex items-center gap-1 rounded-md border border-line px-2.5 py-1.5 text-[10px] disabled:opacity-40">Next<ArrowRight size={12} /></button></div></div>}</div> : <div className="px-5 py-9 text-center"><ShieldCheck size={22} className="mx-auto text-indigo-300" /><h3 className="mt-2 text-xs font-semibold text-ink">No SSL certificate checks yet</h3><p className="mx-auto mt-1 max-w-md text-[10px] leading-5 text-muted">Enable certificate monitoring for an authorized HTTPS website in its settings. Certificate inspections use TLS without sending an HTTP request.</p></div>}
  </section>;
}

function CertificateCard({ record, onChanged, onExpired }: { record: CertificateExpirationRecord; onChanged: () => void; onExpired: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [showHistory, setShowHistory] = useState(false);

  async function refresh() {
    setBusy(true); setError(""); setMessage("Certificate inspection queued.");
    try {
      const queued = await websiteRequest<{ jobId: string }>(`/websites/${record.website.id}/certificate-checks`, "POST");
      for (let attempt = 0; attempt < 30; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 500));
        const status = await websiteRequest<CertificateJobResponse>(`/certificate-check-jobs/${queued.jobId}`);
        if (status.status === "COMPLETED") { setMessage("Certificate information refreshed."); onChanged(); return; }
        if (status.status === "FAILED" || status.status === "CANCELLED") throw new WebsiteRequestError(status.errorSummary ?? status.errorCode ?? "The certificate inspection did not complete.", 400);
      }
      setMessage("The certificate inspection is still running. Reload this page later to see the result.");
    } catch (cause) {
      if (cause instanceof WebsiteRequestError && cause.status === 401) onExpired();
      else setError(cause instanceof Error ? cause.message : "Certificate information could not be refreshed.");
    } finally { setBusy(false); }
  }

  return <article className="px-4 py-4">
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-start">
      <div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><h3 className="text-sm font-semibold text-ink">{record.hostname}</h3><CertificateStatusPill status={record.status} /><span className={`rounded-full px-2 py-0.5 text-[9px] font-semibold ${record.verified ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-600"}`}>{record.verified ? "Verified" : "Not verified"}</span></div>
        <p className="mt-1 text-[10px] text-muted">{record.website.name} · {record.website.rootUrl}</p>
        <dl className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-4"><Detail label="Issuer" value={record.issuer ?? "Not available"} /><Detail label="Valid from" value={record.notBefore ? formatDate(record.notBefore) : "Not available"} /><Detail label="Valid until" value={record.notAfter ? formatDate(record.notAfter) : "Not available"} /><Detail label="Remaining" value={record.status === "EXPIRED" ? "Expired" : record.daysRemaining === null ? "—" : record.daysRemaining < 0 ? `Expired ${Math.abs(record.daysRemaining)} days ago` : `${record.daysRemaining} day${record.daysRemaining === 1 ? "" : "s"}`} /></dl>
        <dl className="mt-2 grid gap-2 sm:grid-cols-2"><Detail label="Subject" value={record.subject ?? "Not available"} /><Detail label="TLS protocol" value={record.tlsProtocol ?? "Not available"} /><Detail label="Fingerprint (SHA-256)" value={record.fingerprint ?? "Not available"} /><Detail label="Subject alternative names" value={record.subjectAltNames.length ? record.subjectAltNames.join(", ") : "Not reported"} /></dl>
        <p className="mt-2 text-[9px] text-muted">Last checked: {record.lastCheckedAt ? formatDateTime(record.lastCheckedAt) : "Never"}</p>
        {record.verificationError && <p className="mt-2 flex items-start gap-1.5 rounded-md bg-amber-50 px-2.5 py-2 text-[10px] text-amber-800"><CircleAlert size={13} className="mt-0.5 shrink-0" /><span><span className="font-semibold">Verification detail:</span> {record.verificationError}</span></p>}
      </div>
      <Button size="sm" variant="outline" onClick={() => void refresh()} disabled={busy || record.website.status !== "ACTIVE" || !record.enabled}><RefreshCw size={13} className={busy ? "animate-spin" : ""} />{busy ? "Checking…" : "Refresh certificate"}</Button>
    </div>
    {(error || message) && <p role={error ? "alert" : "status"} className={`mt-3 rounded-md px-2.5 py-2 text-[10px] ${error ? "bg-red-50 text-red-700" : "bg-indigo-50 text-indigo-700"}`}>{error || message}</p>}
    <button type="button" className="mt-3 inline-flex items-center gap-1 text-[10px] font-semibold text-indigo-700 hover:underline" onClick={() => setShowHistory((open) => !open)}>{showHistory ? <ChevronUp size={12} /> : <ChevronDown size={12} />}{showHistory ? "Hide certificate history" : `View certificate history (${record.history.length})`}</button>
    {showHistory && <div className="mt-2 overflow-x-auto rounded-lg border border-indigo-100"><table className="w-full min-w-[700px] text-left text-[10px]"><thead className="bg-indigo-50/70 text-muted"><tr><th className="px-3 py-2 font-medium">Checked</th><th className="px-3 py-2 font-medium">Status</th><th className="px-3 py-2 font-medium">Issuer</th><th className="px-3 py-2 font-medium">Valid until</th><th className="px-3 py-2 font-medium">Fingerprint</th><th className="px-3 py-2 font-medium">Verification</th></tr></thead><tbody className="divide-y divide-indigo-100">{record.history.map((check) => <tr key={check.id}><td className="px-3 py-2">{formatDateTime(check.checkedAt)}</td><td className="px-3 py-2">{check.status.replaceAll("_", " ")}</td><td className="max-w-40 truncate px-3 py-2">{check.issuer ?? "—"}</td><td className="px-3 py-2">{check.notAfter ? formatDate(check.notAfter) : "—"}</td><td className="max-w-40 truncate px-3 py-2 font-mono">{check.fingerprint ?? "—"}</td><td className="px-3 py-2">{check.verified ? "Verified" : check.verificationError ?? "Not verified"}</td></tr>)}</tbody></table></div>}
  </article>;
}

function Detail({ label, value }: { label: string; value: string }) { return <div className="min-w-0"><dt className="text-[9px] uppercase tracking-wide text-muted">{label}</dt><dd title={value} className="mt-1 truncate text-[10px] font-semibold text-ink">{value}</dd></div>; }
function CertificateStatusPill({ status }: { status: CertificateExpirationRecord["status"] }) {
  const style = status === "VALID" ? "bg-emerald-50 text-emerald-700" : status === "EXPIRING_SOON" ? "bg-amber-50 text-amber-800" : ["EXPIRED", "HOSTNAME_MISMATCH", "UNTRUSTED", "CONNECTION_FAILED"].includes(status) ? "bg-red-50 text-red-700" : "bg-slate-100 text-slate-600";
  return <span className={`rounded-full px-2 py-0.5 text-[9px] font-semibold ${style}`}>{status.replaceAll("_", " ")}</span>;
}
function formatDate(value: string): string { return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone: "UTC" }).format(new Date(value)); }
function formatDateTime(value: string): string { return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(value)); }
function certificateParams(page: number, search: string, websiteId?: string): URLSearchParams { const params = new URLSearchParams({ page: String(page), pageSize: "20" }); if (search.trim()) params.set("search", search.trim()); if (websiteId) params.set("websiteId", websiteId); return params; }
