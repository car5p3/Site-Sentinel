"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Activity, ArrowLeft, ArrowRight, CircleAlert, Clock3, Globe2, LoaderCircle, Pencil, Plus, RefreshCw, Settings2, Trash2 } from "lucide-react";
import type { WebsitePageRecord, WebsiteRecord } from "@sitesentinel/shared-types";
import { Button } from "@/components/ui/button";
import { websiteRequest, WebsiteRequestError } from "@/lib/websites.client";
import { VisualCapturePanel } from "@/components/websites/visual-capture-panel";
import { UptimePagePanel } from "@/components/uptime/uptime-page-panel";
import { DomainExpirationDashboard } from "@/components/domain-expiration/domain-expiration-dashboard";
import { MonitoringHistoryPage } from "@/components/monitoring-history/monitoring-history-page";
import { WebsiteAnalyticsOverview, WebsiteIncidentsPanel } from "@/components/websites/website-analytics-panels";
import type { WebsiteAnalyticsResponse } from "@/lib/analytics.types";

const pageSchema = z.object({
  name: z.string().trim().min(1, "Enter a page name.").max(160),
  url: z.string().trim().url("Enter a complete page URL.").max(2048).refine((value) => {
    try { const url = new URL(value); return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password; } catch { return false; }
  }, "Use HTTP or HTTPS without embedded credentials."),
});
type PageValues = z.infer<typeof pageSchema>;

