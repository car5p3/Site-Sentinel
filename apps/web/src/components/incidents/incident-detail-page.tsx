"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { ArrowLeft, CircleAlert, Clock3, ExternalLink, LoaderCircle, ShieldCheck, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Severity, Status, label } from "./incidents-page";
import { websiteRequest, WebsiteRequestError } from "@/lib/websites.client";

interface Incident {
  id: string; type: string; severity: string; status: string; title: string; details: string | null;
  occurrenceCount: number; failureCount: number; detectedAt: string; lastDetectedAt: string; acknowledgedAt: string | null;
  acknowledgedBy: { displayName: string } | null; resolvedAt: string | null; resolvedBy: { displayName: string } | null; durationMs: number;
  website: { id: string; name: string; rootUrl: string }; page: { id: string; name: string; url: string } | null;
}
interface TimelineEvent {
  id: string; type: string; summary: string; details: unknown; createdAt: string; actor: { displayName: string } | null;
  monitoringJob: { id: string; type: string; status: string; scheduledFor: string; durationMs: number | null; errorCode: string | null; errorSummary: string | null } | null;
  visualComparison: { id: string; result: string; changePercentage: number | null; changedPixels: string | null; completedAt: string; images: { actual: string | null; difference: string | null; overlay: string | null } } | null;
  screenshot: { id: string; width: number; height: number; capturedAt: string; available: boolean; url: string | null } | null;
  uptimeCheck: { status: string; httpStatusCode: number | null; responseTimeMs: number | null; errorCode: string | null; keywordMatched: boolean | null; checkedAt: string } | null;
  domainCheck: { domain: string; status: string; lookupSource: string; expiresAt: string | null; checkedAt: string; errorCode: string | null } | null;
  certificateCheck: { hostname: string; status: string; notAfter: string | null; daysRemaining: number | null; verified: boolean; verificationError: string | null; checkedAt: string } | null;
}
interface DetailResponse { incident: Incident; timeline: TimelineEvent[]; }

