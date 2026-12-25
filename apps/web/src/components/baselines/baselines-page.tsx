"use client";

import Image from "next/image";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Check, ChevronUp, CircleAlert, Clock3, History, LoaderCircle, RotateCcw, Search, ShieldCheck, X } from "lucide-react";
import type { BaselineRecord, BaselineStatus } from "@sitesentinel/shared-types";
import { Button } from "@/components/ui/button";
import { WebsiteRequestError, websiteRequest } from "@/lib/websites.client";

interface BaselineListResponse { baselines: BaselineRecord[]; total: number; pageCount: number; }
const filters: Array<"ALL" | BaselineStatus> = ["ALL", "PENDING", "ACTIVE", "REJECTED", "ARCHIVED"];

export function BaselinesPage() {
  const router = useRouter();
  const [baselines, setBaselines] = useState<BaselineRecord[]>([]);
  const [status, setStatus] = useState<"ALL" | BaselineStatus>("ALL");
  const [search, setSearch] = useState("");
  const [history, setHistory] = useState<Record<string, BaselineRecord[]>>({});
  const [historyOpen, setHistoryOpen] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [reload, setReload] = useState(0);

  const load = useCallback(async () => {
    setLoading(true);
    const params = new URLSearchParams({ page: "1", pageSize: "100", sortBy: "createdAt", sortOrder: "desc" });
    if (status !== "ALL") params.set("status", status);
    if (search.trim()) params.set("search", search.trim());
    try {
      const response = await websiteRequest<BaselineListResponse>(`/baselines?${params.toString()}`);
      setBaselines(response.baselines);
      setError("");
    } catch (cause) {
      if (cause instanceof WebsiteRequestError && cause.status === 401) router.replace("/login?reason=expired");
      else setError(cause instanceof Error ? cause.message : "Baseline history could not be loaded.");
    } finally { setLoading(false); }
  }, [router, search, status]);

  useEffect(() => { const timer = setTimeout(() => { void load(); }, 120); return () => clearTimeout(timer); }, [load, reload]);

  async function mutate(baseline: BaselineRecord, action: "approve" | "reject" | "restore", note: string) {
    if (action === "reject" && !note.trim()) { setError("Add a rejection reason before rejecting the candidate."); return; }
    setBusyId(baseline.id);
    setError("");
    setMessage("");
    try {
      await websiteRequest(`/baselines/${baseline.id}/${action}`, "POST", { note: note.trim() });
      setMessage(action === "approve" ? `Version ${baseline.version} is now active.` : action === "reject" ? `Candidate version ${baseline.version} was rejected.` : `A new active version was restored from version ${baseline.version}.`);
      setHistoryOpen(null);
      setReload((value) => value + 1);
    } catch (cause) {
      if (cause instanceof WebsiteRequestError && cause.status === 401) router.replace("/login?reason=expired");
      else setError(cause instanceof Error ? cause.message : "The baseline review could not be saved.");
    } finally { setBusyId(""); }
  }

  async function toggleHistory(baseline: BaselineRecord) {
    if (historyOpen === baseline.id) { setHistoryOpen(null); return; }
    setHistoryOpen(baseline.id);
    if (history[baseline.id]) return;
    setBusyId(baseline.id);
    try {
      const result = await websiteRequest<{ baselines: BaselineRecord[] }>(`/baselines/${baseline.id}/history`);
      setHistory((current) => ({ ...current, [baseline.id]: result.baselines }));
    } catch (cause) {
      if (cause instanceof WebsiteRequestError && cause.status === 401) router.replace("/login?reason=expired");
      else setError(cause instanceof Error ? cause.message : "Baseline versions could not be loaded.");
    }
    finally { setBusyId(""); }
  }

  const pending = baselines.filter((item) => item.status === "PENDING");
  const active = baselines.filter((item) => item.status === "ACTIVE");
  const previous = baselines.filter((item) => item.status === "ARCHIVED" || item.status === "REJECTED");

  return <section>
    <header className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between"><div><p className="mb-1 text-[11px] font-medium text-muted">Workspace</p><h1 className="text-[25px] font-semibold tracking-[-.04em] text-ink">Baselines</h1><p className="mt-1 text-[13px] text-muted">Approve and version screenshots for each page, viewport, and capture configuration.</p></div><div className="flex gap-2 text-[10px]"><Count label="Pending" value={pending.length} /><Count label="Active" value={active.length} /></div></header>
    <div className="mb-4 grid gap-2 rounded-xl border border-line bg-white p-3 shadow-soft sm:grid-cols-[minmax(200px,1fr)_190px]"><label className="relative"><span className="sr-only">Search websites and pages</span><Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search website, page, or viewport" className="h-9 w-full rounded-lg border border-line pl-9 pr-3 text-xs outline-none focus:border-teal" /></label><label className="text-[10px] font-medium text-muted">Baseline state<select value={status} onChange={(event) => setStatus(event.target.value as "ALL" | BaselineStatus)} className="mt-1 h-9 w-full rounded-lg border border-line bg-white px-2 text-xs text-ink">{filters.map((value) => <option key={value} value={value}>{value === "ALL" ? "All versions" : value}</option>)}</select></label></div>
    {error && <p role="alert" className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-700"><CircleAlert size={14} className="mr-1 inline" />{error}</p>}
    {message && <p role="status" className="mb-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-xs text-emerald-800">{message}</p>}
    {loading ? <div className="flex min-h-56 items-center justify-center gap-2 text-xs text-muted" aria-live="polite"><LoaderCircle size={16} className="animate-spin" />Loading baseline versions</div> : baselines.length === 0 ? <div className="rounded-xl border border-dashed border-line bg-white px-6 py-12 text-center"><ShieldCheck size={23} className="mx-auto text-slate-300" /><h2 className="mt-3 text-sm font-semibold text-ink">No baseline versions found</h2><p className="mx-auto mt-1 max-w-md text-xs leading-5 text-muted">Run a visual check on a configured page. The first real screenshot will appear here for approval.</p></div> : <div className="space-y-5">
      <BaselineSection title="Pending approvals" detail="Review each candidate before it becomes the active baseline." rows={pending} empty="No screenshots are waiting for approval." busyId={busyId} onMutate={mutate} onHistory={toggleHistory} historyOpen={historyOpen} histories={history} />
      <BaselineSection title="Active baselines" detail="The comparison engine uses the active version matching the current capture configuration." rows={active} empty="There is no active baseline for this selection." busyId={busyId} onMutate={mutate} onHistory={toggleHistory} historyOpen={historyOpen} histories={history} />
      <BaselineSection title="Previous approved screenshots and rejected candidates" detail="Archived versions remain available for rollback when their capture settings still match." rows={previous} empty="No previous or rejected screenshots." busyId={busyId} onMutate={mutate} onHistory={toggleHistory} historyOpen={historyOpen} histories={history} />
    </div>}
  </section>;
}

function BaselineSection({ title, detail, rows, empty, busyId, onMutate, onHistory, historyOpen, histories }: {
  title: string; detail: string; rows: BaselineRecord[]; empty: string; busyId: string;
  onMutate: (baseline: BaselineRecord, action: "approve" | "reject" | "restore", note: string) => Promise<void>;
  onHistory: (baseline: BaselineRecord) => Promise<void>; historyOpen: string | null; histories: Record<string, BaselineRecord[]>;
}) {
  return <section className="overflow-hidden rounded-xl border border-line bg-white shadow-soft"><header className="border-b border-line px-4 py-3"><h2 className="text-xs font-semibold text-ink">{title}</h2><p className="mt-1 text-[10px] text-muted">{detail}</p></header>{rows.length ? <div className="divide-y divide-line">{rows.map((baseline) => <BaselineCard key={baseline.id} baseline={baseline} busy={busyId === baseline.id} onMutate={onMutate} onHistory={onHistory} historyOpen={historyOpen === baseline.id} history={histories[baseline.id] ?? []} />)}</div> : <p className="px-4 py-5 text-[11px] text-muted">{empty}</p>}</section>;
}

function BaselineCard({ baseline, busy, onMutate, onHistory, historyOpen, history }: {
  baseline: BaselineRecord; busy: boolean; onMutate: (baseline: BaselineRecord, action: "approve" | "reject" | "restore", note: string) => Promise<void>;
  onHistory: (baseline: BaselineRecord) => Promise<void>; historyOpen: boolean; history: BaselineRecord[];
}) {
  const router = useRouter();
  const [note, setNote] = useState("");
  const [previewUrl, setPreviewUrl] = useState("");
  const [previewError, setPreviewError] = useState("");
  const [previewLoading, setPreviewLoading] = useState(false);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    if (baseline.screenshot.storageDeletedAt) return;
    let active = true;
    const timer = setTimeout(() => {
      setPreviewLoading(true);
      void websiteRequest<{ url: string }>(`/websites/${baseline.website.id}/screenshots/${baseline.screenshotId}/download-url`)
        .then((result) => { if (active) { setPreviewUrl(result.url); setPreviewError(""); } })
        .catch((cause: unknown) => {
          if (!active) return;
          if (cause instanceof WebsiteRequestError && cause.status === 401) router.replace("/login?reason=expired");
          else setPreviewError(cause instanceof Error ? cause.message : "Preview unavailable.");
        })
        .finally(() => { if (active) setPreviewLoading(false); });
    }, 0);
    return () => { active = false; clearTimeout(timer); };
  }, [baseline.screenshot.storageDeletedAt, baseline.screenshotId, baseline.website.id, refresh, router]);

  return <article className="grid gap-4 p-3 sm:p-4 xl:grid-cols-[minmax(200px,320px)_minmax(0,1fr)]">
    <div className="relative flex aspect-[16/10] items-center justify-center overflow-hidden rounded-lg border border-line bg-slate-100">{previewLoading ? <LoaderCircle size={16} className="animate-spin text-muted" /> : previewUrl ? <Image src={previewUrl} alt={`${baseline.website.name} ${baseline.page.name} baseline version ${baseline.version}`} fill unoptimized className="object-contain" /> : <div className="px-3 text-center text-[10px] text-muted">{previewError || "Screenshot unavailable"}</div>}</div>
    <div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><Status value={baseline.status} /><span className="text-[10px] font-semibold text-ink">Version {baseline.version}</span><span className="text-[10px] text-muted">{baseline.viewport.name} · {baseline.screenshot.width}×{baseline.screenshot.height}</span></div><h3 className="mt-2 truncate text-sm font-semibold text-ink">{baseline.website.name} <span className="font-normal text-muted">/</span> {baseline.page.name}</h3><p className="mt-1 truncate text-[10px] text-muted">{baseline.page.url}</p><p className="mt-2 text-[10px] text-muted">Capture configuration <code className="rounded bg-slate-100 px-1 py-0.5 text-[9px]">{baseline.captureConfigHash.slice(0, 16)}…</code> · screenshot saved {new Date(baseline.screenshot.capturedAt).toLocaleString()}</p>
      {baseline.approvedAt && <p className="mt-1 text-[10px] text-muted">Approved {new Date(baseline.approvedAt).toLocaleString()}{baseline.approvedBy ? ` by ${baseline.approvedBy.displayName}` : ""}</p>}
      {baseline.approvalNote && <p className="mt-1 rounded-md bg-emerald-50 px-2.5 py-2 text-[10px] text-emerald-800">Approval note: {baseline.approvalNote}</p>}
      {baseline.rejectionReason && <p className="mt-1 rounded-md bg-red-50 px-2.5 py-2 text-[10px] text-red-700">Rejection reason: {baseline.rejectionReason}</p>}
      {baseline.previousBaselineId && <p className="mt-1 text-[9px] text-muted">Replaces version {baseline.previousBaseline?.version ?? "previous"}.</p>}
      {baseline.status === "PENDING" && <label className="mt-3 block text-[10px] font-medium text-ink">Review note<textarea value={note} onChange={(event) => setNote(event.target.value)} maxLength={1000} rows={2} placeholder="Optional note for approval; required for rejection" className="mt-1 w-full rounded-lg border border-line px-2.5 py-2 text-xs outline-none focus:border-teal" /></label>}
      <div className="mt-3 flex flex-wrap gap-2">{baseline.status === "PENDING" && <><Button size="sm" disabled={busy} onClick={() => void onMutate(baseline, "approve", note)}><Check size={13} />Approve baseline</Button><Button size="sm" variant="outline" disabled={busy || !note.trim()} onClick={() => void onMutate(baseline, "reject", note)}><X size={13} />Reject candidate</Button></>}{baseline.status === "ARCHIVED" && <Button size="sm" variant="outline" disabled={busy || Boolean(baseline.screenshot.storageDeletedAt)} onClick={() => void onMutate(baseline, "restore", note)}><RotateCcw size={13} />Restore this version</Button>}<Button size="sm" variant="ghost" disabled={busy} onClick={() => void onHistory(baseline)}>{historyOpen ? <ChevronUp size={13} /> : <History size={13} />}{historyOpen ? "Hide history" : "Version history"}</Button>{previewUrl && <Button size="sm" variant="ghost" onClick={() => setRefresh((value) => value + 1)}><Clock3 size={13} />Refresh preview link</Button>}</div>
      {busy && <p className="mt-2 flex items-center gap-1 text-[10px] text-muted"><LoaderCircle size={11} className="animate-spin" />Saving review</p>}
      {historyOpen && <div className="mt-3 rounded-lg border border-line bg-slate-50 p-2.5"><h4 className="text-[10px] font-semibold text-ink">Compatible history</h4>{history.length ? <ul className="mt-2 space-y-1.5">{history.map((item) => <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 text-[10px]"><span>v{item.version} · {item.status} · {new Date(item.createdAt).toLocaleString()}</span>{item.status === "ARCHIVED" && <Button size="sm" variant="ghost" className="h-7" disabled={busy || Boolean(item.screenshot.storageDeletedAt)} onClick={() => void onMutate(item, "restore", note)}><RotateCcw size={11} />Restore</Button>}</li>)}</ul> : <p className="mt-1 text-[10px] text-muted">No compatible versions were found.</p>}</div>}
    </div>
  </article>;
}

function Count({ label, value }: { label: string; value: number }) { return <div className="rounded-lg border border-line bg-white px-3 py-2"><span className="font-semibold text-ink">{value}</span><span className="ml-1 text-muted">{label}</span></div>; }
function Status({ value }: { value: BaselineStatus }) { const theme = value === "ACTIVE" ? "bg-emerald-50 text-emerald-700" : value === "PENDING" ? "bg-amber-50 text-amber-700" : value === "REJECTED" ? "bg-red-50 text-red-700" : "bg-slate-100 text-slate-700"; return <span className={`rounded-full px-2 py-1 text-[9px] font-semibold ${theme}`}>{value}</span>; }
