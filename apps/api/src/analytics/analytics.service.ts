import { Injectable, NotFoundException } from "@nestjs/common";
import { IncidentStatus, MonitoringJobStatus, Prisma, PrismaService } from "@sitesentinel/database";
import type { AuthenticatedUser } from "../auth/auth.types";
import type { AnalyticsRange, WebsiteOverviewQueryDto, WebsiteOverviewSort } from "./analytics.dto";

const rangeMilliseconds: Record<AnalyticsRange, number> = { "24h": 24 * 60 * 60 * 1000, "7d": 7 * 24 * 60 * 60 * 1000, "30d": 30 * 24 * 60 * 60 * 1000, "90d": 90 * 24 * 60 * 60 * 1000 };
const changedResults = ["CHANGES_DETECTED", "CHANGED", "SIZE_MISMATCH"] as const;

interface WebsiteOverviewRow {
  websiteId: string;
  name: string;
  rootUrl: string;
  websiteState: string;
  currentStatus: string;
  activeMonitoring: boolean;
  uptimePercent: number | null;
  latestResponseTimeMs: number | null;
  latestVisualChangePercent: number | null;
  domainExpiresAt: Date | null;
  sslExpiresAt: Date | null;
  lastCheckAt: Date | null;
  nextScheduledAt: Date | null;
  totalCount: bigint | number;
}

interface TimeRow {
  bucketAt: Date;
  responseTimeMs: number | null;
  successfulChecks: bigint | number;
  totalChecks: bigint | number;
}

interface VisualRow { bucketAt: Date; changePercent: number | null; sampleCount: bigint | number; }
interface IncidentRow { bucketAt: Date; incidentCount: bigint | number; }
interface ExpiryRow { kind: "DOMAIN" | "SSL"; bucket: "EXPIRED" | "0_7_DAYS" | "8_30_DAYS" | "31_60_DAYS" | "OVER_60_DAYS" | "UNKNOWN"; amount: bigint | number; }

@Injectable()
export class AnalyticsService {
  constructor(private readonly prisma: PrismaService) {}

  async dashboard(user: AuthenticatedUser, range: AnalyticsRange) {
    const now = new Date();
    const start = new Date(now.getTime() - rangeMilliseconds[range]);
    const [totalWebsites, activelyMonitoredWebsites, openIncidents, pendingVisualChanges, currentStatus, uptime, expirationOverview, responseRows, visualRows, incidentRows, activity] = await Promise.all([
      this.prisma.website.count({ where: accessibleWebsiteWhere(user.id) }),
      this.prisma.website.count({ where: { ...accessibleWebsiteWhere(user.id), status: "ACTIVE", OR: [
        { domainMonitoringEnabled: true },
        { certificateMonitoringEnabled: true },
        { pages: { some: { enabled: true, monitorConfig: { is: { OR: [{ visualEnabled: true }, { uptimeEnabled: true }, { keywordEnabled: true }] } } } } },
      ] } }),
      this.prisma.incident.count({ where: { website: accessibleWebsiteWhere(user.id), status: { in: [IncidentStatus.OPEN, IncidentStatus.ACKNOWLEDGED] } } }),
      this.prisma.visualComparison.count({ where: { website: accessibleWebsiteWhere(user.id), reviewStatus: "PENDING", result: { in: [...changedResults] } } }),
      this.currentWebsiteStatusCounts(user.id, now),
      this.uptimeAggregate(user.id, start, now),
      this.expirationOverview(user.id, now),
      this.responseTimeRows(user.id, start, now),
      this.visualRows(user.id, start, now),
      this.incidentRows(user.id, start, now),
      this.recentActivity(user.id, now),
    ]);
    const [responseTrend, uptimeHistory] = buildResponseSeries(responseRows, range, start, now);
    const visualChangeTrend = buildVisualSeries(visualRows, range, start, now);
    const incidentFrequency = buildIncidentSeries(incidentRows, range, start, now);
    const domainsExpiringSoon = expiryTotal(expirationOverview, "DOMAIN", ["0_7_DAYS", "8_30_DAYS"]);
    const certificatesExpiringSoon = expiryTotal(expirationOverview, "SSL", ["0_7_DAYS", "8_30_DAYS"]);
    const totalChecks = Number(uptime.totalChecks);
    const successfulChecks = Number(uptime.successfulChecks);

    return {
      generatedAt: now.toISOString(),
      range,
      summary: {
        totalWebsites,
        activelyMonitoredWebsites,
        onlineWebsites: currentStatus.online,
        offlineWebsites: currentStatus.offline,
        unknownWebsites: currentStatus.unknown,
        openIncidents,
        pendingVisualChanges,
        domainsExpiringSoon,
        sslCertificatesExpiringSoon: certificatesExpiringSoon,
        averageResponseTimeMs: uptime.averageResponseTimeMs === null ? null : Math.round(Number(uptime.averageResponseTimeMs)),
        overallUptimePercent: calculateUptimePercent(successfulChecks, totalChecks),
        uptimeSamples: totalChecks,
      },
      charts: { responseTimeTrend: responseTrend, uptimeHistory, visualChangeTrend, incidentFrequency, expirationOverview: formatExpirationOverview(expirationOverview) },
      activity,
      definitions: {
        overallUptime: "Successful recorded HTTP checks divided by successful, failed and error checks in the selected range. Maintenance checks are excluded; missing or missed checks are not treated as downtime.",
        websiteUptime: "The same sample-based ratio, calculated per website and selected range. It is null when no eligible HTTP check samples exist.",
        websiteStatus: "For active websites, the latest non-maintenance HTTP availability result among enabled registered pages; a website with no completed check is unknown. Paused and archived website states are reported separately and excluded from the online/offline/unknown summary counts. Keyword-only misses do not change HTTP status.",
        responseTime: "Arithmetic mean of recorded non-maintenance HTTP response times; unavailable values are excluded.",
        incidentFrequency: "Count of incident records first detected in each UTC time bucket, not occurrenceCount.",
        expirySoon: "A known domain or certificate expiry strictly after the request time and no more than 30 days away.",
      },
    };
  }

