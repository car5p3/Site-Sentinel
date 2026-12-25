"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm, useWatch, type UseFormRegisterReturn } from "react-hook-form";
import { z } from "zod";
import { ArrowLeft, CircleAlert, LoaderCircle, Plus, Save, Trash2 } from "lucide-react";
import type { MaintenanceWindowRecord, MonitorConfiguration, ViewportOption, WebsiteRecord } from "@sitesentinel/shared-types";
import { Button } from "@/components/ui/button";
import { websiteRequest, WebsiteRequestError } from "@/lib/websites.client";

const visualIntervals = [15, 30, 60, 180, 360, 720, 1440] as const;
const httpIntervals = [1, 5, 10, 15, 30, 60] as const;
const domainIntervals = [60, 180, 360, 720, 1440] as const;
const timezones = ["UTC", "Asia/Karachi", "Asia/Kolkata", "Asia/Dubai", "Asia/Singapore", "Asia/Tokyo", "Europe/London", "Europe/Paris", "America/New_York", "America/Chicago", "America/Los_Angeles", "Australia/Sydney"];
const fieldClass = "mt-1 h-10 w-full rounded-lg border border-line bg-white px-3 text-xs text-ink outline-none focus:border-teal focus:ring-2 focus:ring-teal/10";
const areaClass = "mt-1 min-h-20 w-full rounded-lg border border-line bg-white px-3 py-2 text-xs text-ink outline-none focus:border-teal focus:ring-2 focus:ring-teal/10";
const labelClass = "text-[11px] font-medium text-ink";

const websiteSchema = z.object({
  name: z.string().trim().min(1, "Enter a website name.").max(160),
  rootUrl: z.string().trim().url("Enter a complete HTTP or HTTPS URL.").refine(isCredentialFreeHttpUrl, "Use HTTP or HTTPS without embedded credentials."),
  description: z.string().trim().max(10000),
  authorizationAcknowledged: z.boolean(),
});
type WebsiteValues = z.infer<typeof websiteSchema>;

const monitoringSchema = z.object({
  monitoringTimezone: z.string().trim().min(1),
  domainMonitoringEnabled: z.boolean(),
  domainIntervalMinutes: z.number().int().refine((value) => (domainIntervals as readonly number[]).includes(value)),
  certificateMonitoringEnabled: z.boolean(),
  certificateIntervalMinutes: z.number().int().refine((value) => (domainIntervals as readonly number[]).includes(value)),
  notifyDomainExpiry: z.boolean(),
  notifyCertificateExpiry: z.boolean(),
  domainReminderDaysText: z.string().min(1),
});
type MonitoringValues = z.infer<typeof monitoringSchema>;

const pageConfigSchema = z.object({
  visualEnabled: z.boolean(),
  visualIntervalMinutes: z.number().int().refine((value) => (visualIntervals as readonly number[]).includes(value)),
  uptimeEnabled: z.boolean(),
  uptimeIntervalMinutes: z.number().int().refine((value) => (httpIntervals as readonly number[]).includes(value)),
  uptimeTimeoutMs: z.number().int().min(250).max(120000),
  maxRedirects: z.number().int().min(0).max(10),
  maxResponseBytes: z.number().int().min(1024).max(10485760),
  keywordEnabled: z.boolean(),
  keywordIntervalMinutes: z.number().int().refine((value) => (httpIntervals as readonly number[]).includes(value)),
  keywordCaseSensitive: z.boolean(),
  keywordMatchMode: z.enum(["ALL", "ANY"]),
  fullPage: z.boolean(),
  pixelThreshold: z.number().min(0).max(1),
  visualAlertPercent: z.number().min(0).max(100),
  readinessSelector: z.string().max(1024),
  consentBannerSelectorsText: z.string().max(10240),
  expectedKeywordsText: z.string().max(4000),
  expectedStatusCodesText: z.string().max(50),
  ignoreSelectorsText: z.string().max(20480),
  viewportIds: z.array(z.string().uuid()).min(1, "Choose at least one viewport."),
  notifyVisualChanges: z.boolean(),
  notifyUptimeIncidents: z.boolean(),
  notifyKeywordFailures: z.boolean(),
}).superRefine((value, context) => {
  if (value.keywordEnabled && !value.expectedKeywordsText.split(/\r?\n/).some((word) => word.trim())) {
    context.addIssue({ code: "custom", path: ["expectedKeywordsText"], message: "Add an expected keyword to enable keyword monitoring." });
  }
  const codes = statusCodes(value.expectedStatusCodesText);
  if (codes.length < 1 || codes.length > 10 || codes.some((code) => !Number.isInteger(code) || code < 100 || code > 599)) {
    context.addIssue({ code: "custom", path: ["expectedStatusCodesText"], message: "Enter one to ten HTTP status codes between 100 and 599." });
  }
});
type PageConfigValues = z.infer<typeof pageConfigSchema>;

