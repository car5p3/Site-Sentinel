"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useFieldArray, useForm, useWatch } from "react-hook-form";
import { z } from "zod";
import { ArrowLeft, ArrowRight, Check, Globe2, LoaderCircle, Plus, ShieldCheck, X } from "lucide-react";
import type { ViewportOption } from "@sitesentinel/shared-types";
import { Button } from "@/components/ui/button";
import { websiteRequest, WebsiteRequestError } from "@/lib/websites.client";

const visualIntervals = [15, 30, 60, 180, 360, 720, 1440] as const;
const httpIntervals = [1, 5, 10, 15, 30, 60] as const;
const domainIntervals = [60, 180, 360, 720, 1440] as const;
const publicWebUrl = z.string().trim().url("Enter a complete HTTP or HTTPS URL.").refine((value) => {
  try { const url = new URL(value); return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password; } catch { return false; }
}, "Use HTTP or HTTPS and do not embed credentials in the URL.");

const websiteWizardSchema = z.object({
  name: z.string().trim().min(1, "Enter a website name.").max(160),
  rootUrl: publicWebUrl,
  description: z.string().trim().max(10000),
  authorizationAcknowledged: z.boolean().refine(Boolean, "Confirm ownership or written authorization."),
  authorizationReference: z.string().trim().max(512),
  pages: z.array(z.object({
    name: z.string().trim().min(1, "Enter a page name.").max(160),
    url: publicWebUrl,
  })).min(1, "Add at least one page URL you want to monitor."),
  monitoringTimezone: z.string().trim().min(1),
  visualEnabled: z.boolean(),
  visualIntervalMinutes: z.number().int().refine((value) => (visualIntervals as readonly number[]).includes(value)),
  uptimeEnabled: z.boolean(),
  uptimeIntervalMinutes: z.number().int().refine((value) => (httpIntervals as readonly number[]).includes(value)),
  keywordEnabled: z.boolean(),
  keywordIntervalMinutes: z.number().int().refine((value) => (httpIntervals as readonly number[]).includes(value)),
  expectedKeywordsText: z.string().max(4000),
  fullPage: z.boolean(),
  pixelThreshold: z.number().min(0).max(1),
  visualAlertPercent: z.number().min(0).max(100),
  readinessSelector: z.string().max(1024),
  ignoreSelectorsText: z.string().max(20480),
  viewportIds: z.array(z.string().uuid()).min(1, "Choose at least one viewport."),
  notifyVisualChanges: z.boolean(),
  notifyUptimeIncidents: z.boolean(),
  notifyKeywordFailures: z.boolean(),
  domainMonitoringEnabled: z.boolean(),
  domainIntervalMinutes: z.number().int().refine((value) => (domainIntervals as readonly number[]).includes(value)),
  certificateMonitoringEnabled: z.boolean(),
  certificateIntervalMinutes: z.number().int().refine((value) => (domainIntervals as readonly number[]).includes(value)),
  notifyDomainExpiry: z.boolean(),
  notifyCertificateExpiry: z.boolean(),
}).superRefine((values, context) => {
  if (values.keywordEnabled && !values.expectedKeywordsText.split(/\r?\n/).some((word) => word.trim())) {
    context.addIssue({ code: "custom", path: ["expectedKeywordsText"], message: "Add at least one expected keyword before enabling keyword monitoring." });
  }
});

type WebsiteWizardValues = z.infer<typeof websiteWizardSchema>;

const initialValues: WebsiteWizardValues = {
  name: "",
  rootUrl: "",
  description: "",
  authorizationAcknowledged: false,
  authorizationReference: "",
  pages: [],
  monitoringTimezone: "UTC",
  visualEnabled: true,
  visualIntervalMinutes: 60,
  uptimeEnabled: false,
  uptimeIntervalMinutes: 5,
  keywordEnabled: false,
  keywordIntervalMinutes: 5,
  expectedKeywordsText: "",
  fullPage: true,
  pixelThreshold: 0.1,
  visualAlertPercent: 0.5,
  readinessSelector: "",
  ignoreSelectorsText: "",
  viewportIds: [],
  notifyVisualChanges: true,
  notifyUptimeIncidents: true,
  notifyKeywordFailures: true,
  domainMonitoringEnabled: false,
  domainIntervalMinutes: 1440,
  certificateMonitoringEnabled: false,
  certificateIntervalMinutes: 1440,
  notifyDomainExpiry: true,
  notifyCertificateExpiry: true,
};