  async websites(user: AuthenticatedUser, query: WebsiteOverviewQueryDto) {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 10;
    const now = new Date();
    const start = new Date(now.getTime() - rangeMilliseconds[query.range]);
    const { rows, total } = await this.overviewRows(user.id, { page, pageSize, start, now, search: query.search?.trim(), status: query.status, sortBy: query.sortBy, sortOrder: query.sortOrder });
    return { websites: rows.map(serializeOverview), total, page, pageSize, pageCount: Math.ceil(total / pageSize), range: query.range };
  }

  async website(user: AuthenticatedUser, websiteId: string, range: AnalyticsRange) {
    const now = new Date();
    const start = new Date(now.getTime() - rangeMilliseconds[range]);
    const { rows } = await this.overviewRows(user.id, { websiteId, page: 1, pageSize: 1, start, now, sortBy: "name", sortOrder: "asc" });
    const row = rows[0];
    if (!row) throw new NotFoundException("Website not found.");
    const [responseRows, visualRows, incidentRows] = await Promise.all([
      this.responseTimeRows(user.id, start, now, websiteId),
      this.visualRows(user.id, start, now, websiteId),
      this.incidentRows(user.id, start, now, websiteId),
    ]);
    const [responseTimeTrend, uptimeHistory] = buildResponseSeries(responseRows, range, start, now);
    return {
      generatedAt: now.toISOString(),
      range,
      website: serializeOverview(row),
      charts: {
        responseTimeTrend,
        uptimeHistory,
        visualChangeTrend: buildVisualSeries(visualRows, range, start, now),
        incidentFrequency: buildIncidentSeries(incidentRows, range, start, now),
      },
    };
  }

  private async currentWebsiteStatusCounts(userId: string, now: Date): Promise<{ online: number; offline: number; unknown: number }> {
    const rows = await this.prisma.$queryRaw<Array<{ online: bigint | number; offline: bigint | number; unknown: bigint | number }>>`
      WITH active_websites AS (
        SELECT w.id FROM websites w
        WHERE w.status::text = 'ACTIVE'
          AND EXISTS (SELECT 1 FROM workspace_memberships m WHERE m.workspace_id = w.workspace_id AND m.user_id = ${userId}::uuid)
      ), latest AS (
        SELECT DISTINCT ON (u.website_id) u.website_id, u.status::text AS status
        FROM uptime_checks u
        JOIN website_pages p ON p.id = u.website_page_id AND p.enabled = TRUE
        WHERE u.status::text <> 'MAINTENANCE' AND u.checked_at <= ${now}
        ORDER BY u.website_id, u.checked_at DESC, u.id DESC
      )
      SELECT COUNT(*) FILTER (WHERE latest.status = 'SUCCESS') AS online,
             COUNT(*) FILTER (WHERE latest.status IN ('FAILURE', 'ERROR')) AS offline,
             COUNT(*) FILTER (WHERE latest.website_id IS NULL) AS unknown
      FROM active_websites
      LEFT JOIN latest ON latest.website_id = active_websites.id`;
    return { online: Number(rows[0]?.online ?? 0), offline: Number(rows[0]?.offline ?? 0), unknown: Number(rows[0]?.unknown ?? 0) };
  }