const maintenanceSchema = z.object({
  name: z.string().trim().min(1, "Enter a window name.").max(160),
  startsAt: z.string().min(1, "Choose a start time."),
  endsAt: z.string().min(1, "Choose an end time."),
}).refine((value) => new Date(value.endsAt) > new Date(value.startsAt), { path: ["endsAt"], message: "End time must be after the start." });
type MaintenanceValues = z.infer<typeof maintenanceSchema>;

const customViewportSchema = z.object({
  name: z.string().trim().min(1, "Enter a name.").max(120),
  width: z.number().int().min(320).max(2560),
  height: z.number().int().min(480).max(4000),
}).refine((value) => value.width * value.height <= 6_000_000, { path: ["height"], message: "The viewport cannot exceed 6,000,000 pixels." });
type CustomViewportValues = z.infer<typeof customViewportSchema>;

const intervalLabel = (value: number) => value === 1440 ? "Daily" : value < 60 ? `Every ${value} minute${value === 1 ? "" : "s"}` : `Every ${value / 60} hour${value === 60 ? "" : "s"}`;
const lines = (value: string) => [...new Set(value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean))];
function statusCodes(value: string) { return [...new Set(value.split(/[\s,]+/).map((token) => token.trim()).filter(Boolean).map(Number).filter(Number.isInteger))]; }