export function IncidentDetailPage({ incidentId }: { incidentId: string }) {
  const router = useRouter();
  const [data, setData] = useState<DetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");

  const load = useCallback(async () => {
    try {
      const response = await websiteRequest<DetailResponse>(`/incidents/${incidentId}`);
      setData(response); setError("");
    } catch (cause) {
      if (cause instanceof WebsiteRequestError && cause.status === 401) router.replace("/login?reason=expired");
      else setError(cause instanceof Error ? cause.message : "Incident details could not be loaded.");
    } finally { setLoading(false); }
  }, [incidentId, router]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  async function act(action: "acknowledge" | "resolve") {
    setWorking(true); setError("");
    try {
      await websiteRequest(`/incidents/${incidentId}/${action}`, "POST", { note: note.trim() });
      setNote(""); await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "The incident action could not be completed."); }
    finally { setWorking(false); }
  }

  if (loading) return <div className="flex min-h-64 items-center justify-center gap-2 text-xs text-muted" aria-live="polite"><LoaderCircle size={16} className="animate-spin" />Loading incident</div>;
  if (!data) return <section className="rounded-xl border border-line bg-white px-5 py-12 text-center"><CircleAlert size={21} className="mx-auto text-amber-600" /><h1 className="mt-3 text-sm font-semibold text-ink">Incident unavailable</h1><p role="alert" className="mt-1 text-xs text-muted">{error || "This incident does not exist or is not accessible."}</p><Button asChild variant="outline" className="mt-4"><Link href="/incidents"><ArrowLeft size={13} />All incidents</Link></Button></section>;
  const incident = data.incident;

  return <section>
    <Link href="/incidents" className="mb-3 inline-flex items-center gap-1 text-[10px] font-medium text-muted hover:text-ink"><ArrowLeft size={12} />All incidents</Link>
    <header className="mb-4 rounded-xl border border-line bg-white p-4 shadow-soft md:p-5">
      <div className="flex flex-col gap-4 xl:flex-row xl:items-start xl:justify-between">
        <div className="min-w-0"><div className="mb-2 flex flex-wrap items-center gap-2"><Severity value={incident.severity} /><Status value={incident.status} /><span className="text-[9px] font-semibold uppercase tracking-wide text-muted">{label(incident.type)}</span></div><h1 className="text-[23px] font-semibold tracking-[-.04em] text-ink">{incident.title}</h1><p className="mt-1 text-xs text-muted">{incident.website.name}{incident.page ? ` · ${incident.page.name}` : ""}</p>{incident.page && <a href={incident.page.url} target="_blank" rel="noreferrer" className="mt-1 block truncate text-xs text-teal hover:underline">{incident.page.url}</a>}{incident.details && <p className="mt-3 max-w-3xl text-xs leading-5 text-slate-600">{incident.details}</p>}</div>
        {incident.status !== "RESOLVED" && <div className="w-full max-w-md rounded-lg border border-line bg-slate-50/80 p-3"><label className="text-[10px] font-medium text-muted">Action note <span className="font-normal">(optional)</span><textarea value={note} maxLength={1000} onChange={(event) => setNote(event.target.value)} rows={2} className="mt-1 w-full rounded-lg border border-line bg-white px-3 py-2 text-xs text-ink outline-none focus:border-teal" placeholder="Add context to the incident timeline" /></label><div className="mt-2 flex flex-wrap gap-2">{incident.status === "OPEN" && <Button size="sm" variant="outline" disabled={working} onClick={() => void act("acknowledge")}>{working ? <LoaderCircle size={12} className="animate-spin" /> : <ShieldCheck size={12} />}Acknowledge</Button>}<Button size="sm" disabled={working} onClick={() => void act("resolve")}>{working ? <LoaderCircle size={12} className="animate-spin" /> : <ShieldCheck size={12} />}Resolve incident</Button></div></div>}
      </div>
      {error && <p role="alert" className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700"><CircleAlert size={13} className="mr-1 inline" />{error}</p>}
      <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4"><Metric label="Detected" value={new Date(incident.detectedAt).toLocaleString()} /><Metric label="Last detected" value={new Date(incident.lastDetectedAt).toLocaleString()} /><Metric label="Occurrences" value={String(incident.occurrenceCount)} /><Metric label="Duration" value={formatDuration(incident.durationMs)} /></div>
      {(incident.acknowledgedBy || incident.resolvedBy) && <p className="mt-3 text-[10px] text-muted">{incident.acknowledgedBy ? `Acknowledged by ${incident.acknowledgedBy.displayName}${incident.acknowledgedAt ? ` on ${new Date(incident.acknowledgedAt).toLocaleString()}` : ""}` : ""}{incident.acknowledgedBy && incident.resolvedBy ? " · " : ""}{incident.resolvedBy ? `Resolved by ${incident.resolvedBy.displayName}` : ""}</p>}
    </header>

    <div className="grid gap-4 xl:grid-cols-[minmax(0,1.4fr)_minmax(280px,.8fr)]">
      <section className="rounded-xl border border-line bg-white shadow-soft"><div className="border-b border-line px-4 py-3"><h2 className="text-sm font-semibold text-ink">Incident timeline</h2><p className="mt-0.5 text-[10px] text-muted">Monitoring events and user actions in order.</p></div>{data.timeline.length ? <ol className="divide-y divide-line">{data.timeline.map((event) => <li key={event.id} className="flex gap-3 px-4 py-3"><div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-600">{event.type === "RECOVERED" || event.type === "RESOLVED" ? <ShieldCheck size={14} /> : event.type === "ACKNOWLEDGED" ? <Clock3 size={14} /> : <TriangleAlert size={14} />}</div><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center justify-between gap-2"><p className="text-[10px] font-semibold uppercase tracking-wide text-muted">{label(event.type)}{event.actor ? ` · ${event.actor.displayName}` : " · SiteSentinel"}</p><time className="text-[9px] text-muted">{new Date(event.createdAt).toLocaleString()}</time></div><p className="mt-1 text-xs leading-5 text-ink">{event.summary}</p>{event.uptimeCheck && <p className="mt-1 text-[10px] text-muted">HTTP {event.uptimeCheck.httpStatusCode ?? "—"} · {event.uptimeCheck.responseTimeMs ?? "—"} ms · {event.uptimeCheck.errorCode ?? event.uptimeCheck.status}{event.uptimeCheck.keywordMatched === false ? " · keywords missing" : ""}</p>}{event.domainCheck && <p className="mt-1 text-[10px] text-muted">{event.domainCheck.domain} · {event.domainCheck.lookupSource} · expires {event.domainCheck.expiresAt ? new Date(event.domainCheck.expiresAt).toLocaleDateString() : "unknown"}</p>}{event.certificateCheck && <p className="mt-1 text-[10px] text-muted">{event.certificateCheck.hostname} · {event.certificateCheck.status} · {event.certificateCheck.daysRemaining ?? "—"} days remaining</p>}{event.visualComparison && <p className="mt-1 text-[10px] text-muted">{event.visualComparison.result} · {event.visualComparison.changePercentage?.toFixed(2) ?? "—"}% · {event.visualComparison.changedPixels ?? "—"} pixels</p>}{event.monitoringJob && <p className="mt-1 text-[10px] text-muted">Job {event.monitoringJob.type} · {event.monitoringJob.status}{event.monitoringJob.durationMs !== null ? ` · ${event.monitoringJob.durationMs} ms` : ""}{event.monitoringJob.errorCode ? ` · ${event.monitoringJob.errorCode}` : ""}</p>}{event.monitoringJob?.errorSummary && <p className="mt-1 text-[10px] text-muted">{event.monitoringJob.errorSummary}</p>}{event.screenshot?.url && <a href={event.screenshot.url} target="_blank" rel="noreferrer" className="mt-2 inline-flex items-center gap-1 text-[10px] font-medium text-teal hover:underline">Open related screenshot ({event.screenshot.width}×{event.screenshot.height}) <ExternalLink size={11} /></a>}{event.visualComparison?.images.actual && <div className="mt-2 flex flex-wrap gap-2">{[["Actual screenshot", event.visualComparison.images.actual], ["Difference", event.visualComparison.images.difference], ["Overlay", event.visualComparison.images.overlay]].filter(([, url]) => Boolean(url)).map(([name, url]) => <a key={name as string} href={url as string} target="_blank" rel="noreferrer" className="rounded-md border border-line px-2 py-1 text-[9px] font-medium text-teal hover:bg-slate-50">{name as string} <ExternalLink size={10} className="inline" /></a>)}</div>}</div></li>)}</ol> : <p className="p-5 text-xs text-muted">No timeline events have been recorded.</p>}</section>
      <aside className="space-y-4"><div className="rounded-xl border border-line bg-white p-4 shadow-soft"><h2 className="text-sm font-semibold text-ink">Website</h2><p className="mt-2 text-xs font-medium text-ink">{incident.website.name}</p><p className="mt-0.5 truncate text-[10px] text-muted">{incident.website.rootUrl}</p>{incident.page && <><p className="mt-3 text-[10px] font-semibold uppercase tracking-wide text-muted">Page</p><p className="mt-1 text-xs font-medium text-ink">{incident.page.name}</p><a href={incident.page.url} target="_blank" rel="noreferrer" className="mt-0.5 block truncate text-[10px] text-teal hover:underline">{incident.page.url}</a></>}</div><div className="rounded-xl border border-line bg-white p-4 shadow-soft"><h2 className="text-sm font-semibold text-ink">Related screenshots</h2>{data.timeline.some((event) => event.screenshot?.url || event.visualComparison?.images.actual) ? <div className="mt-2 space-y-2">{data.timeline.filter((event) => event.screenshot?.url || event.visualComparison?.images.actual).map((event) => <div key={event.id} className="rounded-lg border border-line p-2"><p className="text-[10px] font-medium text-ink">{event.visualComparison ? `Comparison · ${event.visualComparison.result}` : "Screenshot"}</p><p className="mt-0.5 text-[9px] text-muted">{new Date(event.createdAt).toLocaleString()}</p>{(event.screenshot?.url || event.visualComparison?.images.actual) && <a href={(event.screenshot?.url || event.visualComparison?.images.actual)!} target="_blank" rel="noreferrer" className="mt-2 block rounded bg-slate-50 px-2 py-1 text-[10px] text-teal hover:underline">Open image <ExternalLink size={10} className="inline" /></a>}</div>)}</div> : <p className="mt-2 text-xs text-muted">No screenshot evidence is attached to this incident.</p>}</div></aside>
    </div>
  </section>;
}

function Metric({ label, value }: { label: string; value: string }) { return <div className="min-w-0 rounded-lg border border-line bg-slate-50/70 px-3 py-2"><p className="text-[9px] font-medium uppercase tracking-wide text-muted">{label}</p><p className="mt-1 truncate text-[10px] font-semibold text-ink">{value}</p></div>; }
function formatDuration(milliseconds: number): string { const seconds = Math.floor(milliseconds / 1000); const days = Math.floor(seconds / 86400); const hours = Math.floor((seconds % 86400) / 3600); const minutes = Math.floor((seconds % 3600) / 60); return days ? `${days}d ${hours}h` : hours ? `${hours}h ${minutes}m` : `${minutes}m`; }