  private async uptimeAggregate(userId: string, start: Date, end: Date): Promise<{ averageResponseTimeMs: number | null; successfulChecks: bigint | number; totalChecks: bigint | number }> {
    const rows = await this.prisma.$queryRaw<Array<{ averageResponseTimeMs: number | null; successfulChecks: bigint | number; totalChecks: bigint | number }>>`
      SELECT AVG(u.response_time_ms)::float8 AS "averageResponseTimeMs",
             COUNT(*) FILTER (WHERE u.status::text = 'SUCCESS') AS "successfulChecks",
             COUNT(*) AS "totalChecks"
      FROM uptime_checks u
      JOIN websites w ON w.id = u.website_id
      JOIN website_pages p ON p.id = u.website_page_id AND p.enabled = TRUE
      WHERE EXISTS (SELECT 1 FROM workspace_memberships m WHERE m.workspace_id = w.workspace_id AND m.user_id = ${userId}::uuid)
        AND u.checked_at >= ${start} AND u.checked_at <= ${end} AND u.status::text <> 'MAINTENANCE'`;
    return rows[0] ?? { averageResponseTimeMs: null, successfulChecks: 0, totalChecks: 0 };
  }

  private async expirationOverview(userId: string, now: Date): Promise<ExpiryRow[]> {
    return this.prisma.$queryRaw<ExpiryRow[]>`
      WITH accessible AS (
        SELECT w.id, w.manual_domain_expires_at, w.manual_domain_expiry_verified_at, w.normalized_host, w.domain_monitoring_enabled, w.certificate_monitoring_enabled
        FROM websites w
        WHERE EXISTS (SELECT 1 FROM workspace_memberships m WHERE m.workspace_id = w.workspace_id AND m.user_id = ${userId}::uuid)
      ), domain_dates AS (
        SELECT a.id,
          CASE WHEN a.manual_domain_expires_at IS NOT NULL AND (automatic.checked_at IS NULL OR a.manual_domain_expiry_verified_at > automatic.checked_at)
            THEN a.manual_domain_expires_at ELSE automatic.expires_at END AS expires_at
        FROM accessible a
        LEFT JOIN LATERAL (
          SELECT d.expires_at, d.checked_at FROM domain_checks d
          WHERE d.website_id = a.id AND d.checked_at <= ${now} AND d.lookup_source::text IN ('RDAP', 'WHOIS') AND d.status::text = 'SUCCESS' AND d.expires_at IS NOT NULL
          ORDER BY d.checked_at DESC, d.id DESC LIMIT 1
        ) automatic ON TRUE
        WHERE a.domain_monitoring_enabled OR a.manual_domain_expires_at IS NOT NULL OR automatic.expires_at IS NOT NULL
      ), certificate_dates AS (
        SELECT a.id, certificate.not_after AS expires_at
        FROM accessible a
        LEFT JOIN LATERAL (
          SELECT c.not_after FROM certificate_checks c
          WHERE c.website_id = a.id AND c.hostname = a.normalized_host AND c.checked_at <= ${now} AND c.not_after IS NOT NULL
          ORDER BY c.checked_at DESC, c.id DESC LIMIT 1
        ) certificate ON TRUE
        WHERE a.certificate_monitoring_enabled OR certificate.not_after IS NOT NULL
      ), all_dates AS (
        SELECT 'DOMAIN'::text AS kind, expires_at FROM domain_dates
        UNION ALL SELECT 'SSL'::text AS kind, expires_at FROM certificate_dates
      )
      SELECT kind, CASE
        WHEN expires_at IS NULL THEN 'UNKNOWN'
        WHEN expires_at <= ${now} THEN 'EXPIRED'
        WHEN expires_at <= (${now}::timestamptz + INTERVAL '7 days') THEN '0_7_DAYS'
        WHEN expires_at <= (${now}::timestamptz + INTERVAL '30 days') THEN '8_30_DAYS'
        WHEN expires_at <= (${now}::timestamptz + INTERVAL '60 days') THEN '31_60_DAYS'
        ELSE 'OVER_60_DAYS' END AS bucket,
        COUNT(*) AS amount
      FROM all_dates GROUP BY kind, bucket`;
  }