const fieldClass = "mt-1 h-10 w-full rounded-lg border border-line bg-white px-3 text-xs text-ink outline-none transition focus:border-teal focus:ring-2 focus:ring-teal/10";
const textAreaClass = "mt-1 min-h-20 w-full rounded-lg border border-line bg-white px-3 py-2 text-xs text-ink outline-none transition focus:border-teal focus:ring-2 focus:ring-teal/10";
const labelClass = "text-[11px] font-medium text-ink";

export function WebsiteWizard() {
  const router = useRouter();
  const form = useForm<WebsiteWizardValues>({ resolver: zodResolver(websiteWizardSchema), defaultValues: initialValues });
  const pages = useFieldArray({ control: form.control, name: "pages" });
  const [step, setStep] = useState(1);
  const [viewports, setViewports] = useState<ViewportOption[]>([]);
  const [viewportError, setViewportError] = useState("");
  const [busy, setBusy] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [viewportLoading, setViewportLoading] = useState(true);

  useEffect(() => {
    if (step !== 3 || viewports.length) return;
    let active = true;
    void websiteRequest<{ viewports: ViewportOption[] }>("/viewports")
      .then(({ viewports: options }) => {
        if (!active) return;
        setViewports(options);
        if (!form.getValues("viewportIds").length) form.setValue("viewportIds", options.map(({ id }) => id), { shouldValidate: true });
      })
      .catch((cause: unknown) => { if (active) setViewportError(cause instanceof Error ? cause.message : "Viewport presets could not be loaded."); })
      .finally(() => { if (active) setViewportLoading(false); });
    return () => { active = false; };
  }, [form, step, viewports.length]);

  async function continueToNextStep() {
    if (step === 2 && pages.fields.length === 0) {
      form.setError("pages", { type: "manual", message: "Add at least one page URL you want to monitor." });
      return;
    }
    const fields: Array<keyof WebsiteWizardValues> = step === 1
      ? ["name", "rootUrl", "description", "authorizationAcknowledged"]
      : ["pages"];
    if (await form.trigger(fields)) setStep((value) => value + 1);
  }

  async function submit(values: WebsiteWizardValues) {
    setBusy(true);
    setSubmitError("");
    const expectedKeywords = [...new Set(values.expectedKeywordsText.split(/\r?\n/).map((word) => word.trim()).filter(Boolean))];
    const ignoreSelectors = [...new Set(values.ignoreSelectorsText.split(/\r?\n/).map((selector) => selector.trim()).filter(Boolean))];
    try {
      const created = await websiteRequest<{ website: { id: string } }>("/websites", "POST", {
        name: values.name,
        rootUrl: values.rootUrl,
        description: values.description || undefined,
        authorizationAcknowledged: values.authorizationAcknowledged,
        authorizationReference: values.authorizationReference || undefined,
        monitoringTimezone: values.monitoringTimezone,
        domainMonitoringEnabled: values.domainMonitoringEnabled,
        domainIntervalMinutes: values.domainIntervalMinutes,
        certificateMonitoringEnabled: values.certificateMonitoringEnabled,
        certificateIntervalMinutes: values.certificateIntervalMinutes,
        notifyDomainExpiry: values.notifyDomainExpiry,
        notifyCertificateExpiry: values.notifyCertificateExpiry,
        pages: values.pages.map((page) => ({
          name: page.name,
          url: page.url,
          configuration: {
            visualEnabled: values.visualEnabled,
            visualIntervalMinutes: values.visualIntervalMinutes,
            uptimeEnabled: values.uptimeEnabled,
            uptimeIntervalMinutes: values.uptimeIntervalMinutes,
            keywordEnabled: values.keywordEnabled,
            keywordIntervalMinutes: values.keywordIntervalMinutes,
            expectedKeywords,
            fullPage: values.fullPage,
            pixelThreshold: values.pixelThreshold,
            visualAlertPercent: values.visualAlertPercent,
            readinessSelector: values.readinessSelector || null,
            ignoreSelectors,
            viewportIds: values.viewportIds,
            notifyVisualChanges: values.notifyVisualChanges,
            notifyUptimeIncidents: values.notifyUptimeIncidents,
            notifyKeywordFailures: values.notifyKeywordFailures,
          },
        })),
      });
      router.push(`/websites/${created.website.id}`);
      router.refresh();
    } catch (cause) {
      if (cause instanceof WebsiteRequestError && cause.status === 401) router.replace("/login?reason=expired");
      else setSubmitError(cause instanceof Error ? cause.message : "Website setup could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  const selectedViewportIds = useWatch({ control: form.control, name: "viewportIds" });
  const visualEnabled = useWatch({ control: form.control, name: "visualEnabled" });
  const uptimeEnabled = useWatch({ control: form.control, name: "uptimeEnabled" });
  const keywordEnabled = useWatch({ control: form.control, name: "keywordEnabled" });
  const domainMonitoringEnabled = useWatch({ control: form.control, name: "domainMonitoringEnabled" });
  const certificateMonitoringEnabled = useWatch({ control: form.control, name: "certificateMonitoringEnabled" });

  return <section className="mx-auto max-w-[900px]">
    <div className="mb-6"><p className="mb-1 text-[11px] font-medium text-muted">Websites / New</p><h1 className="text-[25px] font-semibold tracking-[-.04em] text-ink">Add a website</h1><p className="mt-1 text-[13px] text-muted">Register an authorized site and choose each page yourself. SiteSentinel does not crawl the website.</p></div>
    <div className="mb-4 grid grid-cols-3 gap-2" aria-label="Website setup progress">
      {["Website", "Pages", "Monitoring"].map((name, index) => { const current = index + 1; return <div key={name} className={`border-b-2 pb-2 text-[10px] font-medium ${step >= current ? "border-teal text-ink" : "border-slate-200 text-slate-400"}`}><span className="mr-1.5 inline-flex h-5 w-5 items-center justify-center rounded-full bg-slate-100 text-[9px]">{step > current ? <Check size={11} /> : current}</span>{name}</div>; })}
    </div>

    <form onSubmit={form.handleSubmit(submit)} className="rounded-xl border border-line bg-white shadow-soft">
      {step === 1 && <div className="space-y-5 p-5 md:p-7">
        <div><h2 className="text-base font-semibold text-ink">Website details</h2><p className="mt-1 text-xs text-muted">The root URL sets the allowed origin and optional path boundary for manually entered pages.</p></div>
        <div className="grid gap-4 md:grid-cols-2">
          <label className={labelClass}>Website name<input {...form.register("name")} placeholder="Acme storefront" className={fieldClass} />{form.formState.errors.name && <FieldError message={form.formState.errors.name.message} />}</label>
          <label className={labelClass}>Website URL<input {...form.register("rootUrl")} type="url" placeholder="https://www.example.com" className={fieldClass} />{form.formState.errors.rootUrl && <FieldError message={form.formState.errors.rootUrl.message} />}</label>
        </div>
        <label className={labelClass}>Description <span className="font-normal text-muted">(optional)</span><textarea {...form.register("description")} rows={3} placeholder="What does this website represent?" className={textAreaClass} />{form.formState.errors.description && <FieldError message={form.formState.errors.description.message} />}</label>
        <label className="flex items-start gap-3 rounded-lg border border-line bg-slate-50/70 p-3.5"><input type="checkbox" {...form.register("authorizationAcknowledged")} className="mt-0.5 h-4 w-4 accent-teal" /><span className="text-xs leading-5 text-ink">I own this website or have written authorization from its owner to monitor it. I understand that only the URLs I enter will be monitored.<span className="mt-1 block text-[10px] text-muted">This confirmation and its timestamp are stored with the website record.</span>{form.formState.errors.authorizationAcknowledged && <FieldError message={form.formState.errors.authorizationAcknowledged.message} />}</span></label>
        <label className={labelClass}>Authorization record <span className="font-normal text-muted">(optional reference)</span><input {...form.register("authorizationReference")} placeholder="Ticket or written approval reference" className={fieldClass} /></label>
      </div>}

      {step === 2 && <div className="space-y-5 p-5 md:p-7">
        <div className="flex items-start gap-3"><span className="mt-0.5 text-teal"><Globe2 size={18} /></span><div><h2 className="text-base font-semibold text-ink">Choose pages explicitly</h2><p className="mt-1 text-xs leading-5 text-muted">Add only URLs inside the authorized origin and path. No links will be discovered or crawled.</p></div></div>
        <div className="space-y-3">{pages.fields.map((field, index) => <div key={field.id} className="grid gap-3 rounded-lg border border-line p-3 md:grid-cols-[.7fr_1.3fr_auto] md:items-start">
          <label className={labelClass}>Page name<input {...form.register(`pages.${index}.name`)} placeholder="Homepage" className={fieldClass} />{form.formState.errors.pages?.[index]?.name && <FieldError message={form.formState.errors.pages[index]?.name?.message} />}</label>
          <label className={labelClass}>Page URL<input {...form.register(`pages.${index}.url`)} type="url" placeholder="https://www.example.com/" className={fieldClass} />{form.formState.errors.pages?.[index]?.url && <FieldError message={form.formState.errors.pages[index]?.url?.message} />}</label>
          <Button type="button" size="icon" variant="ghost" aria-label={`Remove ${form.getValues(`pages.${index}.name`) || "page"}`} className="mt-5 text-muted" onClick={() => pages.remove(index)}><X size={15} /></Button>
        </div>)}</div>
        {form.formState.errors.pages?.message && <FieldError message={form.formState.errors.pages.message} />}
        <Button type="button" variant="outline" onClick={() => { form.clearErrors("pages"); pages.append({ name: "", url: "" }); }}><Plus size={14} />Add page</Button>
      </div>}

      {step === 3 && <div className="space-y-6 p-5 md:p-7">
        <div><h2 className="text-base font-semibold text-ink">Monitoring preferences</h2><p className="mt-1 text-xs text-muted">Settings are saved independently for each selected page. No checks are queued in this phase.</p></div>
        {viewportLoading && <p className="flex items-center gap-2 text-xs text-muted"><LoaderCircle size={14} className="animate-spin" />Loading viewport presets</p>}
        {viewportError && <p role="alert" className="text-xs text-red-700">{viewportError}</p>}
        <div className="grid gap-3 md:grid-cols-3">{[
          { name: "visualEnabled" as const, title: "Visual comparisons", description: "Capture page appearance" },
          { name: "uptimeEnabled" as const, title: "Uptime checks", description: "Check HTTP availability" },
          { name: "keywordEnabled" as const, title: "Keyword checks", description: "Look for expected text" },
        ].map((item) => <label key={item.name} className="flex items-start gap-3 rounded-lg border border-line p-3"><input type="checkbox" {...form.register(item.name)} className="mt-0.5 h-4 w-4 accent-teal" /><span><span className="block text-xs font-semibold text-ink">{item.title}</span><span className="mt-1 block text-[10px] text-muted">{item.description}</span></span></label>)}</div>
        <div className="grid gap-4 sm:grid-cols-3">
          <label className={labelClass}>Visual interval<select {...form.register("visualIntervalMinutes", { valueAsNumber: true })} disabled={!visualEnabled} className={fieldClass}>{visualIntervals.map((value) => <option key={value} value={value}>{formatInterval(value)}</option>)}</select></label>
          <label className={labelClass}>Uptime interval<select {...form.register("uptimeIntervalMinutes", { valueAsNumber: true })} disabled={!uptimeEnabled} className={fieldClass}>{httpIntervals.map((value) => <option key={value} value={value}>{formatInterval(value)}</option>)}</select></label>
          <label className={labelClass}>Keyword interval<select {...form.register("keywordIntervalMinutes", { valueAsNumber: true })} disabled={!keywordEnabled} className={fieldClass}>{httpIntervals.map((value) => <option key={value} value={value}>{formatInterval(value)}</option>)}</select></label>
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          <label className={labelClass}>Pixel color threshold<input type="number" min={0} max={1} step={0.01} {...form.register("pixelThreshold", { valueAsNumber: true })} className={fieldClass} />{form.formState.errors.pixelThreshold && <FieldError message={form.formState.errors.pixelThreshold.message} />}</label>
          <label className={labelClass}>Visual alert threshold (%)<input type="number" min={0} max={100} step={0.1} {...form.register("visualAlertPercent", { valueAsNumber: true })} className={fieldClass} />{form.formState.errors.visualAlertPercent && <FieldError message={form.formState.errors.visualAlertPercent.message} />}</label>
          <label className={labelClass}>Page readiness selector<input {...form.register("readinessSelector")} placeholder="main" className={fieldClass} /></label>
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          <label className={labelClass}>Expected keywords <span className="font-normal text-muted">(one per line)</span><textarea {...form.register("expectedKeywordsText")} rows={3} placeholder="Free shipping&#10;In stock" className={textAreaClass} />{form.formState.errors.expectedKeywordsText && <FieldError message={form.formState.errors.expectedKeywordsText.message} />}</label>
          <label className={labelClass}>Ignore-region selectors <span className="font-normal text-muted">(one CSS selector per line)</span><textarea {...form.register("ignoreSelectorsText")} rows={3} placeholder=".live-clock&#10;[data-volatile='true']" className={textAreaClass} /></label>
        </div>
        <label className="flex items-center gap-2 text-xs text-ink"><input type="checkbox" {...form.register("fullPage")} className="h-4 w-4 accent-teal" />Capture a full-page screenshot</label>
        <div><p className={labelClass}>Viewports <span className="font-normal text-muted">(choose one or more)</span></p><div className="mt-2 grid gap-2 sm:grid-cols-3">{viewports.map((viewport) => <label key={viewport.id} className="flex items-start gap-2 rounded-lg border border-line p-3"><input type="checkbox" checked={selectedViewportIds.includes(viewport.id)} onChange={(event) => form.setValue("viewportIds", event.target.checked ? [...selectedViewportIds, viewport.id] : selectedViewportIds.filter((id) => id !== viewport.id), { shouldValidate: true })} className="mt-0.5 h-4 w-4 accent-teal" /><span><span className="block text-[11px] font-semibold text-ink">{viewport.name}</span><span className="mt-0.5 block text-[10px] text-muted">{viewport.width} × {viewport.height}</span></span></label>)}</div>{form.formState.errors.viewportIds && <FieldError message={form.formState.errors.viewportIds.message} />}</div>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className={labelClass}>Domain expiry monitoring<select {...form.register("domainMonitoringEnabled", { setValueAs: (value) => value === "true" })} className={fieldClass}><option value="false">Disabled</option><option value="true">Enabled</option></select></label>
          <label className={labelClass}>Domain interval<select {...form.register("domainIntervalMinutes", { valueAsNumber: true })} disabled={!domainMonitoringEnabled} className={fieldClass}>{domainIntervals.map((value) => <option key={value} value={value}>{formatInterval(value)}</option>)}</select></label>
          <label className={labelClass}>SSL certificate monitoring<select {...form.register("certificateMonitoringEnabled", { setValueAs: (value) => value === "true" })} className={fieldClass}><option value="false">Disabled</option><option value="true">Enabled</option></select></label>
          <label className={labelClass}>Certificate interval<select {...form.register("certificateIntervalMinutes", { valueAsNumber: true })} disabled={!certificateMonitoringEnabled} className={fieldClass}>{domainIntervals.map((value) => <option key={value} value={value}>{formatInterval(value)}</option>)}</select></label>
        </div>
        <label className={labelClass}>Timezone<input {...form.register("monitoringTimezone")} list="site-timezones" className={fieldClass} /><datalist id="site-timezones">{commonTimezones.map((timezone) => <option key={timezone} value={timezone} />)}</datalist></label>
        <div className="flex flex-wrap gap-x-5 gap-y-2 border-t border-line pt-4">{[
          ["notifyVisualChanges", "Visual change notifications"], ["notifyUptimeIncidents", "Uptime notifications"], ["notifyKeywordFailures", "Keyword notifications"], ["notifyDomainExpiry", "Domain expiry notifications"], ["notifyCertificateExpiry", "Certificate notifications"],
        ].map(([name, text]) => <label key={name} className="flex items-center gap-2 text-[10px] text-muted"><input type="checkbox" {...form.register(name as keyof WebsiteWizardValues)} className="h-3.5 w-3.5 accent-teal" />{text}</label>)}</div>
      </div>}

      {submitError && <p role="alert" className="mx-5 mb-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-700 md:mx-7">{submitError}</p>}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-5 py-4 md:px-7">
        <Button type="button" variant="outline" onClick={() => step === 1 ? router.push("/websites") : setStep((value) => value - 1)}><ArrowLeft size={14} />{step === 1 ? "Cancel" : "Back"}</Button>
        {step < 3 ? <Button type="button" onClick={() => void continueToNextStep()}>Continue<ArrowRight size={14} /></Button> : <Button type="submit" disabled={busy || viewportLoading || !viewports.length}>{busy ? <><LoaderCircle size={14} className="animate-spin" />Saving</> : <><ShieldCheck size={14} />Save website settings</>}</Button>}
      </div>
    </form>
    <p className="mt-3 text-center text-[10px] text-muted"><Link href="/websites" className="underline underline-offset-2">Return to websites</Link></p>
  </section>;
}

function FieldError({ message }: { message?: string }) {
  return message ? <span role="alert" className="mt-1 block text-[10px] text-red-700">{message}</span> : null;
}

function formatInterval(value: number): string {
  if (value === 1) return "Every minute";
  if (value < 60) return `Every ${value} minutes`;
  const hours = value / 60;
  return hours === 24 ? "Daily" : `Every ${hours} hour${hours === 1 ? "" : "s"}`;
}

const commonTimezones = ["UTC", "Asia/Karachi", "Asia/Kolkata", "Asia/Tokyo", "Asia/Singapore", "Europe/London", "Europe/Paris", "America/New_York", "America/Los_Angeles", "Australia/Sydney"];
