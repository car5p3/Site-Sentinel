"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, Check, CircleAlert, Expand, History, LoaderCircle, Minimize, Minus, Move, Plus, RotateCcw, ScanEye, X } from "lucide-react";
import type { BaselineRecord, VisualComparisonBoundingBox } from "@sitesentinel/shared-types";
import { Button } from "@/components/ui/button";
import { WebsiteRequestError, websiteRequest } from "@/lib/websites.client";

interface ComparisonDetail {
  id: string;
  result: string;
  reviewStatus: string;
  baselineId: string | null;
  actualScreenshotId: string;
  changedPixels: string | null;
  totalPixels: string | null;
  comparedPixels: string | null;
  changePercentage: number | null;
  alertThresholdPercent: number;
  comparisonDurationMs: number;
  boundingBoxes: VisualComparisonBoundingBox[];
  boundingBoxesTruncated: boolean;
  detectedAt: string;
  errorSummary: string | null;
  website: { id: string; name: string; rootUrl: string };
  page: { id: string; name: string; url: string };
  viewport: { id: string; name: string; width: number; height: number };
  dimensions: {
    before: { width: number; height: number } | null;
    after: { width: number; height: number };
    difference: { width: number; height: number } | null;
    overlay: { width: number; height: number } | null;
  };
  candidateBaseline: { id: string; version: number; status: string } | null;
}
interface DetailResponse { comparison: ComparisonDetail; images: { before: string | null; after: string | null; difference: string | null; overlay: string | null }; }
interface HistoryResponse { baselines: BaselineRecord[]; }
type ViewMode = "side-by-side" | "slider" | "difference" | "overlay";
const viewModes: ViewMode[] = ["side-by-side", "slider", "difference", "overlay"];