  private async responseTimeRows(userId: string, start: Date, end: Date, websiteId?: string): Promise<TimeRow[]> {
    const scope = websiteId ? Prisma.sql`AND u.website_id = ${websiteId}::uuid` : Prisma.empty;
    return this.prisma.$queryRaw<TimeRow[]>`
      SELECT date_trunc(${bucketUnit(start, end)}, u.checked_at AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' AS "bucketAt",
             AVG(u.response_time_ms)::float8 AS "responseTimeMs",
             COUNT(*) FILTER (WHERE u.status::text = 'SUCCESS') AS "successfulChecks",
             COUNT(*) AS "totalChecks"
      FROM uptime_checks u JOIN websites w ON w.id = u.website_id
      JOIN website_pages p ON p.id = u.website_page_id AND p.enabled = TRUE
      WHERE EXISTS (SELECT 1 FROM workspace_memberships m WHERE m.workspace_id = w.workspace_id AND m.user_id = ${userId}::uuid)
        AND u.checked_at >= ${start} AND u.checked_at <= ${end} AND u.status::text <> 'MAINTENANCE' ${scope}
      GROUP BY 1 ORDER BY 1`;
  }

  private async visualRows(userId: string, start: Date, end: Date, websiteId?: string): Promise<VisualRow[]> {
    const scope = websiteId ? Prisma.sql`AND v.website_id = ${websiteId}::uuid` : Prisma.empty;
    return this.prisma.$queryRaw<VisualRow[]>`
      SELECT date_trunc(${bucketUnit(start, end)}, v.completed_at AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' AS "bucketAt",
             AVG(v.change_percentage)::float8 AS "changePercent", COUNT(*) AS "sampleCount"
      FROM visual_comparisons v JOIN websites w ON w.id = v.website_id
      WHERE EXISTS (SELECT 1 FROM workspace_memberships m WHERE m.workspace_id = w.workspace_id AND m.user_id = ${userId}::uuid)
        AND v.completed_at >= ${start} AND v.completed_at <= ${end} AND v.change_percentage IS NOT NULL
        AND v.result::text NOT IN ('NO_BASELINE', 'ERROR', 'COMPARISON_FAILED') ${scope}
      GROUP BY 1 ORDER BY 1`;
  }

  private async incidentRows(userId: string, start: Date, end: Date, websiteId?: string): Promise<IncidentRow[]> {
    const scope = websiteId ? Prisma.sql`AND i.website_id = ${websiteId}::uuid` : Prisma.empty;
    return this.prisma.$queryRaw<IncidentRow[]>`
      SELECT date_trunc(${bucketUnit(start, end)}, i.detected_at AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' AS "bucketAt", COUNT(*) AS "incidentCount"
      FROM incidents i JOIN websites w ON w.id = i.website_id
      WHERE EXISTS (SELECT 1 FROM workspace_memberships m WHERE m.workspace_id = w.workspace_id AND m.user_id = ${userId}::uuid)
        AND i.detected_at >= ${start} AND i.detected_at <= ${end} ${scope}
      GROUP BY 1 ORDER BY 1`;
  }