export function WebsiteSettings({ websiteId, initialPageId }: { websiteId: string; initialPageId?: string }) {
  const router = useRouter();
  const [website, setWebsite] = useState<WebsiteRecord | null>(null);
  const [builtIns, setBuiltIns] = useState<ViewportOption[]>([]);
  const [defaultViewportIds, setDefaultViewportIds] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [pageId, setPageId] = useState(initialPageId ?? "");
  const [customViewportOpen, setCustomViewportOpen] = useState(false);

  const websiteForm = useForm<WebsiteValues>({ resolver: zodResolver(websiteSchema), defaultValues: { name: "", rootUrl: "", description: "", authorizationAcknowledged: false } });
  const monitoringForm = useForm<MonitoringValues>({ resolver: zodResolver(monitoringSchema), defaultValues: { monitoringTimezone: "UTC", domainMonitoringEnabled: false, domainIntervalMinutes: 1440, certificateMonitoringEnabled: false, certificateIntervalMinutes: 1440, notifyDomainExpiry: true, notifyCertificateExpiry: true, domainReminderDaysText: "60, 30, 14, 7, 1" } });
  const pageForm = useForm<PageConfigValues>({ resolver: zodResolver(pageConfigSchema), defaultValues: defaultPageConfig() });
  const maintenanceForm = useForm<MaintenanceValues>({ resolver: zodResolver(maintenanceSchema), defaultValues: { name: "", startsAt: "", endsAt: "" } });
  const customForm = useForm<CustomViewportValues>({ resolver: zodResolver(customViewportSchema), defaultValues: { name: "Custom viewport", width: 1280, height: 800 } });
  const domainMonitoringEnabled = useWatch({ control: monitoringForm.control, name: "domainMonitoringEnabled" });
  const certificateMonitoringEnabled = useWatch({ control: monitoringForm.control, name: "certificateMonitoringEnabled" });
  const visualEnabled = useWatch({ control: pageForm.control, name: "visualEnabled" });
  const uptimeEnabled = useWatch({ control: pageForm.control, name: "uptimeEnabled" });
  const keywordEnabled = useWatch({ control: pageForm.control, name: "keywordEnabled" });
  const selectedViewportIds = useWatch({ control: pageForm.control, name: "viewportIds" });

  useEffect(() => {
    let active = true;
    void Promise.all([
      websiteRequest<{ website: WebsiteRecord }>(`/websites/${websiteId}`),
      websiteRequest<{ viewports: ViewportOption[] }>("/viewports"),
    ]).then(([websiteResult, viewportResult]) => {
      if (!active) return;
      const value = websiteResult.website;
      setError("");
      setWebsite(value);
      setBuiltIns(viewportResult.viewports);
      setDefaultViewportIds(viewportResult.viewports.map(({ id }) => id));
      websiteForm.reset({ name: value.name, rootUrl: value.rootUrl, description: value.description ?? "", authorizationAcknowledged: false });
      monitoringForm.reset({
        monitoringTimezone: value.monitoringTimezone,
        domainMonitoringEnabled: value.domainMonitoringEnabled,
        domainIntervalMinutes: value.domainIntervalMinutes,
        certificateMonitoringEnabled: value.certificateMonitoringEnabled,
        certificateIntervalMinutes: value.certificateIntervalMinutes,
        notifyDomainExpiry: value.notifyDomainExpiry,
        notifyCertificateExpiry: value.notifyCertificateExpiry,
        domainReminderDaysText: (value.domainReminderDays ?? [60, 30, 14, 7, 1]).join(", "),
      });
      const chosenPage = value.pages?.find(({ id }) => id === initialPageId) ?? value.pages?.[0];
      setPageId(chosenPage?.id ?? "");
    }).catch((cause: unknown) => {
      if (!active) return;
      if (cause instanceof WebsiteRequestError && cause.status === 401) router.replace("/login?reason=expired");
      else setError(cause instanceof Error ? cause.message : "Website settings could not be loaded.");
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [initialPageId, router, websiteForm, websiteId, monitoringForm]);

  const selectedPage = website?.pages?.find((page) => page.id === pageId) ?? null;
  const selectedConfig = selectedPage?.monitorConfig ?? null;
  const allViewportOptions = useMemo(() => {
    const custom = selectedConfig?.viewports.map(({ viewport }) => viewport).filter(({ isBuiltIn }) => !isBuiltIn) ?? [];
    const byId = new Map([...builtIns, ...custom].map((viewport) => [viewport.id, viewport]));
    return [...byId.values()];
  }, [builtIns, selectedConfig]);

  useEffect(() => {
    if (!selectedPage) return;
    const config = selectedPage.monitorConfig;
    pageForm.reset(config ? {
      visualEnabled: config.visualEnabled,
      visualIntervalMinutes: config.visualIntervalMinutes,
      uptimeEnabled: config.uptimeEnabled,
      uptimeIntervalMinutes: config.uptimeIntervalMinutes,
      uptimeTimeoutMs: config.uptimeTimeoutMs,
      maxRedirects: config.maxRedirects,
      maxResponseBytes: config.maxResponseBytes,
      keywordEnabled: config.keywordEnabled,
      keywordIntervalMinutes: config.keywordIntervalMinutes,
      keywordCaseSensitive: config.keywordCaseSensitive,
      keywordMatchMode: config.keywordMatchMode,
      fullPage: config.fullPage,
      pixelThreshold: config.pixelThreshold,
      visualAlertPercent: config.visualAlertPercent ?? config.diffThreshold * 100,
      readinessSelector: config.readinessSelector ?? "",
      consentBannerSelectorsText: (config.consentBannerSelectors ?? []).join("\n"),
      expectedKeywordsText: config.requiredKeywords.join("\n"),
      expectedStatusCodesText: config.expectedStatusCodes.join("\n"),
      ignoreSelectorsText: (config.ignoreSelectors ?? []).join("\n"),
      viewportIds: config.viewports.map(({ viewport }) => viewport.id),
      notifyVisualChanges: config.notifyVisualChanges,
      notifyUptimeIncidents: config.notifyUptimeIncidents,
      notifyKeywordFailures: config.notifyKeywordFailures,
    } : { ...defaultPageConfig(), viewportIds: defaultViewportIds });
  }, [defaultViewportIds, pageForm, selectedPage]);

  async function saveWebsite(values: WebsiteValues) {
    if (!website) return;
    setSaving("website"); setError(""); setMessage("");
    const payload: Record<string, unknown> = { name: values.name, description: values.description || null };
    if (values.rootUrl !== website.rootUrl) {
      if (!values.authorizationAcknowledged) { setError("Confirm ownership or written authorization before changing the root URL."); setSaving(""); return; }
      payload.rootUrl = values.rootUrl;
      payload.authorizationAcknowledged = true;
    }
    try {
      await websiteRequest(`/websites/${websiteId}`, "PATCH", payload);
      setMessage("Website details saved.");
      setWebsite((current) => current ? { ...current, name: values.name, description: values.description || null, ...(payload.rootUrl ? { rootUrl: values.rootUrl } : {}) } : current);
      websiteForm.setValue("authorizationAcknowledged", false);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Website details could not be saved."); }
    finally { setSaving(""); }
  }

  async function saveMonitoring(values: MonitoringValues) {
    setSaving("monitoring"); setError(""); setMessage("");
    try {
      const domainReminderDays = [...new Set(values.domainReminderDaysText.split(/[\s,]+/).map(Number).filter((days) => Number.isInteger(days) && days >= 1 && days <= 365))].sort((a, b) => b - a);
      if (!domainReminderDays.length || domainReminderDays.length > 12 || domainReminderDays.length !== values.domainReminderDaysText.split(/[\s,]+/).filter(Boolean).length) {
        setError("Enter one to twelve unique reminder day values between 1 and 365."); setSaving(""); return;
      }
      const payload = { monitoringTimezone: values.monitoringTimezone, domainMonitoringEnabled: values.domainMonitoringEnabled, domainIntervalMinutes: values.domainIntervalMinutes, certificateMonitoringEnabled: values.certificateMonitoringEnabled, certificateIntervalMinutes: values.certificateIntervalMinutes, notifyDomainExpiry: values.notifyDomainExpiry, notifyCertificateExpiry: values.notifyCertificateExpiry, domainReminderDays };
      await websiteRequest(`/websites/${websiteId}/monitoring-settings`, "PATCH", payload);
      setWebsite((current) => current ? { ...current, ...payload } : current);
      setMessage("Domain, certificate and timezone preferences saved. No checks were queued.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Monitoring preferences could not be saved."); }
    finally { setSaving(""); }
  }

  async function savePageConfiguration(values: PageConfigValues) {
    if (!selectedPage) return;
    setSaving("page"); setError(""); setMessage("");
    try {
      await websiteRequest(`/websites/${websiteId}/pages/${selectedPage.id}/configuration`, "PUT", {
        visualEnabled: values.visualEnabled,
        visualIntervalMinutes: values.visualIntervalMinutes,
        uptimeEnabled: values.uptimeEnabled,
        uptimeIntervalMinutes: values.uptimeIntervalMinutes,
        uptimeTimeoutMs: values.uptimeTimeoutMs,
        maxRedirects: values.maxRedirects,
        maxResponseBytes: values.maxResponseBytes,
        keywordEnabled: values.keywordEnabled,
        keywordIntervalMinutes: values.keywordIntervalMinutes,
        keywordCaseSensitive: values.keywordCaseSensitive,
        keywordMatchMode: values.keywordMatchMode,
        fullPage: values.fullPage,
        pixelThreshold: values.pixelThreshold,
        visualAlertPercent: values.visualAlertPercent,
        readinessSelector: values.readinessSelector || null,
        consentBannerSelectors: lines(values.consentBannerSelectorsText),
        expectedKeywords: lines(values.expectedKeywordsText),
        expectedStatusCodes: statusCodes(values.expectedStatusCodesText),
        ignoreSelectors: lines(values.ignoreSelectorsText),
        viewportIds: values.viewportIds,
        notifyVisualChanges: values.notifyVisualChanges,
        notifyUptimeIncidents: values.notifyUptimeIncidents,
        notifyKeywordFailures: values.notifyKeywordFailures,
      });
      setMessage(`Settings saved for ${selectedPage.name}. Manual checks use these settings; recurring checks are prepared for a later phase.`);
      setWebsite((current) => current ? { ...current, pages: current.pages?.map((page) => page.id === selectedPage.id ? { ...page, monitorConfig: { ...(page.monitorConfig ?? defaultConfigRecord()), ...values, expectedStatusCodes: statusCodes(values.expectedStatusCodesText), requiredKeywords: lines(values.expectedKeywordsText), ignoreSelectors: lines(values.ignoreSelectorsText), consentBannerSelectors: lines(values.consentBannerSelectorsText), visualAlertPercent: values.visualAlertPercent, diffThreshold: values.visualAlertPercent / 100, viewports: values.viewportIds.map((id) => ({ viewport: allViewportOptions.find((item) => item.id === id)! })).filter(({ viewport }) => Boolean(viewport)) } } : page) } : current);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Page configuration could not be saved."); }
    finally { setSaving(""); }
  }

  async function createCustomViewport(values: CustomViewportValues) {
    setSaving("viewport"); setError(""); setMessage("");
    try {
      const { viewport } = await websiteRequest<{ viewport: ViewportOption }>("/viewports/custom", "POST", values);
      setBuiltIns((current) => [...current.filter(({ id }) => id !== viewport.id), viewport]);
      pageForm.setValue("viewportIds", [...new Set([...pageForm.getValues("viewportIds"), viewport.id])], { shouldValidate: true });
      setCustomViewportOpen(false);
      setMessage(`${viewport.name} was added to this page's available viewports.`);
      customForm.reset({ name: "Custom viewport", width: 1280, height: 800 });
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Custom viewport could not be saved."); }
    finally { setSaving(""); }
  }

  async function createMaintenanceWindow(values: MaintenanceValues) {
    setSaving("window"); setError(""); setMessage("");
    const timezone = monitoringForm.getValues("monitoringTimezone");
    try {
      await websiteRequest(`/websites/${websiteId}/maintenance-windows`, "POST", {
        name: values.name,
        startsAt: localDateTimeToIso(values.startsAt, timezone),
        endsAt: localDateTimeToIso(values.endsAt, timezone),
        timezone,
      });
      const result = await websiteRequest<{ website: WebsiteRecord }>(`/websites/${websiteId}`);
      setWebsite(result.website);
      maintenanceForm.reset({ name: "", startsAt: "", endsAt: "" });
      setMessage("Maintenance window saved. HTTP checks inside the window are recorded separately and excluded from uptime totals.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Maintenance window could not be saved."); }
    finally { setSaving(""); }
  }

  async function toggleWindow(window: MaintenanceWindowRecord) {
    setSaving(window.id); setError(""); setMessage("");
    try {
      await websiteRequest(`/websites/${websiteId}/maintenance-windows/${window.id}`, "PATCH", { enabled: !window.enabled });
      const result = await websiteRequest<{ website: WebsiteRecord }>(`/websites/${websiteId}`);
      setWebsite(result.website);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Maintenance window could not be updated."); }
    finally { setSaving(""); }
  }

  async function deleteWindow(window: MaintenanceWindowRecord) {
    setSaving(window.id); setError(""); setMessage("");
    try {
      await websiteRequest(`/websites/${websiteId}/maintenance-windows/${window.id}`, "DELETE");
      setWebsite((current) => current ? { ...current, maintenanceWindows: current.maintenanceWindows?.filter(({ id }) => id !== window.id) } : current);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Maintenance window could not be removed."); }
    finally { setSaving(""); }
  }

  if (loading) return <div className="flex min-h-56 items-center justify-center gap-2 text-xs text-muted"><LoaderCircle size={16} className="animate-spin" />Loading website settings</div>;
  if (!website) return <section aria-labelledby="website-settings-unavailable" className="mx-auto max-w-2xl rounded-lg border border-line bg-white px-5 py-12 text-center shadow-soft"><CircleAlert size={21} className="mx-auto text-amber-600" /><h1 id="website-settings-unavailable" className="mt-3 text-sm font-semibold text-ink">Website settings unavailable</h1><p role="alert" className="mt-1 text-xs text-muted">{error || "Website not found."}</p><Button asChild variant="outline" className="mt-4"><Link href="/websites"><ArrowLeft size={13} />Websites</Link></Button></section>;
  const windows = website.maintenanceWindows ?? [];

  return <section className="mx-auto max-w-[1050px]">
    <div className="mb-5"><Link href={`/websites/${website.id}`} className="mb-3 inline-flex items-center gap-1 text-[10px] font-medium text-muted hover:text-ink"><ArrowLeft size={12} />{website.name}</Link><h1 className="text-[25px] font-semibold tracking-[-.04em] text-ink">Website settings</h1><p className="mt-1 text-[13px] text-muted">Configure monitoring by website and by page. Uptime checks can be run manually; recurring schedules will be added in a later phase.</p></div>
    {(error || message) && <p role={error ? "alert" : "status"} className={`mb-4 rounded-lg border px-3 py-2.5 text-xs ${error ? "border-red-200 bg-red-50 text-red-700" : "border-emerald-200 bg-emerald-50 text-emerald-800"}`}>{error || message}</p>}

    <form onSubmit={websiteForm.handleSubmit(saveWebsite)} className="mb-4 rounded-xl border border-line bg-white p-4 shadow-soft md:p-5">
      <div className="mb-4"><h2 className="text-sm font-semibold text-ink">Website details and authorization</h2><p className="mt-1 text-[10px] text-muted">Changing the root URL creates a new authorization acknowledgement and must keep existing pages in scope.</p></div>
      <div className="grid gap-3 md:grid-cols-2"><label className={labelClass}>Website name<input {...websiteForm.register("name")} className={fieldClass} />{websiteForm.formState.errors.name && <FieldError message={websiteForm.formState.errors.name.message} />}</label><label className={labelClass}>Authorized root URL<input {...websiteForm.register("rootUrl")} className={fieldClass} />{websiteForm.formState.errors.rootUrl && <FieldError message={websiteForm.formState.errors.rootUrl.message} />}</label><label className={`${labelClass} md:col-span-2`}>Description<textarea {...websiteForm.register("description")} rows={2} className={areaClass} /></label></div>
      <label className="mt-3 flex items-start gap-2 text-[10px] leading-4 text-muted"><input {...websiteForm.register("authorizationAcknowledged")} type="checkbox" className="mt-0.5 h-3.5 w-3.5 accent-teal" />I own this website or have written authorization. Required again only when the root URL changes.</label>
      <Button type="submit" size="sm" className="mt-4" disabled={saving === "website"}>{saving === "website" ? "Saving…" : <><Save size={13} />Save website details</>}</Button>
    </form>

    <form onSubmit={monitoringForm.handleSubmit(saveMonitoring)} className="mb-4 rounded-xl border border-line bg-white p-4 shadow-soft md:p-5">
      <div className="mb-4"><h2 className="text-sm font-semibold text-ink">Domain, SSL and timezone</h2><p className="mt-1 text-[10px] text-muted">Domain and certificate monitoring default to daily checks. Supported schedules range from hourly to daily.</p></div>
      <div className="grid gap-3 md:grid-cols-3"><label className={labelClass}>Timezone<select {...monitoringForm.register("monitoringTimezone")} className={fieldClass}>{[...new Set([...timezones, monitoringForm.getValues("monitoringTimezone")])].map((zone) => <option key={zone} value={zone}>{zone}</option>)}</select></label><IntervalSetting label="Domain expiry interval" enabled={domainMonitoringEnabled} registration={monitoringForm.register("domainIntervalMinutes", { valueAsNumber: true })} values={domainIntervals} /><IntervalSetting label="Certificate interval" enabled={certificateMonitoringEnabled} registration={monitoringForm.register("certificateIntervalMinutes", { valueAsNumber: true })} values={domainIntervals} /></div>
      <label className={`${labelClass} mt-3 block`}>Domain reminder milestones (days before expiry)<input {...monitoringForm.register("domainReminderDaysText")} className={fieldClass} aria-describedby="domain-reminders-help" /><span id="domain-reminders-help" className="mt-1 block text-[10px] font-normal text-muted">Comma separated, 1–365 days. Defaults: 60, 30, 14, 7, 1, plus an expiry event.</span></label>
      <div className="mt-4 flex flex-wrap gap-x-6 gap-y-3"><Toggle registration={monitoringForm.register("domainMonitoringEnabled")} label="Domain expiry monitoring" /><Toggle registration={monitoringForm.register("certificateMonitoringEnabled")} label="SSL certificate monitoring" /><Toggle registration={monitoringForm.register("notifyDomainExpiry")} label="Domain notifications" /><Toggle registration={monitoringForm.register("notifyCertificateExpiry")} label="Certificate notifications" /></div>
      <Button type="submit" size="sm" className="mt-4" disabled={saving === "monitoring"}>{saving === "monitoring" ? "Saving…" : <><Save size={13} />Save website monitoring preferences</>}</Button>
    </form>

    <div className="mb-4 rounded-xl border border-line bg-white p-4 shadow-soft md:p-5">
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between"><div><h2 className="text-sm font-semibold text-ink">Page monitoring configuration</h2><p className="mt-1 text-[10px] text-muted">Each page keeps its own intervals, viewports and comparison settings.</p></div><label className={`${labelClass} sm:w-72`}>Page<select value={pageId} onChange={(event) => setPageId(event.target.value)} className={fieldClass}>{(website.pages ?? []).map((page) => <option key={page.id} value={page.id}>{page.name} — {page.url}</option>)}</select></label></div>
      {selectedPage ? <form onSubmit={pageForm.handleSubmit(savePageConfiguration)}>
        <div className="mb-3 rounded-lg bg-slate-50 px-3 py-2"><p className="text-[11px] font-semibold text-ink">{selectedPage.name}</p><p className="mt-0.5 truncate text-[10px] text-muted">{selectedPage.url}</p></div>
        <div className="grid gap-3 sm:grid-cols-3">{[
          ["visualEnabled", "Visual regression"], ["uptimeEnabled", "Uptime"], ["keywordEnabled", "Keywords"],
        ].map(([name, text]) => <Toggle key={name} registration={pageForm.register(name as keyof PageConfigValues)} label={text} />)}</div>
        <div className="mt-4 grid gap-3 sm:grid-cols-3"><IntervalSetting label="Visual interval" enabled={visualEnabled} registration={pageForm.register("visualIntervalMinutes", { valueAsNumber: true })} values={visualIntervals} /><IntervalSetting label="Uptime interval" enabled={uptimeEnabled} registration={pageForm.register("uptimeIntervalMinutes", { valueAsNumber: true })} values={httpIntervals} /><IntervalSetting label="Keyword interval" enabled={keywordEnabled} registration={pageForm.register("keywordIntervalMinutes", { valueAsNumber: true })} values={httpIntervals} /></div>
        <div className="mt-3 grid gap-3 sm:grid-cols-3"><label className={labelClass}>HTTP timeout (ms)<input type="number" min={250} max={120000} step={250} {...pageForm.register("uptimeTimeoutMs", { valueAsNumber: true })} className={fieldClass} /></label><label className={labelClass}>Maximum redirects<input type="number" min={0} max={10} {...pageForm.register("maxRedirects", { valueAsNumber: true })} className={fieldClass} /></label><label className={labelClass}>Response body limit (bytes)<input type="number" min={1024} max={10485760} step={1024} {...pageForm.register("maxResponseBytes", { valueAsNumber: true })} className={fieldClass} /><span className="mt-1 block text-[10px] font-normal text-muted">Used in memory for keyword matching; body content is not saved.</span></label></div>
        <div className="mt-4 grid gap-3 sm:grid-cols-3"><label className={labelClass}>Pixel color threshold<input type="number" min={0} max={1} step={0.01} {...pageForm.register("pixelThreshold", { valueAsNumber: true })} className={fieldClass} /></label><label className={labelClass}>Visual alert threshold (%)<input type="number" min={0} max={100} step={0.1} {...pageForm.register("visualAlertPercent", { valueAsNumber: true })} className={fieldClass} /></label><label className={labelClass}>Page readiness selector<input {...pageForm.register("readinessSelector")} placeholder="main" className={fieldClass} /></label></div>
        <div className="mt-3 grid gap-3 md:grid-cols-2"><label className={labelClass}>Successful HTTP status codes <span className="font-normal text-muted">(one per line)</span><textarea {...pageForm.register("expectedStatusCodesText")} rows={3} className={areaClass} />{pageForm.formState.errors.expectedStatusCodesText && <FieldError message={pageForm.formState.errors.expectedStatusCodesText.message} />}</label><div className="grid gap-3"><label className={labelClass}>Expected keywords <span className="font-normal text-muted">(one per line)</span><textarea {...pageForm.register("expectedKeywordsText")} rows={3} className={areaClass} />{pageForm.formState.errors.expectedKeywordsText && <FieldError message={pageForm.formState.errors.expectedKeywordsText.message} />}</label><div className="flex flex-wrap items-center gap-4"><label className={labelClass}>Keyword behavior<select {...pageForm.register("keywordMatchMode")} disabled={!keywordEnabled} className={fieldClass}><option value="ALL">Require all keywords</option><option value="ANY">Require any keyword</option></select></label><Toggle registration={pageForm.register("keywordCaseSensitive")} label="Case-sensitive matching" /></div></div><label className={labelClass}>Dynamic content mask selectors <span className="font-normal text-muted">(one CSS selector per line)</span><textarea {...pageForm.register("ignoreSelectorsText")} rows={3} className={areaClass} /><span className="mt-1 block text-[10px] font-normal text-muted">Selected elements are masked in saved screenshots.</span></label><label className={labelClass}>Authorized consent-banner selectors <span className="font-normal text-muted">(one CSS selector per line)</span><textarea {...pageForm.register("consentBannerSelectorsText")} rows={3} className={areaClass} /><span className="mt-1 block text-[10px] font-normal text-muted">Only these explicitly listed same-page elements are hidden during capture.</span></label></div>
        <label className="mt-3 flex items-center gap-2 text-[10px] text-ink"><input type="checkbox" {...pageForm.register("fullPage")} className="h-3.5 w-3.5 accent-teal" />Capture a full-page screenshot</label>
        <div className="mt-4"><div className="flex items-center justify-between"><p className={labelClass}>Selected viewports</p><Button type="button" size="sm" variant="outline" onClick={() => setCustomViewportOpen((value) => !value)}><Plus size={13} />Custom viewport</Button></div><div className="mt-2 grid gap-2 sm:grid-cols-3">{allViewportOptions.map((viewport) => <label key={viewport.id} className="flex items-start gap-2 rounded-lg border border-line p-3"><input type="checkbox" checked={selectedViewportIds.includes(viewport.id)} onChange={(event) => pageForm.setValue("viewportIds", event.target.checked ? [...pageForm.getValues("viewportIds"), viewport.id] : pageForm.getValues("viewportIds").filter((id) => id !== viewport.id), { shouldValidate: true })} className="mt-0.5 h-4 w-4 accent-teal" /><span><span className="block text-[11px] font-semibold text-ink">{viewport.name}</span><span className="mt-0.5 block text-[10px] text-muted">{viewport.width} × {viewport.height}{viewport.isBuiltIn ? " · preset" : " · custom"}</span></span></label>)}</div>{pageForm.formState.errors.viewportIds && <FieldError message={pageForm.formState.errors.viewportIds.message} />}</div>
        {customViewportOpen && <div className="mt-3 grid gap-2 rounded-lg border border-dashed border-slate-300 bg-slate-50/70 p-3 sm:grid-cols-[1fr_120px_120px_auto] sm:items-end"><label className={labelClass}>Name<input {...customForm.register("name")} className={fieldClass} />{customForm.formState.errors.name && <FieldError message={customForm.formState.errors.name.message} />}</label><label className={labelClass}>Width<input type="number" {...customForm.register("width", { valueAsNumber: true })} className={fieldClass} />{customForm.formState.errors.width && <FieldError message={customForm.formState.errors.width.message} />}</label><label className={labelClass}>Height<input type="number" {...customForm.register("height", { valueAsNumber: true })} className={fieldClass} />{customForm.formState.errors.height && <FieldError message={customForm.formState.errors.height.message} />}</label><Button type="button" size="sm" disabled={saving === "viewport"} onClick={() => void customForm.handleSubmit(createCustomViewport)()}>{saving === "viewport" ? "Adding…" : "Add viewport"}</Button></div>}
        <div className="mt-4 flex flex-wrap gap-x-5 gap-y-2 border-t border-line pt-3">{[["notifyVisualChanges", "Visual changes"], ["notifyUptimeIncidents", "Uptime incidents"], ["notifyKeywordFailures", "Keyword failures"]].map(([name, text]) => <Toggle key={name} registration={pageForm.register(name as keyof PageConfigValues)} label={`Notify: ${text}`} />)}</div>
        <Button type="submit" size="sm" className="mt-4" disabled={saving === "page"}>{saving === "page" ? "Saving…" : <><Save size={13} />Save page configuration</>}</Button>
      </form> : <div className="rounded-lg border border-dashed border-line px-4 py-8 text-center"><p className="text-xs font-semibold text-ink">No pages to configure</p><p className="mt-1 text-[10px] text-muted">Add a specific page URL to this website first.</p><Button asChild size="sm" variant="outline" className="mt-3"><Link href={`/websites/${website.id}`}><Plus size={13} />Manage pages</Link></Button></div>}
    </div>

    <div className="rounded-xl border border-line bg-white p-4 shadow-soft md:p-5"><div className="mb-3"><h2 className="text-sm font-semibold text-ink">Maintenance windows</h2><p className="mt-1 text-[10px] text-muted">One-time windows use the website timezone shown above. Checks inside an enabled window are recorded as maintenance misses, excluded from uptime percentages and do not open or update outage incidents.</p></div>
      {windows.length > 0 && <div className="mb-4 divide-y divide-line rounded-lg border border-line">{windows.map((window) => <div key={window.id} className="flex flex-col gap-2 px-3 py-2.5 sm:flex-row sm:items-center"><div className="min-w-0 flex-1"><p className="truncate text-[11px] font-semibold text-ink">{window.name}</p><p className="mt-0.5 text-[10px] text-muted">{new Date(window.startsAt).toLocaleString(undefined, { timeZone: window.timezone })} – {new Date(window.endsAt).toLocaleString(undefined, { timeZone: window.timezone })} ({window.timezone})</p></div><span className={`text-[10px] ${window.enabled ? "text-emerald-700" : "text-slate-400"}`}>{window.enabled ? "Enabled" : "Disabled"}</span><Button size="sm" variant="ghost" disabled={saving === window.id} onClick={() => void toggleWindow(window)}>{window.enabled ? "Disable" : "Enable"}</Button><Button size="icon" variant="ghost" aria-label={`Remove ${window.name}`} disabled={saving === window.id} onClick={() => void deleteWindow(window)}><Trash2 size={13} /></Button></div>)}</div>}
      <form onSubmit={maintenanceForm.handleSubmit(createMaintenanceWindow)} className="grid gap-3 sm:grid-cols-2">
        <label className={labelClass}>Window name<input {...maintenanceForm.register("name")} placeholder="Planned content update" className={fieldClass} />{maintenanceForm.formState.errors.name && <FieldError message={maintenanceForm.formState.errors.name.message} />}</label>
        <label className={labelClass}>Start time<input type="datetime-local" {...maintenanceForm.register("startsAt")} className={fieldClass} />{maintenanceForm.formState.errors.startsAt && <FieldError message={maintenanceForm.formState.errors.startsAt.message} />}</label>
        <label className={labelClass}>End time<input type="datetime-local" {...maintenanceForm.register("endsAt")} className={fieldClass} />{maintenanceForm.formState.errors.endsAt && <FieldError message={maintenanceForm.formState.errors.endsAt.message} />}</label>
        <div className="flex items-end"><Button type="submit" size="sm" disabled={saving === "window"}>{saving === "window" ? "Saving…" : <><Plus size={13} />Add maintenance window</>}</Button></div>
      </form>
    </div>
  </section>;
}

function isCredentialFreeHttpUrl(value: string): boolean { try { const url = new URL(value); return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password; } catch { return false; } }
function localDateTimeToIso(value: string, timezone: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!match) throw new Error("Enter a valid maintenance date and time.");
  const desired = match.slice(1).map(Number);
  const targetMs = Date.UTC(desired[0]!, desired[1]! - 1, desired[2]!, desired[3]!, desired[4]!);
  let candidateMs = targetMs;
  const formatter = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const parts = formatter.formatToParts(new Date(candidateMs));
    const numbers = ["year", "month", "day", "hour", "minute"].map((part) => Number(parts.find(({ type }) => type === part)?.value));
    const representedMs = Date.UTC(numbers[0]!, numbers[1]! - 1, numbers[2]!, numbers[3]!, numbers[4]!);
    const correction = targetMs - representedMs;
    if (correction === 0) return new Date(candidateMs).toISOString();
    candidateMs += correction;
  }
  throw new Error("That local time does not exist in the selected timezone. Choose a different time.");
}
function defaultPageConfig(): PageConfigValues { return { visualEnabled: true, visualIntervalMinutes: 60, uptimeEnabled: false, uptimeIntervalMinutes: 5, uptimeTimeoutMs: 10000, maxRedirects: 5, maxResponseBytes: 1048576, keywordEnabled: false, keywordIntervalMinutes: 5, keywordCaseSensitive: false, keywordMatchMode: "ALL", fullPage: true, pixelThreshold: 0.1, visualAlertPercent: 0.5, readinessSelector: "", consentBannerSelectorsText: "", expectedKeywordsText: "", expectedStatusCodesText: "200", ignoreSelectorsText: "", viewportIds: [], notifyVisualChanges: true, notifyUptimeIncidents: true, notifyKeywordFailures: true }; }
function defaultConfigRecord(): MonitorConfiguration { return { id: "", visualEnabled: true, visualIntervalMinutes: 60, uptimeEnabled: false, uptimeIntervalMinutes: 5, uptimeTimeoutMs: 10000, maxRedirects: 5, maxResponseBytes: 1048576, keywordEnabled: false, keywordIntervalMinutes: 5, keywordCaseSensitive: false, keywordMatchMode: "ALL", fullPage: true, waitUntil: "networkidle", timeoutMs: 30000, pixelThreshold: 0.1, diffThreshold: 0.005, readinessSelector: null, consentBannerSelectors: [], expectedStatusCodes: [200], requiredKeywords: [], notifyVisualChanges: true, notifyUptimeIncidents: true, notifyKeywordFailures: true, viewports: [], createdAt: "", updatedAt: "" }; }
function FieldError({ message }: { message?: string }) { return message ? <span role="alert" className="mt-1 block text-[10px] text-red-700">{message}</span> : null; }

function IntervalSetting({ label, enabled, registration, values }: { label: string; enabled: boolean; registration: UseFormRegisterReturn; values: readonly number[] }) {
  return <label className={labelClass}>{label}<select {...registration} disabled={!enabled} className={fieldClass}>{values.map((value) => <option key={value} value={value}>{intervalLabel(value)}</option>)}</select></label>;
}

function Toggle({ registration, label }: { registration: UseFormRegisterReturn; label: string }) {
  return <label className="flex items-center gap-2 text-[10px] text-ink"><input type="checkbox" {...registration} className="h-3.5 w-3.5 accent-teal" />{label}</label>;
}
