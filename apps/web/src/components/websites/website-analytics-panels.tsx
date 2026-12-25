"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Activity, CircleAlert, LoaderCircle } from "lucide-react";
import { CartesianGrid, Line, LineChart, Tooltip, XAxis, YAxis } from "recharts";
import { Button } from "@/components/ui/button";
import { ChartContainer, ChartTooltipStyle } from "@/components/ui/chart";
import type { WebsiteAnalyticsResponse } from "@/lib/analytics.types";
import { WebsiteRequestError, websiteRequest } from "@/lib/websites.client";

interface IncidentItem {
  id: string; type: string; severity: string; status: string; title: string; lastDetectedAt: string; occurrenceCount: number;
  website: { id: string; name: string }; page: { id: string; name: string; url: string } | null;
}

export function WebsiteAnalyticsOverview({ data, error, retry }: { data: WebsiteAnalyticsResponse | null; error?: string; retry?: () => void }) {
  if (!data && error) return <ErrorPanel message={error} retry={retry ?? (() => undefined)} />;
  if (!data) return <div className="animate-pulse rounded-xl border border-line bg-white p-5"><div className="h-5 w-1/3 rounded bg-slate-100" /><div className="mt-4 h-56 rounded-lg bg-slate-100" /></div>;
  const points = data.charts.responseTimeTrend.map((point) => ({ ...point, label: new Date(point.at).toLocaleDateString(undefined, { month: "short", day: "numeric", ...(data.range === "24h" ? { hour: "numeric" } : {}) }) }));
  const anyResponse = points.some((point) => point.responseTimeMs !== null);
  return <div className="space-y-3">
    <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <DetailMetric label="Current availability" value={data.website.currentStatus} help="Latest non-maintenance HTTP result" />
      <DetailMetric label="Uptime" value={data.website.uptimePercent === null ? "Unavailable" : `${data.website.uptimePercent.toFixed(2)}%`} help={data.website.uptimePercent === null ? "No eligible HTTP samples" : "Sample-based in the selected range"} />
      <DetailMetric label="Latest response" value={data.website.latestResponseTimeMs === null ? "Unavailable" : `${data.website.latestResponseTimeMs} ms`} help="Latest recorded non-maintenance check" />
      <DetailMetric label="Last check" value={data.website.lastCheckAt ? new Date(data.website.lastCheckAt).toLocaleString() : "Never"} help={data.website.nextScheduledAt ? `Next scheduled ${new Date(data.website.nextScheduledAt).toLocaleString()}` : "No enabled recurring schedule"} />
    </section>
    <section className="rounded-xl border border-line bg-white p-4 shadow-soft"><h2 className="text-xs font-semibold text-ink">Response time trend</h2><p className="mt-1 text-[10px] text-muted">Average recorded HTTP response time per UTC bucket. Missing buckets have no measurement.</p>{anyResponse ? <div className="mt-3"><ChartContainer label={`Response times for ${data.website.name}`}><LineChart data={points} margin={{ top: 10, right: 8, bottom: 0, left: -12 }}><CartesianGrid stroke="var(--ss-chart-grid)" vertical={false} /><XAxis dataKey="label" tickLine={false} axisLine={false} minTickGap={30} tick={{ fontSize: 9, fill: "var(--ss-chart-label)" }} /><YAxis tickLine={false} axisLine={false} width={44} tick={{ fontSize: 9, fill: "var(--ss-chart-label)" }} /><Tooltip contentStyle={ChartTooltipStyle()} formatter={(value) => [value === null ? "No check" : `${value} ms`, "Average response"]} /><Line type="monotone" dataKey="responseTimeMs" stroke="#2563eb" strokeWidth={2} dot={false} connectNulls={false} /></LineChart></ChartContainer></div> : <EmptyNotice title="No response time samples" detail="A trend appears after this website has recorded HTTP checks." />}</section>
    <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-[9px] leading-4 text-muted">Uptime uses successful checks divided by successful, failed and error checks. Maintenance and missed checks are excluded; no samples are reported as unavailable.</div>
  </div>;
}