  private async recentActivity(userId: string, now: Date) {
    const websiteScope = { website: accessibleWebsiteWhere(userId) };
    const [visualChanges, incidents, recoveries, pendingBaselines, upcomingExpirations, monitoringFailures] = await Promise.all([
      this.prisma.visualComparison.findMany({ where: { ...websiteScope, result: { in: [...changedResults] } }, orderBy: [{ completedAt: "desc" }, { id: "desc" }], take: 5, select: { id: true, result: true, reviewStatus: true, changePercentage: true, completedAt: true, website: { select: { id: true, name: true } }, websitePage: { select: { id: true, name: true } } } }),
      this.prisma.incident.findMany({ where: websiteScope, orderBy: [{ lastDetectedAt: "desc" }, { id: "desc" }], take: 5, select: { id: true, type: true, severity: true, status: true, title: true, lastDetectedAt: true, website: { select: { id: true, name: true } }, websitePage: { select: { id: true, name: true } } } }),
      this.prisma.incidentTimelineEvent.findMany({ where: { type: "RECOVERED", incident: websiteScope }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 5, select: { id: true, summary: true, createdAt: true, incident: { select: { id: true, type: true, website: { select: { id: true, name: true } }, websitePage: { select: { id: true, name: true } } } } } }),
      this.prisma.baseline.findMany({ where: { status: "PENDING", websitePage: { website: accessibleWebsiteWhere(userId) } }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 5, select: { id: true, version: true, createdAt: true, websitePage: { select: { id: true, name: true, website: { select: { id: true, name: true } } } }, viewport: { select: { name: true } } } }),
      this.latestExpirations(userId, now),
      this.prisma.monitoringJob.findMany({ where: { website: accessibleWebsiteWhere(userId), status: { in: [MonitoringJobStatus.FAILED, MonitoringJobStatus.MISSED] } }, orderBy: [{ scheduledFor: "desc" }, { id: "desc" }], take: 5, select: { id: true, type: true, status: true, scheduledFor: true, errorCode: true, errorSummary: true, website: { select: { id: true, name: true } }, websitePage: { select: { id: true, name: true } } } }),
    ]);
    return {
      visualChanges: visualChanges.map((row) => ({ ...row, completedAt: row.completedAt.toISOString() })),
      incidents: incidents.map((row) => ({ ...row, lastDetectedAt: row.lastDetectedAt.toISOString() })),
      recoveries: recoveries.map((row) => ({ id: row.id, summary: row.summary, createdAt: row.createdAt.toISOString(), incident: row.incident })),
      pendingBaselines: pendingBaselines.map((row) => ({ id: row.id, version: row.version, createdAt: row.createdAt.toISOString(), website: row.websitePage.website, page: { id: row.websitePage.id, name: row.websitePage.name }, viewport: row.viewport.name })),
      upcomingExpirations,
      monitoringFailures: monitoringFailures.map((row) => ({ ...row, scheduledFor: row.scheduledFor.toISOString() })),
    };
  }

  private async latestExpirations(userId: string, now: Date) {
    const rows = await this.prisma.$queryRaw<Array<{ kind: string; websiteId: string; websiteName: string; rootUrl: string; expiresAt: Date; daysRemaining: number }>>`
      WITH accessible AS (
        SELECT w.id, w.name, w.root_url, w.manual_domain_expires_at, w.manual_domain_expiry_verified_at, w.normalized_host
        FROM websites w WHERE EXISTS (SELECT 1 FROM workspace_memberships m WHERE m.workspace_id = w.workspace_id AND m.user_id = ${userId}::uuid)
      ), dates AS (
        SELECT 'DOMAIN'::text AS kind, a.id, a.name, a.root_url,
          CASE WHEN a.manual_domain_expires_at IS NOT NULL AND (automatic.checked_at IS NULL OR a.manual_domain_expiry_verified_at > automatic.checked_at)
            THEN a.manual_domain_expires_at ELSE automatic.expires_at END AS expires_at
        FROM accessible a LEFT JOIN LATERAL (
          SELECT d.expires_at, d.checked_at FROM domain_checks d WHERE d.website_id = a.id AND d.checked_at <= ${now} AND d.lookup_source::text IN ('RDAP', 'WHOIS') AND d.status::text = 'SUCCESS' AND d.expires_at IS NOT NULL ORDER BY d.checked_at DESC, d.id DESC LIMIT 1
        ) automatic ON TRUE
        UNION ALL
        SELECT 'SSL'::text AS kind, a.id, a.name, a.root_url, certificate.not_after AS expires_at
        FROM accessible a LEFT JOIN LATERAL (
          SELECT c.not_after FROM certificate_checks c WHERE c.website_id = a.id AND c.hostname = a.normalized_host AND c.checked_at <= ${now} AND c.not_after IS NOT NULL ORDER BY c.checked_at DESC, c.id DESC LIMIT 1
        ) certificate ON TRUE
      )
      SELECT kind, id AS "websiteId", name AS "websiteName", root_url AS "rootUrl", expires_at AS "expiresAt",
        CEIL(EXTRACT(EPOCH FROM (expires_at - ${now})) / 86400.0)::int AS "daysRemaining"
      FROM dates WHERE expires_at > ${now} AND expires_at <= (${now}::timestamptz + INTERVAL '90 days')
      ORDER BY expires_at ASC, id ASC LIMIT 8`;
    return rows.map((row) => ({ kind: row.kind, website: { id: row.websiteId, name: row.websiteName, rootUrl: row.rootUrl }, expiresAt: row.expiresAt.toISOString(), daysRemaining: row.daysRemaining }));
  }

