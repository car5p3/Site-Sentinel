"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { CircleAlert, Clock3, LoaderCircle, Play, RefreshCw } from "lucide-react";
import type { VisualCaptureHistoryItem, VisualComparisonRecord, WebsitePageRecord } from "@sitesentinel/shared-types";
import { Button } from "@/components/ui/button";
import { websiteRequest, WebsiteRequestError } from "@/lib/websites.client";

export function VisualCapturePanel({ websiteId, page }: { websiteId: string; page: WebsitePageRecord }) {
  const router = useRouter();
  const viewports = page.monitorConfig?.viewports.map(({ viewport }) => viewport) ?? [];
  const [selectedViewportIds, setSelectedViewportIds] = useState<string[]>(() => viewports.map(({ id }) => id));
  const [jobs, setJobs] = useState<VisualCaptureHistoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [refreshingPreview, setRefreshingPreview] = useState(false);
  const [previewUrl, setPreviewUrl] = useState("");
  const [error, setError] = useState("");
  const [statusMessage, setStatusMessage] = useState("");

  const refreshHistory = useCallback(async () => {
    try {
      const result = await websiteRequest<{ jobs: VisualCaptureHistoryItem[] }>(`/websites/${websiteId}/pages/${page.id}/visual-checks`);
      setJobs(result.jobs);
      setError("");
    } catch (cause) {
      if (cause instanceof WebsiteRequestError && cause.status === 401) router.replace("/login?reason=expired");
      else setError(cause instanceof Error ? cause.message : "Visual capture history could not be loaded.");
    } finally { setLoading(false); }
  }, [page.id, router, websiteId]);

  useEffect(() => {
    const timer = setTimeout(() => { void refreshHistory(); }, 0);
    return () => clearTimeout(timer);
  }, [refreshHistory]);

  const latestJob = jobs[0];
  const busyOnServer = latestJob?.status === "PENDING" || latestJob?.status === "RUNNING" || latestJob?.status === "RETRYING" || latestJob?.status === "QUEUED" || latestJob?.status === "ACTIVE";
  const latestScreenshot = useMemo(() => jobs.flatMap((job) => job.screenshots).find((screenshot) => !screenshot.storageDeletedAt) ?? null, [jobs]);

  useEffect(() => {
    if (!busyOnServer) return;
    const timer = setInterval(() => { void refreshHistory(); }, 2000);
    return () => clearInterval(timer);
  }, [busyOnServer, refreshHistory]);

  const loadPreview = useCallback(async () => {
    if (!latestScreenshot) { setPreviewUrl(""); return; }
    setRefreshingPreview(true);
    try {
      const result = await websiteRequest<{ url: string }>(`/websites/${websiteId}/screenshots/${latestScreenshot.id}/download-url`);
      setPreviewUrl(result.url);
    } catch (cause) {
      if (cause instanceof WebsiteRequestError && cause.status === 401) router.replace("/login?reason=expired");
      else setError(cause instanceof Error ? cause.message : "The screenshot preview could not be opened.");
      setPreviewUrl("");
    } finally { setRefreshingPreview(false); }
  }, [latestScreenshot, router, websiteId]);

  useEffect(() => {
    const timer = setTimeout(() => { void loadPreview(); }, 0);
    return () => clearTimeout(timer);
  }, [loadPreview]);

  async function runCapture() {
    if (!selectedViewportIds.length || running || busyOnServer) return;
    setRunning(true);
    setError("");
    setStatusMessage("");
    try {
      const result = await websiteRequest<{ jobId: string }>(`/websites/${websiteId}/pages/${page.id}/visual-checks`, "POST", { viewportIds: selectedViewportIds });
      setStatusMessage(`Visual check queued (${result.jobId.slice(0, 8)}).`);
      await refreshHistory();
    } catch (cause) {
      if (cause instanceof WebsiteRequestError && cause.status === 401) router.replace("/login?reason=expired");
      else setError(cause instanceof Error ? cause.message : "The visual check could not be queued.");
    } finally { setRunning(false); }
  }

  return <section aria-labelledby={`capture-title-${page.id}`} className="border-t border-line bg-slate-50/60 px-3 py-3 sm:px-4">
    <div className="flex flex-col gap-3 xl:flex-row xl:items-start xl:justify-between">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2"><h3 id={`capture-title-${page.id}`} className="text-[11px] font-semibold text-ink">Visual check · {page.name}</h3><StatusBadge status={latestJob?.status} loading={loading} /></div>
        <p className="mt-1 truncate text-[10px] text-muted">{page.url}</p>
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[10px] text-muted">
          <span className="inline-flex items-center gap-1"><Clock3 size={11} />Last screenshot {latestScreenshot ? new Date(latestScreenshot.capturedAt).toLocaleString() : "not captured yet"}</span>
          {latestScreenshot && <span>{latestScreenshot.width} × {latestScreenshot.height}</span>}
          {latestJob?.durationMs !== null && latestJob?.durationMs !== undefined && <span>Capture {latestJob.durationMs} ms</span>}
        </div>
      </div>
      <div className="flex flex-col gap-2 xl:w-80">
        {viewports.length ? <fieldset disabled={running || busyOnServer} className="flex flex-wrap gap-x-3 gap-y-1.5">
          <legend className="mb-1 text-[10px] font-medium text-ink">Capture viewports</legend>
          {viewports.map((viewport) => <label key={viewport.id} htmlFor={`capture-${page.id}-${viewport.id}`} className="inline-flex items-center gap-1.5 text-[10px] text-muted">
            <input id={`capture-${page.id}-${viewport.id}`} type="checkbox" checked={selectedViewportIds.includes(viewport.id)} onChange={(event) => setSelectedViewportIds((current) => event.target.checked ? [...new Set([...current, viewport.id])] : current.filter((id) => id !== viewport.id))} className="h-3.5 w-3.5 accent-teal" />
            {viewport.name}
          </label>)}
        </fieldset> : <p className="text-[10px] text-muted">Configure one or more viewports before capturing this page.</p>}
        <Button size="sm" onClick={() => void runCapture()} disabled={!viewports.length || !selectedViewportIds.length || running || busyOnServer || !page.enabled}>
          {running || busyOnServer ? <LoaderCircle size={13} className="animate-spin" /> : latestJob?.status === "FAILED" ? <RefreshCw size={13} /> : <Play size={13} />}
          {running || busyOnServer ? (latestJob?.status === "RUNNING" || latestJob?.status === "ACTIVE" ? "Capturing…" : latestJob?.status === "RETRYING" ? "Retrying…" : "Queued…") : latestJob?.status === "FAILED" ? "Retry capture" : "Run Visual Check"}
        </Button>
      </div>
      {previewUrl && latestScreenshot && <div className="w-full max-w-md overflow-hidden rounded-lg border border-line bg-white xl:w-72">
        <Image src={previewUrl} alt={`Latest ${page.name} screenshot, ${latestScreenshot.width} by ${latestScreenshot.height} pixels`} width={latestScreenshot.width} height={latestScreenshot.height} unoptimized className="max-h-48 w-full object-contain" />
        <p className="border-t border-line px-2 py-1 text-[9px] text-muted">Private screenshot preview · temporary access link</p>
      </div>}
    </div>
    {latestJob?.comparisons.length ? <div className="mt-3 grid gap-2 sm:grid-cols-2">
      {latestJob.comparisons.map((comparison) => <ComparisonCard key={comparison.id} comparison={comparison} websiteId={websiteId} onSessionExpired={() => router.replace("/login?reason=expired")} />)}
    </div> : null}
    {error && <p role="alert" className="mt-2 flex items-start gap-1.5 text-[10px] text-red-700"><CircleAlert size={12} className="mt-0.5 shrink-0" />{error}</p>}
    {latestJob?.status === "FAILED" && <div role="alert" className="mt-2 rounded-md border border-red-200 bg-red-50 px-2.5 py-2 text-[10px] text-red-800"><span className="font-semibold">{latestJob.errorCode ?? "CAPTURE_FAILED"}</span><span className="ml-1">{latestJob.errorSummary ?? "The screenshot could not be captured."}</span></div>}
    {statusMessage && <p role="status" aria-live="polite" className="mt-2 text-[10px] text-teal">{statusMessage}</p>}
    {latestScreenshot && <p className="mt-2 text-[10px] text-teal">This screenshot is available for baseline review. It has not been approved automatically.</p>}
    <div className="mt-3 border-t border-line pt-2">
      <h4 className="text-[10px] font-semibold text-ink">Screenshot history</h4>
      {loading ? <p aria-live="polite" className="mt-1 text-[10px] text-muted">Loading capture history…</p> : jobs.length ? <ul className="mt-1 grid gap-1 sm:grid-cols-2 xl:grid-cols-3">
        {jobs.slice(0, 6).map((job) => <li key={job.id} className="rounded-md border border-line bg-white px-2 py-1.5 text-[9px] text-muted"><span className="font-medium text-ink">{job.status}</span><span className="mx-1">·</span>{new Date(job.createdAt).toLocaleString()}<span className="mx-1">·</span>{job.screenshots.length} screenshot{job.screenshots.length === 1 ? "" : "s"}{job.errorCode && <span className="ml-1 text-red-700">{job.errorCode}</span>}</li>)}
      </ul> : <p className="mt-1 text-[10px] text-muted">No visual screenshots yet.</p>}
    </div>
    {latestScreenshot && <Button type="button" variant="ghost" size="sm" className="mt-2 h-7 px-2 text-[10px]" disabled={refreshingPreview} onClick={() => void loadPreview()}>{refreshingPreview ? <LoaderCircle size={11} className="animate-spin" /> : <RefreshCw size={11} />}Refresh preview link</Button>}
  </section>;
}