export function WebsiteDetail({ websiteId }: { websiteId: string }) {
  const router = useRouter();
  const [website, setWebsite] = useState<WebsiteRecord | null>(null);
  const [analytics, setAnalytics] = useState<WebsiteAnalyticsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshToken, setRefreshToken] = useState(0);
  const [error, setError] = useState("");
  const [analyticsError, setAnalyticsError] = useState("");
  const [tab, setTab] = useState("overview");
  const [busy, setBusy] = useState(false);
  const [showRemoveWebsite, setShowRemoveWebsite] = useState(false);
  const [pageDialog, setPageDialog] = useState<WebsitePageRecord | null | undefined>(undefined);
  const [removePage, setRemovePage] = useState<WebsitePageRecord | null>(null);

  useEffect(() => {
    let active = true;
    void websiteRequest<{ website: WebsiteRecord }>(`/websites/${websiteId}`)
      .then(({ website: value }) => { if (active) { setError(""); setWebsite(value); } })
      .catch((cause: unknown) => {
        if (!active) return;
        if (cause instanceof WebsiteRequestError && cause.status === 401) router.replace("/login?reason=expired");
        else setError(cause instanceof Error ? cause.message : "Website details could not be loaded.");
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [refreshToken, router, websiteId]);

  useEffect(() => {
    let active = true;
    void websiteRequest<WebsiteAnalyticsResponse>(`/analytics/websites/${websiteId}?range=7d`)
      .then((value) => { if (active) { setAnalytics(value); setAnalyticsError(""); } })
      .catch((cause: unknown) => { if (active) setAnalyticsError(cause instanceof Error ? cause.message : "Website analytics could not be loaded."); });
    return () => { active = false; };
  }, [refreshToken, websiteId]);

  useEffect(() => {
    const timer = window.setInterval(() => setRefreshToken((value) => value + 1), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  async function toggleMonitoring() {
    if (!website) return;
    setBusy(true);
    setError("");
    try {
      await websiteRequest(`/websites/${website.id}`, "PATCH", { monitoringEnabled: !website.monitoringEnabled });
      setRefreshToken((value) => value + 1);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Website status could not be updated."); }
    finally { setBusy(false); }
  }

  async function removeWebsite() {
    if (!website) return;
    setBusy(true);
    setError("");
    try {
      await websiteRequest(`/websites/${website.id}`, "DELETE");
      router.replace("/websites");
      router.refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Website could not be removed."); }
    finally { setBusy(false); }
  }

  async function togglePage(page: WebsitePageRecord) {
    setBusy(true);
    try {
      await websiteRequest(`/websites/${websiteId}/pages/${page.id}`, "PATCH", { enabled: !page.enabled });
      setRefreshToken((value) => value + 1);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Page could not be updated."); }
    finally { setBusy(false); }
  }

  async function deletePage() {
    if (!removePage) return;
    setBusy(true);
    try {
      await websiteRequest(`/websites/${websiteId}/pages/${removePage.id}`, "DELETE");
      setRemovePage(null);
      setRefreshToken((value) => value + 1);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Page could not be removed."); }
    finally { setBusy(false); }
  }

  if (loading) return <div className="flex min-h-56 items-center justify-center gap-2 text-xs text-muted" aria-live="polite"><LoaderCircle size={16} className="animate-spin" />Loading website</div>;
  if (!website) return <div><Link href="/websites" className="inline-flex items-center gap-1 text-xs text-muted hover:text-ink"><ArrowLeft size={13} />Websites</Link><div className="mt-5 rounded-xl border border-line bg-white px-5 py-12 text-center"><CircleAlert className="mx-auto text-amber-600" size={22} /><h1 className="mt-3 text-base font-semibold text-ink">Website unavailable</h1><p role="alert" className="mt-1 text-xs text-muted">{error || "This website does not exist or is not accessible in your workspace."}</p></div></div>;

  const pages = website.pages ?? [];
  const tabs = ["overview", "pages", "visual-monitoring", "uptime", "domain-ssl", "incidents", "history", "settings"] as const;
  const tabLabels: Record<typeof tabs[number], string> = { overview: "Overview", pages: "Pages", "visual-monitoring": "Visual monitoring", uptime: "Uptime", "domain-ssl": "Domain and SSL", incidents: "Incidents", history: "History", settings: "Settings" };

  return <section>
    <div className="mb-5"><Link href="/websites" className="mb-3 inline-flex items-center gap-1 text-[10px] font-medium text-muted hover:text-ink"><ArrowLeft size={12} />All websites</Link>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between"><div className="flex min-w-0 items-start gap-3"><span className="mt-1 flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-accent/10 text-accent"><Globe2 size={19} /></span><div className="min-w-0"><h1 className="truncate text-[24px] font-semibold tracking-[-.035em] text-ink">{website.name}</h1><a href={website.rootUrl} target="_blank" rel="noreferrer" className="mt-1 block truncate text-xs text-teal hover:underline">{website.rootUrl}<span className="ml-1 text-muted">↗</span></a>{website.description && <p className="mt-1 max-w-2xl text-xs leading-5 text-muted">{website.description}</p>}</div></div><div className="flex flex-wrap gap-2"><Button variant="outline" onClick={() => setRefreshToken((value) => value + 1)} aria-label="Refresh website monitoring data"><RefreshCw size={13} />Refresh</Button><Button variant="outline" onClick={() => setPageDialog(null)}><Plus size={14} />Add page</Button><Button asChild variant="outline"><Link href={`/websites/${website.id}/settings`}><Settings2 size={14} />Settings</Link></Button><Button variant="outline" disabled={busy || website.status === "ARCHIVED"} onClick={() => void toggleMonitoring()}>{website.monitoringEnabled ? "Pause monitoring" : "Resume monitoring"}</Button><Button size="icon" variant="ghost" aria-label={`Remove ${website.name}`} onClick={() => setShowRemoveWebsite(true)}><Trash2 size={15} /></Button></div></div>
    </div>
    {error && <p role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-700">{error}</p>}

    <div role="tablist" aria-label={`${website.name} monitoring sections`} className="mb-4 flex gap-1 overflow-x-auto rounded-xl border border-line bg-white p-1 shadow-soft">
      {tabs.map((value) => <button key={value} type="button" role="tab" id={`website-tab-${value}`} aria-controls="website-tab-panel" aria-selected={tab === value} onClick={() => setTab(value)} className={`shrink-0 rounded-lg px-3 py-2 text-[10px] font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal ${tab === value ? "bg-blue-600 text-white hover:bg-blue-700" : "text-muted hover:bg-slate-50 hover:text-ink"}`}>{tabLabels[value]}</button>)}
    </div>
    <div id="website-tab-panel" role="tabpanel" aria-labelledby={`website-tab-${tab}`} className="min-w-0">
      {tab === "overview" && <div className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-3"><Summary label="Website status" value={analytics?.website.currentStatus ?? (website.monitoringEnabled ? "Monitoring enabled" : "Monitoring paused")} detail="Derived from recorded HTTP results when available." icon={<Activity size={15} />} /><Summary label="Registered pages" value={String(pages.length)} detail="Only URLs entered by a workspace member are included." icon={<Globe2 size={15} />} /><Summary label="Timezone" value={website.monitoringTimezone} detail="Used for recurring monitoring schedules." icon={<Clock3 size={15} />} /></div>
        {analyticsError && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{analyticsError}</p>}
        <WebsiteAnalyticsOverview data={analytics} error={analyticsError} retry={() => setRefreshToken((value) => value + 1)} />
      </div>}
      {tab === "pages" && <div className="rounded-xl border border-line bg-white shadow-soft">
        <div className="flex items-center justify-between border-b border-line px-4 py-3"><div><h2 className="text-xs font-semibold text-ink">Pages in scope</h2><p className="mt-0.5 text-[10px] text-muted">Page URLs are entered manually and must stay under the authorized root URL.</p></div><Button size="sm" variant="outline" onClick={() => setPageDialog(null)}><Plus size={13} />Add page</Button></div>
        {pages.length ? <div className="divide-y divide-line">{pages.map((page) => <div key={page.id} className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center">
          <div className="min-w-0 flex-1"><div className="flex items-center gap-2"><p className="text-xs font-semibold text-ink">{page.name}</p><span className={`rounded-full px-2 py-0.5 text-[9px] ${page.enabled ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"}`}>{page.enabled ? "Enabled" : "Paused"}</span></div><p className="mt-1 truncate text-[10px] text-muted">{page.url}</p></div>
          <div className="text-[10px] text-muted">{page.monitorConfig ? `${page.monitorConfig.viewports.length} viewport${page.monitorConfig.viewports.length === 1 ? "" : "s"} · ${page.monitorConfig.visualEnabled ? "Visual on" : "Visual off"}` : "Monitoring not configured"}</div>
          <div className="flex gap-1"><Button asChild size="sm" variant="outline"><Link href={`/websites/${website.id}/settings?page=${page.id}`}>Configure</Link></Button><Button size="sm" variant="ghost" onClick={() => setPageDialog(page)} aria-label={`Edit ${page.name}`}><Pencil size={13} /></Button><Button size="sm" variant="ghost" onClick={() => void togglePage(page)} disabled={busy}>{page.enabled ? "Pause" : "Resume"}</Button><Button size="icon" variant="ghost" aria-label={`Remove ${page.name}`} onClick={() => setRemovePage(page)}><Trash2 size={13} /></Button></div>
        </div>)}</div> : <div className="px-5 py-10 text-center"><Globe2 className="mx-auto text-slate-300" size={21} /><h3 className="mt-2 text-xs font-semibold text-ink">No pages registered</h3><p className="mx-auto mt-1 max-w-sm text-[10px] leading-5 text-muted">Add a homepage, pricing page or another specific URL inside this authorized website. SiteSentinel will not discover links.</p><Button size="sm" variant="outline" className="mt-3" onClick={() => setPageDialog(null)}><Plus size={13} />Register a page</Button></div>}
      </div>}
      {tab === "visual-monitoring" && <section className="overflow-hidden rounded-xl border border-line bg-white shadow-soft"><div className="border-b border-line px-4 py-3"><h2 className="text-xs font-semibold text-ink">Visual monitoring</h2><p className="mt-1 text-[10px] text-muted">Captures are limited to registered pages and configured viewports.</p></div>{pages.length ? <div className="divide-y divide-line">{pages.map((page) => <VisualCapturePanel key={page.id} websiteId={website.id} page={page} />)}</div> : <EmptyPanel message="Register a page before running a visual check." />}</section>}
      {tab === "uptime" && <section className="overflow-hidden rounded-xl border border-line bg-white shadow-soft"><div className="border-b border-line px-4 py-3"><h2 className="text-xs font-semibold text-ink">Uptime and keyword checks</h2><p className="mt-1 text-[10px] text-muted">HTTP checks, response time, keyword results and outages for registered pages.</p></div>{pages.length ? pages.map((page) => <UptimePagePanel key={page.id} websiteId={website.id} pageId={page.id} configured={page.monitorConfig !== null} />) : <EmptyPanel message="Register a page before running an HTTP check." />}</section>}
      {tab === "domain-ssl" && <DomainExpirationDashboard websiteId={website.id} />}
      {tab === "incidents" && <WebsiteIncidentsPanel websiteId={website.id} />}
      {tab === "history" && <MonitoringHistoryPage websiteId={website.id} />}
      {tab === "settings" && <section className="rounded-xl border border-line bg-white p-4 shadow-soft"><h2 className="text-xs font-semibold text-ink">Website settings</h2><p className="mt-1 text-[10px] text-muted">Configure registered pages, visual and uptime checks, domain and certificate monitoring, schedules and maintenance windows.</p><dl className="mt-4 grid gap-3 sm:grid-cols-3"><Summary label="Website state" value={website.status} detail="Pause and resume from the website actions above." icon={<Activity size={15} />} /><Summary label="Monitoring timezone" value={website.monitoringTimezone} detail="Applied to website schedules." icon={<Clock3 size={15} />} /><Summary label="Pages configured" value={String(pages.filter((page) => page.monitorConfig !== null).length)} detail="Page settings include intervals and thresholds." icon={<Settings2 size={15} />} /></dl><Button asChild className="mt-4" size="sm"><Link href={`/websites/${website.id}/settings`}>Open full settings<ArrowRight size={13} /></Link></Button></section>}
    </div>

    {pageDialog !== undefined && <PageDialog websiteId={websiteId} page={pageDialog} close={() => setPageDialog(undefined)} saved={() => { setPageDialog(undefined); setRefreshToken((value) => value + 1); }} />}
    {removePage && <ConfirmDialog title={`Remove ${removePage.name}?`} detail="The page configuration and any dependent history will be removed." confirmLabel="Remove page" busy={busy} close={() => setRemovePage(null)} confirm={() => void deletePage()} />}
    {showRemoveWebsite && <ConfirmDialog title={`Remove ${website.name}?`} detail="The website, its pages, configuration and stored history will be permanently removed from this workspace." confirmLabel="Remove website" busy={busy} close={() => setShowRemoveWebsite(false)} confirm={() => void removeWebsite()} />}
  </section>;
}

function Summary({ label, value, detail, icon }: { label: string; value: string; detail: string; icon: React.ReactNode }) {
  return <div className="rounded-xl border border-line bg-white px-4 py-3 shadow-soft"><div className="flex items-center gap-2 text-muted"><span className="text-teal">{icon}</span><span className="text-[10px] font-medium">{label}</span></div><p className="mt-2 truncate text-sm font-semibold text-ink">{value}</p><p className="mt-1 text-[10px] leading-4 text-muted">{detail}</p></div>;
}

function EmptyPanel({ message }: { message: string }) { return <p className="px-4 py-8 text-center text-xs text-muted">{message}</p>; }

function PageDialog({ websiteId, page, close, saved }: { websiteId: string; page: WebsitePageRecord | null; close: () => void; saved: () => void }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const form = useForm<PageValues>({ resolver: zodResolver(pageSchema), defaultValues: { name: page?.name ?? "", url: page?.url ?? "" } });
  async function submit(values: PageValues) {
    setBusy(true);
    setError("");
    try {
      await websiteRequest(`/websites/${websiteId}/pages${page ? `/${page.id}` : ""}`, page ? "PATCH" : "POST", values);
      saved();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Page could not be saved."); }
    finally { setBusy(false); }
  }
  return <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/35 p-4"><form onSubmit={form.handleSubmit(submit)} role="dialog" aria-modal="true" aria-labelledby="page-dialog-title" className="w-full max-w-lg rounded-xl border border-line bg-white p-5 shadow-xl"><h2 id="page-dialog-title" className="text-base font-semibold text-ink">{page ? "Edit page" : "Register a page"}</h2><p className="mt-1 text-xs text-muted">Enter a specific page URL in the authorized website path.</p><label className="mt-4 block text-[11px] font-medium text-ink">Page name<input {...form.register("name")} className="mt-1 h-10 w-full rounded-lg border border-line px-3 text-xs outline-none focus:border-teal" />{form.formState.errors.name && <FieldError message={form.formState.errors.name.message} />}</label><label className="mt-3 block text-[11px] font-medium text-ink">Page URL<input {...form.register("url")} type="url" className="mt-1 h-10 w-full rounded-lg border border-line px-3 text-xs outline-none focus:border-teal" />{form.formState.errors.url && <FieldError message={form.formState.errors.url.message} />}</label>{error && <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{error}</p>}<div className="mt-5 flex justify-end gap-2"><Button type="button" variant="outline" onClick={close}>Cancel</Button><Button type="submit" disabled={busy}>{busy ? "Saving…" : page ? "Save page" : "Add page"}</Button></div></form></div>;
}

function ConfirmDialog({ title, detail, confirmLabel, busy, close, confirm }: { title: string; detail: string; confirmLabel: string; busy: boolean; close: () => void; confirm: () => void }) {
  return <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/35 p-4"><div role="dialog" aria-modal="true" aria-labelledby="confirm-dialog-title" className="w-full max-w-md rounded-xl border border-line bg-white p-5 shadow-xl"><h2 id="confirm-dialog-title" className="text-base font-semibold text-ink">{title}</h2><p className="mt-2 text-xs leading-5 text-muted">{detail}</p><div className="mt-5 flex justify-end gap-2"><Button variant="outline" onClick={close}>Cancel</Button><Button className="bg-red-600 hover:bg-red-700" disabled={busy} onClick={confirm}>{busy ? "Removing…" : confirmLabel}</Button></div></div></div>;
}

function FieldError({ message }: { message?: string }) { return message ? <span role="alert" className="mt-1 block text-[10px] text-red-700">{message}</span> : null; }