  private async overviewRows(userId: string, options: { page: number; pageSize: number; start: Date; now: Date; search?: string; status?: string; sortBy: WebsiteOverviewSort; sortOrder: "asc" | "desc"; websiteId?: string }): Promise<{ rows: WebsiteOverviewRow[]; total: number }> {
    const search = options.search?.trim();
    const filter = Prisma.sql`
      WHERE (${search ? Prisma.sql`(w.name ILIKE ${`%${search}%`} OR w."rootUrl" ILIKE ${`%${search}%`}) AND` : Prisma.empty}
        (${options.status ? Prisma.sql`w."currentStatus" = ${options.status}` : Prisma.sql`TRUE`})
        ${options.websiteId ? Prisma.sql`AND w."websiteId" = ${options.websiteId}::uuid` : Prisma.empty})`;
    const sortColumn = sortExpression(options.sortBy, "f");
    const direction = options.sortOrder === "desc" ? Prisma.raw("DESC") : Prisma.raw("ASC");
    const resultRows = await this.prisma.$queryRaw<WebsiteOverviewRow[]>(Prisma.sql`
      WITH accessible AS (
        SELECT w.id, w.name, w.root_url, w.status::text AS website_state, w.workspace_id, w.domain_monitoring_enabled, w.certificate_monitoring_enabled, w.manual_domain_expires_at, w.manual_domain_expiry_verified_at, w.normalized_host
        FROM websites w WHERE EXISTS (SELECT 1 FROM workspace_memberships m WHERE m.workspace_id = w.workspace_id AND m.user_id = ${userId}::uuid)
      ), overview AS (
        SELECT w.id AS "websiteId", w.name, w.root_url AS "rootUrl", w.website_state AS "websiteState",
          CASE WHEN w.website_state = 'PAUSED' THEN 'PAUSED' WHEN w.website_state = 'ARCHIVED' THEN 'ARCHIVED'
               WHEN latest_uptime.status = 'SUCCESS' THEN 'UP' WHEN latest_uptime.status IN ('FAILURE', 'ERROR') THEN 'DOWN' ELSE 'UNKNOWN' END AS "currentStatus",
          (w.website_state = 'ACTIVE' AND (w.domain_monitoring_enabled OR w.certificate_monitoring_enabled OR EXISTS (
             SELECT 1 FROM website_pages p JOIN monitor_configs mc ON mc.website_page_id = p.id
             WHERE p.website_id = w.id AND p.enabled = TRUE AND (mc.enabled = TRUE OR mc.uptime_enabled = TRUE OR mc.keyword_enabled = TRUE)
          ))) AS "activeMonitoring",
          uptime_stats.uptime_percent AS "uptimePercent",
          latest_uptime.response_time_ms AS "latestResponseTimeMs",
          latest_visual.change_percentage AS "latestVisualChangePercent",
          CASE WHEN w.manual_domain_expires_at IS NOT NULL AND (domain_auto.checked_at IS NULL OR w.manual_domain_expiry_verified_at > domain_auto.checked_at)
            THEN w.manual_domain_expires_at ELSE domain_auto.expires_at END AS "domainExpiresAt",
          certificate_expiry.not_after AS "sslExpiresAt",
          GREATEST(latest_uptime.checked_at, latest_visual.completed_at, domain_latest.checked_at, certificate_latest.checked_at) AS "lastCheckAt",
          schedule.next_run_at AS "nextScheduledAt"
        FROM accessible w
        LEFT JOIN LATERAL (
          SELECT u.status::text AS status, u.response_time_ms, u.checked_at FROM uptime_checks u JOIN website_pages p ON p.id = u.website_page_id AND p.enabled = TRUE
          WHERE u.website_id = w.id AND u.checked_at <= ${options.now} AND u.status::text <> 'MAINTENANCE' ORDER BY u.checked_at DESC, u.id DESC LIMIT 1
        ) latest_uptime ON TRUE
        LEFT JOIN LATERAL (
          SELECT ROUND(100.0 * COUNT(*) FILTER (WHERE u.status::text = 'SUCCESS') / NULLIF(COUNT(*), 0), 2)::float8 AS uptime_percent
          FROM uptime_checks u JOIN website_pages p ON p.id = u.website_page_id AND p.enabled = TRUE
          WHERE u.website_id = w.id AND u.checked_at >= ${options.start} AND u.checked_at <= ${options.now} AND u.status::text <> 'MAINTENANCE'
        ) uptime_stats ON TRUE
        LEFT JOIN LATERAL (
          SELECT v.change_percentage, v.completed_at FROM visual_comparisons v WHERE v.website_id = w.id AND v.completed_at <= ${options.now} AND v.change_percentage IS NOT NULL
            AND v.result::text NOT IN ('NO_BASELINE', 'ERROR', 'COMPARISON_FAILED') ORDER BY v.completed_at DESC, v.id DESC LIMIT 1
        ) latest_visual ON TRUE
        LEFT JOIN LATERAL (
          SELECT d.expires_at, d.checked_at FROM domain_checks d WHERE d.website_id = w.id AND d.checked_at <= ${options.now} AND d.lookup_source::text IN ('RDAP', 'WHOIS') AND d.status::text = 'SUCCESS' AND d.expires_at IS NOT NULL ORDER BY d.checked_at DESC, d.id DESC LIMIT 1
        ) domain_auto ON TRUE
        LEFT JOIN LATERAL (
          SELECT d.checked_at FROM domain_checks d WHERE d.website_id = w.id AND d.checked_at <= ${options.now} ORDER BY d.checked_at DESC, d.id DESC LIMIT 1
        ) domain_latest ON TRUE
        LEFT JOIN LATERAL (
          SELECT c.not_after FROM certificate_checks c WHERE c.website_id = w.id AND c.hostname = w.normalized_host AND c.checked_at <= ${options.now} AND c.not_after IS NOT NULL ORDER BY c.checked_at DESC, c.id DESC LIMIT 1
        ) certificate_expiry ON TRUE
        LEFT JOIN LATERAL (
          SELECT c.checked_at FROM certificate_checks c WHERE c.website_id = w.id AND c.hostname = w.normalized_host AND c.checked_at <= ${options.now} ORDER BY c.checked_at DESC, c.id DESC LIMIT 1
        ) certificate_latest ON TRUE
        LEFT JOIN LATERAL (
          SELECT MIN(s.next_run_at) AS next_run_at FROM monitoring_schedules s WHERE s.website_id = w.id AND s.enabled = TRUE AND s.next_run_at IS NOT NULL
        ) schedule ON TRUE
      ), filtered AS (SELECT w.* FROM overview w ${filter}), total AS (SELECT COUNT(*) AS amount FROM filtered)
      SELECT selected.*, total.amount AS "totalCount"
      FROM total
      LEFT JOIN LATERAL (
        SELECT f.* FROM filtered f
        ORDER BY ${sortColumn} ${direction} NULLS LAST, f.name ASC, f."websiteId" ASC
        LIMIT ${options.pageSize} OFFSET ${(options.page - 1) * options.pageSize}
      ) selected ON TRUE`);
    const total = Number(resultRows[0]?.totalCount ?? 0);
    const rows = resultRows.filter((row) => Boolean((row as unknown as { websiteId?: string | null }).websiteId));
    return { rows, total };
  }
}

