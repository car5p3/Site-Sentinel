export type AnalyticsRange = "24h" | "7d" | "30d" | "90d";

export interface WebsiteOverviewRecord {
  id: string;
  name: string;
  rootUrl: string;
  websiteState: "ACTIVE" | "PAUSED" | "ARCHIVED";
  currentStatus: "UP" | "DOWN" | "UNKNOWN" | "PAUSED" | "ARCHIVED";
  activelyMonitored: boolean;
  uptimePercent: number | null;
  latestResponseTimeMs: number | null;
  latestVisualChangePercent: number | null;
  domainExpiresAt: string | null;
  sslExpiresAt: string | null;
  lastCheckAt: string | null;
  nextScheduledAt: string | null;
}

export interface DashboardResponse {
  generatedAt: string;
  range: AnalyticsRange;
  summary: {
    totalWebsites: number;
    activelyMonitoredWebsites: number;
    onlineWebsites: number;
    offlineWebsites: number;
    unknownWebsites: number;
    openIncidents: number;
    pendingVisualChanges: number;
    domainsExpiringSoon: number;
    sslCertificatesExpiringSoon: number;
    averageResponseTimeMs: number | null;
    overallUptimePercent: number | null;
    uptimeSamples: number;
  };
  charts: {
    responseTimeTrend: Array<{ at: string; responseTimeMs: number | null }>;
    uptimeHistory: Array<{ at: string; uptimePercent: number | null; samples: number }>;
    visualChangeTrend: Array<{ at: string; changePercent: number | null; samples: number }>;
    incidentFrequency: Array<{ at: string; incidentCount: number }>;
    expirationOverview: Array<{ bucket: string; domains: number; sslCertificates: number }>;
  };
  activity: {
    visualChanges: Array<{ id: string; result: string; reviewStatus: string; changePercentage: number | null; completedAt: string; website: { id: string; name: string }; websitePage: { id: string; name: string } }>;
    incidents: Array<{ id: string; type: string; severity: string; status: string; title: string; lastDetectedAt: string; website: { id: string; name: string }; websitePage: { id: string; name: string } | null }>;
    recoveries: Array<{ id: string; summary: string; createdAt: string; incident: { id: string; type: string; website: { id: string; name: string }; websitePage: { id: string; name: string } | null } }>;
    pendingBaselines: Array<{ id: string; version: number; createdAt: string; website: { id: string; name: string }; page: { id: string; name: string }; viewport: string }>;
    upcomingExpirations: Array<{ kind: string; website: { id: string; name: string; rootUrl: string }; expiresAt: string; daysRemaining: number }>;
    monitoringFailures: Array<{ id: string; type: string; status: string; scheduledFor: string; errorCode: string | null; errorSummary: string | null; website: { id: string; name: string }; websitePage: { id: string; name: string } | null }>;
  };
  definitions: { overallUptime: string; websiteUptime: string; websiteStatus: string; responseTime: string; incidentFrequency: string; expirySoon: string };
}

export interface WebsiteOverviewResponse {
  websites: WebsiteOverviewRecord[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
  range: AnalyticsRange;
}

export interface WebsiteAnalyticsResponse {
  generatedAt: string;
  range: AnalyticsRange;
  website: WebsiteOverviewRecord;
  charts: Pick<DashboardResponse["charts"], "responseTimeTrend" | "uptimeHistory" | "visualChangeTrend" | "incidentFrequency">;
}