export function ComparisonViewer({ comparisonId }: { comparisonId: string }) {
  const router = useRouter();
  const [data, setData] = useState<DetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [reload, setReload] = useState(0);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [mode, setMode] = useState<ViewMode>("side-by-side");
  const [slider, setSlider] = useState(50);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const [fullScreen, setFullScreen] = useState(false);
  const [history, setHistory] = useState<BaselineRecord[] | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const dragStart = useRef<{ pointerX: number; pointerY: number; x: number; y: number } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await websiteRequest<DetailResponse>(`/visual-comparisons/${comparisonId}`);
      setData(result);
      setError("");
    } catch (cause) {
      if (cause instanceof WebsiteRequestError && cause.status === 401) router.replace("/login?reason=expired");
      else setError(cause instanceof Error ? cause.message : "The visual comparison could not be loaded.");
    } finally { setLoading(false); }
  }, [comparisonId, router]);

  useEffect(() => { const timer = setTimeout(() => { void load(); }, 0); return () => clearTimeout(timer); }, [load, reload]);

  useEffect(() => {
    const update = () => setFullScreen(document.fullscreenElement === stageRef.current);
    document.addEventListener("fullscreenchange", update);
    return () => document.removeEventListener("fullscreenchange", update);
  }, []);

  async function review(action: "approve" | "reject" | "acknowledge", baselineId?: string) {
    if (action === "reject" && !note.trim()) { setError("Add a rejection note first."); return; }
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const path = action === "acknowledge" ? `/visual-comparisons/${comparisonId}/acknowledge` : `/baselines/${baselineId}/${action}`;
      await websiteRequest(path, "POST", { note: note.trim() });
      setMessage(action === "approve" ? "This screenshot is now the active baseline." : action === "reject" ? "The baseline candidate was rejected." : "The visual change was acknowledged.");
      setHistory(null);
      setReload((value) => value + 1);
    } catch (cause) {
      if (cause instanceof WebsiteRequestError && cause.status === 401) router.replace("/login?reason=expired");
      else setError(cause instanceof Error ? cause.message : "The review action could not be completed.");
    } finally { setBusy(false); }
  }

  async function runAgain() {
    if (!data) return;
    setBusy(true);
    setError("");
    try {
      const result = await websiteRequest<{ jobId: string }>(`/websites/${data.comparison.website.id}/pages/${data.comparison.page.id}/visual-checks`, "POST", { viewportIds: [data.comparison.viewport.id] });
      setMessage(`Visual check queued (${result.jobId.slice(0, 8)}).`);
    } catch (cause) {
      if (cause instanceof WebsiteRequestError && cause.status === 401) router.replace("/login?reason=expired");
      else setError(cause instanceof Error ? cause.message : "Another visual check could not be queued.");
    } finally { setBusy(false); }
  }

  async function loadHistory() {
    if (!data) return;
    const baselineId = data.comparison.candidateBaseline?.id ?? data.comparison.baselineId;
    if (!baselineId) { setError("This comparison does not have a compatible baseline history yet."); return; }
    setBusy(true);
    try {
      const response = await websiteRequest<HistoryResponse>(`/baselines/${baselineId}/history`);
      setHistory(response.baselines);
    } catch (cause) {
      if (cause instanceof WebsiteRequestError && cause.status === 401) router.replace("/login?reason=expired");
      else setError(cause instanceof Error ? cause.message : "Baseline history could not be loaded.");
    }
    finally { setBusy(false); }
  }

  async function restore(baseline: BaselineRecord) {
    setBusy(true);
    try {
      await websiteRequest(`/baselines/${baseline.id}/restore`, "POST", { note: note.trim() });
      setMessage(`Restored version ${baseline.version} as a new active version.`);
      setHistory(null);
      setReload((value) => value + 1);
    } catch (cause) {
      if (cause instanceof WebsiteRequestError && cause.status === 401) router.replace("/login?reason=expired");
      else setError(cause instanceof Error ? cause.message : "The baseline could not be restored.");
    }
    finally { setBusy(false); }
  }

  function startPan(event: React.PointerEvent<HTMLDivElement>) {
    if (zoom === 1) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragStart.current = { pointerX: event.clientX, pointerY: event.clientY, x: pan.x, y: pan.y };
    setDragging(true);
  }
  function movePan(event: React.PointerEvent<HTMLDivElement>) {
    const start = dragStart.current;
    if (!start) return;
    setPan({ x: start.x + event.clientX - start.pointerX, y: start.y + event.clientY - start.pointerY });
  }
  function endPan(event: React.PointerEvent<HTMLDivElement>) {
    dragStart.current = null;
    setDragging(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  }
  function changeZoom(value: number) { setZoom(Math.min(4, Math.max(1, value))); if (value <= 1) setPan({ x: 0, y: 0 }); }

  async function toggleFullscreen() {
    try {
      if (document.fullscreenElement === stageRef.current) await document.exitFullscreen();
      else await stageRef.current?.requestFullscreen();
    } catch {
      setError("Full-screen view is unavailable in this browser.");
    }
  }

  function moveViewMode(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    event.preventDefault();
    const direction = event.key === "ArrowRight" ? 1 : -1;
    const current = viewModes.indexOf(mode);
    const next = (current + direction + viewModes.length) % viewModes.length;
    setMode(viewModes[next]);
    event.currentTarget.querySelector<HTMLButtonElement>(`[data-view-mode="${viewModes[next]}"]`)?.focus();
  }

  if (loading) return <div className="flex min-h-64 items-center justify-center gap-2 text-xs text-muted" aria-live="polite"><LoaderCircle size={16} className="animate-spin" />Loading comparison</div>;
  if (!data) return <div className="rounded-xl border border-line bg-white px-5 py-12 text-center"><CircleAlert size={21} className="mx-auto text-amber-600" /><h1 className="mt-3 text-sm font-semibold text-ink">Comparison unavailable</h1><p role="alert" className="mt-1 text-xs text-muted">{error || "This comparison does not exist or is not accessible."}</p><Button asChild variant="outline" className="mt-4"><Link href="/visual-changes"><ArrowLeft size={13} />Visual changes</Link></Button></div>;

  const { comparison, images } = data;
  const beforeAfterMismatch = Boolean(comparison.dimensions.before && (comparison.dimensions.before.width !== comparison.dimensions.after.width || comparison.dimensions.before.height !== comparison.dimensions.after.height));
  const candidate = comparison.candidateBaseline?.status === "PENDING" ? comparison.candidateBaseline : null;
  const media = mode === "difference" ? images.difference : mode === "overlay" ? images.overlay : null;

  return <section>
    <header className="mb-4"><Link href="/visual-changes" className="mb-3 inline-flex items-center gap-1 text-[10px] font-medium text-muted hover:text-ink"><ArrowLeft size={12} />All visual changes</Link><div className="flex flex-col gap-3 xl:flex-row xl:items-start xl:justify-between"><div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><h1 className="text-[23px] font-semibold tracking-[-.04em] text-ink">{comparison.website.name} <span className="text-muted">/</span> {comparison.page.name}</h1><Badge value={comparison.result} /></div><a href={comparison.page.url} target="_blank" rel="noreferrer" className="mt-1 block truncate text-xs text-teal hover:underline">{comparison.page.url}</a><p className="mt-1 text-[10px] text-muted">{comparison.viewport.name} · {comparison.viewport.width}×{comparison.viewport.height} · detected {new Date(comparison.detectedAt).toLocaleString()}</p></div><div className="grid grid-cols-2 gap-2 sm:grid-cols-4"><Metric label="Difference" value={comparison.changePercentage === null ? "—" : `${comparison.changePercentage.toFixed(2)}%`} /><Metric label="Changed pixels" value={comparison.changedPixels ?? "—"} /><Metric label="Compared pixels" value={comparison.comparedPixels ?? "—"} /><Metric label="Alert threshold" value={`${comparison.alertThresholdPercent.toFixed(2)}%`} /></div></div></header>
    {error && <p role="alert" className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-700"><CircleAlert size={14} className="mr-1 inline" />{error}</p>}{message && <p role="status" className="mb-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-xs text-emerald-800">{message}</p>}
    {beforeAfterMismatch && <p className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-[11px] text-amber-800">The screenshot dimensions differ. Each image keeps its own aspect ratio; the viewer does not resize either source to match the other.</p>}
    <div className="mb-3 overflow-hidden rounded-lg border border-line bg-white shadow-soft"><div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-2"><div className="flex flex-wrap gap-1" role="tablist" aria-label="Comparison display mode" onKeyDown={moveViewMode}>{viewModes.map((value) => <button key={value} id={`comparison-mode-${value}`} data-view-mode={value} type="button" role="tab" aria-controls="comparison-stage" aria-selected={mode === value} tabIndex={mode === value ? 0 : -1} onClick={() => setMode(value)} className={`rounded-md px-2.5 py-1.5 text-[10px] font-medium ${mode === value ? "bg-blue-600 text-white hover:bg-blue-700" : "text-muted hover:bg-slate-100"}`}>{value === "side-by-side" ? "Side by side" : value === "slider" ? "Before / after slider" : value === "difference" ? "Difference" : "Difference overlay"}</button>)}</div><div className="flex items-center gap-1"><Button size="icon" variant="ghost" className="h-8 w-8" aria-label="Zoom out" disabled={zoom <= 1} onClick={() => changeZoom(zoom - 0.25)}><Minus size={13} /></Button><span className="w-10 text-center text-[10px] text-muted" aria-live="polite">{Math.round(zoom * 100)}%</span><Button size="icon" variant="ghost" className="h-8 w-8" aria-label="Zoom in" disabled={zoom >= 4} onClick={() => changeZoom(zoom + 0.25)}><Plus size={13} /></Button><Button size="icon" variant="ghost" className="h-8 w-8" aria-label="Reset zoom and pan" disabled={zoom === 1 && pan.x === 0 && pan.y === 0} onClick={() => { setZoom(1); setPan({ x: 0, y: 0 }); }}><RotateCcw size={13} /></Button><Button size="icon" variant="ghost" className="h-8 w-8" aria-label={fullScreen ? "Exit full screen comparison" : "Full screen comparison"} onClick={() => void toggleFullscreen()}>{fullScreen ? <Minimize size={13} /> : <Expand size={13} />}</Button></div></div>
      {mode === "slider" && <label className="flex items-center gap-3 border-b border-line px-3 py-2 text-[10px] text-muted">After image reveal<input type="range" min="0" max="100" value={slider} onChange={(event) => setSlider(Number(event.target.value))} aria-label="After image reveal percentage" className="w-full accent-teal" /><span className="w-8 text-right">{slider}%</span></label>}
      <div id="comparison-stage" role="tabpanel" aria-labelledby={`comparison-mode-${mode}`} ref={stageRef} className="relative h-[min(72vh,860px)] min-h-[360px] overflow-auto overscroll-contain bg-[#101923] p-2 sm:p-3" onPointerDown={startPan} onPointerMove={movePan} onPointerUp={endPan} onPointerCancel={endPan} style={{ cursor: zoom > 1 ? dragging ? "grabbing" : "grab" : "default" }}>
        <div className="h-full min-h-[340px] w-full" style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`, transformOrigin: "center center", transition: dragging ? "none" : "transform 120ms ease-out" }}>
          {mode === "side-by-side" ? <div className="grid h-full min-h-[250px] gap-3 lg:grid-cols-2"><ImageFrame label="Before" url={images.before} dimensions={comparison.dimensions.before} boxes={[]} /><ImageFrame label="After" url={images.after} dimensions={comparison.dimensions.after} boxes={comparison.boundingBoxes} /></div>
            : mode === "slider" ? <SliderFrame before={images.before} after={images.after} beforeDimensions={comparison.dimensions.before} afterDimensions={comparison.dimensions.after} reveal={slider} boxes={comparison.boundingBoxes} />
              : <ImageFrame label={mode === "difference" ? "Changed pixels" : "Before and after overlay"} url={media} dimensions={mode === "difference" ? comparison.dimensions.difference : comparison.dimensions.overlay} boxes={mode === "overlay" ? comparison.boundingBoxes : []} />}
        </div>
        {fullScreen && <button type="button" onClick={() => void toggleFullscreen()} aria-label="Exit full screen comparison" className="absolute right-3 top-3 z-30 flex h-9 items-center gap-2 rounded-md border border-white/20 bg-slate-950/80 px-3 text-xs font-medium text-white hover:bg-slate-900"><Minimize size={14} />Exit full screen</button>}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-3 py-2 text-[9px] text-muted"><span className="inline-flex items-center gap-1"><Move size={11} />Zoom and pan are synchronized across the comparison views.</span><span>Source screenshots: {formatDimensions(comparison.dimensions.before)} before · {formatDimensions(comparison.dimensions.after)} after</span></div>
    </div>
    {comparison.errorSummary && <p className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-800">{comparison.errorSummary}</p>}
    <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_340px]"><section className="rounded-xl border border-line bg-white p-4 shadow-soft"><div className="flex items-center gap-2"><ScanEye size={15} className="text-teal" /><h2 className="text-xs font-semibold text-ink">Review actions</h2><Badge value={comparison.reviewStatus} /></div><label className="mt-3 block text-[10px] font-medium text-ink">Review note<textarea value={note} onChange={(event) => setNote(event.target.value)} maxLength={1000} rows={3} placeholder="Optional approval or acknowledgement note; required for rejection" className="mt-1 w-full rounded-lg border border-line px-3 py-2 text-xs outline-none focus:border-teal" /></label><div className="mt-3 flex flex-wrap gap-2">{candidate && <><Button size="sm" disabled={busy} onClick={() => void review("approve", candidate.id)}><Check size={13} />Accept as new baseline</Button><Button size="sm" variant="outline" disabled={busy || !note.trim()} onClick={() => void review("reject", candidate.id)}><X size={13} />Reject candidate</Button></>}{comparison.reviewStatus === "PENDING" && <Button size="sm" variant="outline" disabled={busy} onClick={() => void review("acknowledge")}><Check size={13} />Acknowledge change</Button>}<Button size="sm" variant="outline" disabled={busy} onClick={() => void loadHistory()}><History size={13} />View baseline history</Button><Button size="sm" variant="ghost" disabled={busy} onClick={() => void runAgain()}><RotateCcw size={13} />Run another visual check</Button></div>{busy && <p className="mt-2 flex items-center gap-1 text-[10px] text-muted"><LoaderCircle size={11} className="animate-spin" />Working…</p>}{history && <div className="mt-3 rounded-lg border border-line bg-slate-50 p-3"><h3 className="text-[10px] font-semibold text-ink">Compatible baseline versions</h3>{history.length ? <ul className="mt-2 divide-y divide-line">{history.map((baseline) => <li key={baseline.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-[10px]"><span>v{baseline.version} · {baseline.status} · {new Date(baseline.createdAt).toLocaleString()}</span>{baseline.status === "ARCHIVED" && <Button size="sm" variant="ghost" disabled={busy || Boolean(baseline.screenshot.storageDeletedAt)} onClick={() => void restore(baseline)}><RotateCcw size={11} />Restore previous baseline</Button>}</li>)}</ul> : <p className="mt-1 text-[10px] text-muted">No previous versions are available.</p>}</div>}</section><aside className="rounded-xl border border-line bg-white p-4 shadow-soft"><h2 className="text-xs font-semibold text-ink">Capture details</h2><dl className="mt-3 space-y-2 text-[10px]"><Detail label="Website" value={comparison.website.name} /><Detail label="Page" value={comparison.page.name} /><Detail label="Viewport" value={`${comparison.viewport.name} (${comparison.viewport.width}×${comparison.viewport.height})`} /><Detail label="Detected" value={new Date(comparison.detectedAt).toLocaleString()} /><Detail label="Duration" value={`${comparison.comparisonDurationMs} ms`} /><Detail label="Bounding boxes" value={`${comparison.boundingBoxes.length}${comparison.boundingBoxesTruncated ? "+" : ""}`} /></dl><Button size="sm" variant="ghost" className="mt-3" onClick={() => setReload((value) => value + 1)}>Refresh private image links</Button></aside></div>
  </section>;
}

function ImageFrame({ label, url, dimensions, boxes }: { label: string; url: string | null; dimensions: { width: number; height: number } | null; boxes: VisualComparisonBoundingBox[] }) {
  return <figure className="relative flex min-h-[250px] flex-col overflow-hidden rounded-lg border border-white/10 bg-[#192431]"><figcaption className="absolute left-2 top-2 z-10 rounded bg-slate-950/75 px-2 py-1 text-[9px] font-medium text-white">{label}{dimensions ? ` · ${dimensions.width}×${dimensions.height}` : ""}</figcaption><div className="relative min-h-[250px] flex-1">{url && dimensions ? <Image src={url} alt={`${label} screenshot`} fill unoptimized className="object-contain" sizes="(max-width: 1024px) 100vw, 50vw" /> : <div className="absolute inset-0 flex items-center justify-center px-4 text-center text-xs text-slate-300">{label === "Before" ? "There is no compatible baseline screenshot for this comparison." : "This private comparison image is unavailable."}</div>}{url && dimensions && boxes.length > 0 && <BoundingBoxes boxes={boxes} dimensions={dimensions} />}</div></figure>;
}

function SliderFrame({ before, after, beforeDimensions, afterDimensions, reveal, boxes }: { before: string | null; after: string | null; beforeDimensions: { width: number; height: number } | null; afterDimensions: { width: number; height: number }; reveal: number; boxes: VisualComparisonBoundingBox[] }) {
  return <figure className="relative min-h-[280px] overflow-hidden rounded-lg border border-white/10 bg-[#192431] lg:min-h-[480px]"><span className="absolute left-2 top-2 z-20 rounded bg-slate-950/75 px-2 py-1 text-[9px] text-white">Before</span><span className="absolute right-2 top-2 z-20 rounded bg-slate-950/75 px-2 py-1 text-[9px] text-white">After</span>{before && beforeDimensions && <Image src={before} alt="Before screenshot" fill unoptimized className="object-contain" sizes="100vw" />}{after && <div className="absolute inset-0 overflow-hidden" style={{ clipPath: `inset(0 ${100 - reveal}% 0 0)` }}><Image src={after} alt="After screenshot" fill unoptimized className="object-contain" sizes="100vw" />{boxes.length > 0 && <BoundingBoxes boxes={boxes} dimensions={afterDimensions} />}</div>}{!before && <div className="absolute inset-0 flex items-center justify-center text-xs text-slate-300">No compatible baseline is available to compare.</div>}</figure>;
}

function BoundingBoxes({ boxes, dimensions }: { boxes: VisualComparisonBoundingBox[]; dimensions: { width: number; height: number } }) {
  return <svg aria-label="Highlighted changed regions" className="pointer-events-none absolute inset-0 h-full w-full" viewBox={`0 0 ${dimensions.width} ${dimensions.height}`} preserveAspectRatio="xMidYMid meet" role="img">
    {boxes.map((box, index) => <rect key={`${box.x}-${box.y}-${index}`} x={box.x} y={box.y} width={box.width} height={box.height} fill="rgba(251, 113, 133, 0.1)" stroke="#fb7185" strokeWidth="4" vectorEffect="non-scaling-stroke" />)}
  </svg>;
}

function Metric({ label, value }: { label: string; value: string }) { return <div className="min-w-20 rounded-lg border border-line bg-white px-2.5 py-2"><p className="text-[9px] text-muted">{label}</p><p className="mt-1 text-xs font-semibold text-ink">{value}</p></div>; }
function Detail({ label, value }: { label: string; value: string }) { return <div className="flex justify-between gap-3"><dt className="text-muted">{label}</dt><dd className="text-right font-medium text-ink">{value}</dd></div>; }
function Badge({ value }: { value: string }) { const tone = ["UNCHANGED", "ACKNOWLEDGED", "BASELINE_ACCEPTED", "ACTIVE"].includes(value) ? "bg-emerald-50 text-emerald-700" : ["PENDING", "NO_BASELINE", "WITHIN_TOLERANCE"].includes(value) ? "bg-amber-50 text-amber-800" : "bg-red-50 text-red-700"; return <span className={`rounded-full px-2 py-1 text-[9px] font-semibold ${tone}`}>{value.replaceAll("_", " ")}</span>; }
function formatDimensions(dimensions: { width: number; height: number } | null) { return dimensions ? `${dimensions.width}×${dimensions.height}` : "none"; }