function accessibleWebsiteWhere(userId: string): Prisma.WebsiteWhereInput {
  return { workspace: { memberships: { some: { userId } } } };
}

function calculateUptimePercent(successes: number, total: number): number | null {
  return total === 0 ? null : Math.round((successes / total) * 10000) / 100;
}

function serializeOverview(row: WebsiteOverviewRow) {
  return {
    id: row.websiteId,
    name: row.name,
    rootUrl: row.rootUrl,
    websiteState: row.websiteState,
    currentStatus: row.currentStatus,
    activelyMonitored: row.activeMonitoring,
    uptimePercent: row.uptimePercent === null ? null : Number(row.uptimePercent),
    latestResponseTimeMs: row.latestResponseTimeMs,
    latestVisualChangePercent: row.latestVisualChangePercent,
    domainExpiresAt: row.domainExpiresAt?.toISOString() ?? null,
    sslExpiresAt: row.sslExpiresAt?.toISOString() ?? null,
    lastCheckAt: row.lastCheckAt?.toISOString() ?? null,
    nextScheduledAt: row.nextScheduledAt?.toISOString() ?? null,
  };
}

function bucketUnit(start: Date, end: Date): "hour" | "day" { return end.getTime() - start.getTime() <= rangeMilliseconds["24h"] ? "hour" : "day"; }