function ComparisonCard({ comparison, websiteId, onSessionExpired }: { comparison: VisualComparisonRecord; websiteId: string; onSessionExpired: () => void }) {
  const [artifactUrl, setArtifactUrl] = useState("");
  const [artifactName, setArtifactName] = useState<"difference" | "overlay" | "">("");
  const [loadingArtifact, setLoadingArtifact] = useState<"difference" | "overlay" | "">("");
  const [error, setError] = useState("");

  async function loadArtifact(id: string, name: "difference" | "overlay") {
    setLoadingArtifact(name);
    setError("");
    try {
      const result = await websiteRequest<{ url: string }>(`/websites/${websiteId}/screenshots/${id}/download-url`);
      setArtifactUrl(result.url);
      setArtifactName(name);
    } catch (cause) {
      if (cause instanceof WebsiteRequestError && cause.status === 401) onSessionExpired();
      else setError(cause instanceof Error ? cause.message : "The comparison image could not be opened.");
      setArtifactUrl("");
    } finally { setLoadingArtifact(""); }
  }

  const percent = comparison.changePercentage === null ? null : `${comparison.changePercentage.toFixed(2)}%`;
  const resultLabel = comparison.result.replaceAll("_", " ");
  return <article className="rounded-md border border-line bg-white px-2.5 py-2 text-[10px] text-muted">
    <div className="flex flex-wrap items-center justify-between gap-1">
      <span className={`rounded-full px-2 py-0.5 font-semibold ${comparison.result === "CHANGED" ? "bg-red-50 text-red-700" : comparison.result === "WITHIN_TOLERANCE" ? "bg-amber-50 text-amber-700" : comparison.result === "COMPARISON_FAILED" || comparison.result === "SIZE_MISMATCH" ? "bg-slate-100 text-slate-700" : "bg-emerald-50 text-emerald-700"}`}>{resultLabel}</span>
      <span>{new Date(comparison.completedAt).toLocaleString()}</span>
    </div>
    <p className="mt-1 text-ink">
      {comparison.result === "NO_BASELINE" ? "No active baseline matches this capture configuration. This screenshot is waiting for review." :
        comparison.result === "UNCHANGED" ? "No changed pixels were detected." :
          comparison.result === "SIZE_MISMATCH" ? comparison.errorSummary ?? "Screenshot dimensions differ from the approved baseline." :
            comparison.result === "COMPARISON_FAILED" ? comparison.errorSummary ?? "This screenshot could not be compared." :
              `${percent} of compared pixels changed · alert at ${comparison.alertThresholdPercent.toFixed(2)}%.`}
    </p>
    {comparison.changedPixels !== null && comparison.comparedPixels !== null && <p className="mt-0.5">{comparison.changedPixels} changed of {comparison.comparedPixels} compared pixels · {comparison.boundingBoxes.length} affected region{comparison.boundingBoxes.length === 1 ? "" : "s"}{comparison.boundingBoxesTruncated ? " (additional regions grouped)" : ""}</p>}
    {comparison.result === "CHANGED" && <p className="mt-1 text-red-700">A visual change event is ready for incident processing.</p>}
    {(comparison.diffScreenshotAvailable && comparison.diffScreenshotId || comparison.overlayScreenshotAvailable && comparison.overlayScreenshotId) && <div className="mt-2 flex flex-wrap gap-1.5">
      {comparison.diffScreenshotAvailable && comparison.diffScreenshotId && <Button size="sm" variant="ghost" className="h-7 px-2 text-[10px]" disabled={loadingArtifact !== ""} onClick={() => void loadArtifact(comparison.diffScreenshotId!, "difference")}>{loadingArtifact === "difference" ? <LoaderCircle size={11} className="animate-spin" /> : <RefreshCw size={11} />}View difference</Button>}
      {comparison.overlayScreenshotAvailable && comparison.overlayScreenshotId && <Button size="sm" variant="ghost" className="h-7 px-2 text-[10px]" disabled={loadingArtifact !== ""} onClick={() => void loadArtifact(comparison.overlayScreenshotId!, "overlay")}>{loadingArtifact === "overlay" ? <LoaderCircle size={11} className="animate-spin" /> : <RefreshCw size={11} />}View overlay</Button>}
    </div>}
    {artifactUrl && <div className="mt-2 overflow-hidden rounded border border-line bg-slate-50">
      <Image src={artifactUrl} alt={`${artifactName} for visual comparison`} width={640} height={480} unoptimized className="max-h-48 w-full object-contain" />
      <p className="border-t border-line px-2 py-1 text-[9px]">Private {artifactName} image · temporary access link</p>
    </div>}
    <Button asChild size="sm" variant="ghost" className="mt-2 h-7 px-2 text-[10px]"><Link href={`/comparisons/${comparison.id}`}>Open interactive comparison</Link></Button>
    {error && <p role="alert" className="mt-1 text-red-700">{error}</p>}
  </article>;
}

function StatusBadge({ status, loading }: { status?: VisualCaptureHistoryItem["status"]; loading: boolean }) {
  const label = loading ? "Loading" : status ?? "No captures";
  const style = status === "COMPLETED" ? "bg-emerald-50 text-emerald-700" : status === "FAILED" || status === "CANCELLED" ? "bg-red-50 text-red-700" : status === "PENDING" || status === "RUNNING" || status === "RETRYING" || status === "QUEUED" || status === "ACTIVE" ? "bg-amber-50 text-amber-700" : "bg-slate-100 text-slate-500";
  return <span className={`rounded-full px-2 py-0.5 text-[9px] font-medium ${style}`} aria-live="polite">{label}</span>;
}