export function WebsiteIncidentsPanel({ websiteId }: { websiteId: string }) {
  const router = useRouter();
  const [incidents, setIncidents] = useState<IncidentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    void websiteRequest<{ incidents: IncidentItem[] }>(`/incidents?websiteId=${websiteId}&page=1&pageSize=20`)
      .then((value) => { if (active) { setIncidents(value.incidents); setError(""); } })
      .catch((cause: unknown) => { if (active) { if (cause instanceof WebsiteRequestError && cause.status === 401) router.replace("/login?reason=expired"); setError(cause instanceof Error ? cause.message : "Incidents could not be loaded."); } })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [retry, router, websiteId]);
  if (loading) return <LoadingPanel label="Loading website incidents" />;
  if (error) return <ErrorPanel message={error} retry={() => { setLoading(true); setError(""); setRetry((value) => value + 1); }} />;
  if (!incidents.length) return <EmptyNotice title="No incidents recorded" detail="Confirmed website conditions will appear here when monitoring detects them." />;
  return <section className="overflow-hidden rounded-xl border border-line bg-white shadow-soft"><div className="divide-y divide-line">{incidents.map((incident) => <article key={incident.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"><div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><span className={`rounded-full px-2 py-0.5 text-[9px] font-semibold ${incident.severity === "CRITICAL" || incident.severity === "HIGH" ? "bg-rose-50 text-rose-700" : "bg-amber-50 text-amber-800"}`}>{incident.severity}</span><span className="rounded-full bg-slate-100 px-2 py-0.5 text-[9px] font-medium text-slate-600">{incident.status}</span><span className="text-[9px] text-muted">{incident.type.replaceAll("_", " ")}</span></div><h3 className="mt-1 text-xs font-semibold text-ink">{incident.title}</h3><p className="mt-0.5 truncate text-[10px] text-muted">{incident.page?.name ?? incident.website.name} · {incident.occurrenceCount} occurrence{incident.occurrenceCount === 1 ? "" : "s"}</p></div><div className="flex items-center justify-between gap-3 sm:justify-end"><time className="text-[9px] text-muted">{new Date(incident.lastDetectedAt).toLocaleString()}</time><Button asChild size="sm" variant="outline"><Link href={`/incidents/${incident.id}`}>Details</Link></Button></div></article>)}</div></section>;
}

function DetailMetric({ label, value, help }: { label: string; value: string; help: string }) { return <article className="rounded-xl border border-line bg-white px-3 py-3 shadow-soft"><p className="text-[9px] font-medium text-muted">{label}</p><p className="mt-1 truncate text-sm font-semibold text-ink">{value}</p><p className="mt-1 text-[9px] text-muted">{help}</p></article>; }
function EmptyNotice({ title, detail }: { title: string; detail: string }) { return <div className="flex min-h-40 flex-col items-center justify-center rounded-xl border border-dashed border-line bg-white px-4 text-center"><Activity size={20} className="text-slate-300" /><h3 className="mt-2 text-xs font-semibold text-ink">{title}</h3><p className="mt-1 max-w-md text-[10px] leading-4 text-muted">{detail}</p></div>; }
function LoadingPanel({ label }: { label: string }) { return <div aria-live="polite" className="flex min-h-40 items-center justify-center gap-2 rounded-xl border border-line bg-white text-xs text-muted"><LoaderCircle size={15} className="animate-spin" />{label}</div>; }
function ErrorPanel({ message, retry }: { message: string; retry: () => void }) { return <div className="rounded-xl border border-rose-200 bg-white p-5 text-center"><CircleAlert size={20} className="mx-auto text-rose-600" /><p role="alert" className="mt-2 text-xs text-rose-700">{message}</p><Button size="sm" variant="outline" className="mt-3" onClick={retry}>Try again</Button></div>; }