function bucketDates(range: AnalyticsRange, start: Date, end: Date): Date[] {
  const unit = bucketUnit(start, end);
  const cursor = new Date(start);
  if (unit === "hour") cursor.setUTCMinutes(0, 0, 0);
  else cursor.setUTCHours(0, 0, 0, 0);
  const dates: Date[] = [];
  while (cursor.getTime() <= end.getTime()) {
    dates.push(new Date(cursor));
    if (unit === "hour") cursor.setUTCHours(cursor.getUTCHours() + 1);
    else cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return dates;
}

function buildResponseSeries(rows: TimeRow[], range: AnalyticsRange, start: Date, end: Date): [Array<{ at: string; responseTimeMs: number | null }>, Array<{ at: string; uptimePercent: number | null; samples: number }> ] {
  const byTime = new Map(rows.map((row) => [new Date(row.bucketAt).getTime(), row]));
  const response: Array<{ at: string; responseTimeMs: number | null }> = [];
  const uptime: Array<{ at: string; uptimePercent: number | null; samples: number }> = [];
  for (const at of bucketDates(range, start, end)) {
    const row = byTime.get(at.getTime());
    const total = Number(row?.totalChecks ?? 0);
    response.push({ at: at.toISOString(), responseTimeMs: row?.responseTimeMs === null || row?.responseTimeMs === undefined ? null : Math.round(Number(row.responseTimeMs)) });
    uptime.push({ at: at.toISOString(), uptimePercent: total ? calculateUptimePercent(Number(row?.successfulChecks ?? 0), total) : null, samples: total });
  }
  return [response, uptime];
}

function buildVisualSeries(rows: VisualRow[], range: AnalyticsRange, start: Date, end: Date): Array<{ at: string; changePercent: number | null; samples: number }> {
  const byTime = new Map(rows.map((row) => [new Date(row.bucketAt).getTime(), row]));
  return bucketDates(range, start, end).map((at) => {
    const row = byTime.get(at.getTime());
    return { at: at.toISOString(), changePercent: row?.changePercent === null || row?.changePercent === undefined ? null : Math.round(Number(row.changePercent) * 100) / 100, samples: Number(row?.sampleCount ?? 0) };
  });
}

function buildIncidentSeries(rows: IncidentRow[], range: AnalyticsRange, start: Date, end: Date): Array<{ at: string; incidentCount: number }> {
  const byTime = new Map(rows.map((row) => [new Date(row.bucketAt).getTime(), Number(row.incidentCount)]));
  return bucketDates(range, start, end).map((at) => ({ at: at.toISOString(), incidentCount: byTime.get(at.getTime()) ?? 0 }));
}

function expiryTotal(rows: ExpiryRow[], kind: ExpiryRow["kind"], buckets: ExpiryRow["bucket"][]): number {
  return rows.filter((row) => row.kind === kind && buckets.includes(row.bucket)).reduce((total, row) => total + Number(row.amount), 0);
}

function formatExpirationOverview(rows: ExpiryRow[]) {
  const buckets: ExpiryRow["bucket"][] = ["EXPIRED", "0_7_DAYS", "8_30_DAYS", "31_60_DAYS", "OVER_60_DAYS", "UNKNOWN"];
  return buckets.map((bucket) => ({
    bucket: bucket.replaceAll("_", " "),
    domains: Number(rows.find((row) => row.kind === "DOMAIN" && row.bucket === bucket)?.amount ?? 0),
    sslCertificates: Number(rows.find((row) => row.kind === "SSL" && row.bucket === bucket)?.amount ?? 0),
  }));
}

function sortExpression(sort: WebsiteOverviewSort, alias = "w"): Prisma.Sql {
  const columns: Record<WebsiteOverviewSort, string> = {
    name: `${alias}.name`,
    status: `${alias}."currentStatus"`,
    uptime: `${alias}."uptimePercent"`,
    responseTime: `${alias}."latestResponseTimeMs"`,
    visualChange: `${alias}."latestVisualChangePercent"`,
    domainExpiry: `${alias}."domainExpiresAt"`,
    sslExpiry: `${alias}."sslExpiresAt"`,
    lastCheck: `${alias}."lastCheckAt"`,
    nextCheck: `${alias}."nextScheduledAt"`,
  };
  return Prisma.raw(columns[sort]);
}
