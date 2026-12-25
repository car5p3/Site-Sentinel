import { ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { IncidentSeverity, IncidentStatus, IncidentTimelineType, Prisma, PrismaService } from "@sitesentinel/database";
import { resolveIncident } from "@sitesentinel/monitoring";
import type { AuthenticatedUser } from "../auth/auth.types";
import { ScreenshotStorageService } from "../storage/storage.service";
import { IncidentListQueryDto } from "./incidents.dto";

const listInclude = {
  website: { select: { id: true, name: true, rootUrl: true } },
  websitePage: { select: { id: true, name: true, url: true } },
  acknowledgedBy: { select: { id: true, displayName: true } },
  resolvedBy: { select: { id: true, displayName: true } },
} satisfies Prisma.IncidentInclude;

const detailInclude = {
  ...listInclude,
  timelineEvents: {
    orderBy: [{ createdAt: "asc" as const }, { id: "asc" as const }],
    include: {
      actor: { select: { id: true, displayName: true } },
      monitoringJob: { select: { id: true, type: true, status: true, scheduledFor: true, startedAt: true, finishedAt: true, durationMs: true, errorCode: true, errorSummary: true } },
      visualComparison: { select: { id: true, result: true, changePercentage: true, changedPixels: true, completedAt: true, actualScreenshotId: true, diffScreenshotId: true, overlayScreenshotId: true } },
      screenshot: { select: { id: true, width: true, height: true, capturedAt: true, storageDeletedAt: true } },
      uptimeCheck: { select: { id: true, status: true, httpStatusCode: true, responseTimeMs: true, errorCode: true, keywordMatched: true, checkedAt: true } },
      domainCheck: { select: { id: true, domain: true, status: true, lookupSource: true, expiresAt: true, checkedAt: true, errorCode: true } },
      certificateCheck: { select: { id: true, hostname: true, status: true, notAfter: true, daysRemaining: true, verified: true, verificationError: true, checkedAt: true } },
    },
  },
} satisfies Prisma.IncidentInclude;

@Injectable()
export class IncidentsService {
  constructor(private readonly prisma: PrismaService, private readonly screenshots: ScreenshotStorageService) {}

  async list(user: AuthenticatedUser, query: IncidentListQueryDto) {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const search = query.search?.trim();
    const where: Prisma.IncidentWhereInput = {
      website: { workspace: { memberships: { some: { userId: user.id } } } },
      ...(query.status ? { status: query.status } : {}),
      ...(query.severity ? { severity: query.severity } : {}),
      ...(query.websiteId ? { websiteId: query.websiteId } : {}),
      ...(search ? { OR: [
        { title: { contains: search, mode: "insensitive" } },
        { details: { contains: search, mode: "insensitive" } },
        { website: { name: { contains: search, mode: "insensitive" } } },
        { website: { rootUrl: { contains: search, mode: "insensitive" } } },
        { websitePage: { name: { contains: search, mode: "insensitive" } } },
        { websitePage: { url: { contains: search, mode: "insensitive" } } },
      ] } : {}),
    };
    const [rows, total, websites] = await Promise.all([
      this.prisma.incident.findMany({ where, include: listInclude, orderBy: [{ lastDetectedAt: "desc" }, { id: "desc" }], skip: (page - 1) * pageSize, take: pageSize }),
      this.prisma.incident.count({ where }),
      this.prisma.website.findMany({ where: { workspace: { memberships: { some: { userId: user.id } } }, incidents: { some: {} } }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    ]);
    const now = new Date();
    return {
      incidents: rows.map((row) => serializeIncident(row, now)),
      websites,
      total,
      page,
      pageSize,
      pageCount: Math.ceil(total / pageSize),
      filters: { statuses: Object.values(IncidentStatus), severities: Object.values(IncidentSeverity) },
    };
  }

  async get(user: AuthenticatedUser, incidentId: string) {
    const incident = await this.prisma.incident.findFirst({
      where: { id: incidentId, website: { workspace: { memberships: { some: { userId: user.id } } } } },
      include: detailInclude,
    });
    if (!incident) throw new NotFoundException("Incident not found.");
    const screenshotIds = new Set<string>();
    for (const event of incident.timelineEvents) {
      if (event.screenshotId && !event.screenshot?.storageDeletedAt) screenshotIds.add(event.screenshotId);
      if (event.visualComparison) {
        if (event.visualComparison.actualScreenshotId) screenshotIds.add(event.visualComparison.actualScreenshotId);
        if (event.visualComparison.diffScreenshotId) screenshotIds.add(event.visualComparison.diffScreenshotId);
        if (event.visualComparison.overlayScreenshotId) screenshotIds.add(event.visualComparison.overlayScreenshotId);
      }
    }
    const imageUrls = await Promise.all([...screenshotIds].map(async (id) => [id, await this.safeScreenshotUrl(user, incident.websiteId, id)] as const));
    const urls = new Map(imageUrls);
    return {
      incident: serializeIncident(incident, new Date()),
      timeline: incident.timelineEvents.map((event) => ({
        id: event.id,
        type: event.type,
        summary: event.summary,
        details: event.details,
        createdAt: event.createdAt.toISOString(),
        actor: event.actor,
        monitoringJob: event.monitoringJob ? serializeJob(event.monitoringJob) : null,
        visualComparison: event.visualComparison ? {
          id: event.visualComparison.id,
          result: event.visualComparison.result,
          changePercentage: event.visualComparison.changePercentage,
          changedPixels: event.visualComparison.changedPixels?.toString() ?? null,
          completedAt: event.visualComparison.completedAt.toISOString(),
          images: {
            actual: urls.get(event.visualComparison.actualScreenshotId) ?? null,
            difference: event.visualComparison.diffScreenshotId ? urls.get(event.visualComparison.diffScreenshotId) ?? null : null,
            overlay: event.visualComparison.overlayScreenshotId ? urls.get(event.visualComparison.overlayScreenshotId) ?? null : null,
          },
        } : null,
        screenshot: event.screenshot ? { id: event.screenshot.id, width: event.screenshot.width, height: event.screenshot.height, capturedAt: event.screenshot.capturedAt.toISOString(), available: !event.screenshot.storageDeletedAt, url: urls.get(event.screenshot.id) ?? null } : null,
        uptimeCheck: event.uptimeCheck ? { ...event.uptimeCheck, checkedAt: event.uptimeCheck.checkedAt.toISOString() } : null,
        domainCheck: event.domainCheck ? { ...event.domainCheck, expiresAt: event.domainCheck.expiresAt?.toISOString() ?? null, checkedAt: event.domainCheck.checkedAt.toISOString() } : null,
        certificateCheck: event.certificateCheck ? { ...event.certificateCheck, notAfter: event.certificateCheck.notAfter?.toISOString() ?? null, checkedAt: event.certificateCheck.checkedAt.toISOString() } : null,
      })),
    };
  }

  async acknowledge(user: AuthenticatedUser, incidentId: string, note?: string) {
    const incident = await this.findAccessible(user.id, incidentId);
    await this.assertCanWrite(user.id, incident.workspaceId);
    const cleanNote = cleanActionNote(note);
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`sitesentinel-incident:${incident.dedupeKey}`}, 0))`;
      const update = await tx.incident.updateMany({ where: { id: incident.id, status: IncidentStatus.OPEN }, data: { status: IncidentStatus.ACKNOWLEDGED, acknowledgedAt: now, acknowledgedById: user.id } });
      if (update.count !== 1) throw new ConflictException("Only an open incident can be acknowledged.");
      await tx.incidentTimelineEvent.create({ data: {
        incidentId: incident.id,
        actorId: user.id,
        type: IncidentTimelineType.ACKNOWLEDGED,
        eventKey: `incident-acknowledged:${incident.id}`,
        summary: cleanNote ? `Incident acknowledged: ${cleanNote}` : "Incident acknowledged.",
        details: cleanNote ? { note: cleanNote } : Prisma.DbNull,
      } });
      await tx.auditLog.create({ data: { workspaceId: incident.workspaceId, actorId: user.id, action: "INCIDENT_ACKNOWLEDGED", targetType: "Incident", targetId: incident.id, details: { note: cleanNote } } });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return this.get(user, incidentId);
  }

  async resolve(user: AuthenticatedUser, incidentId: string, note?: string) {
    const incident = await this.findAccessible(user.id, incidentId);
    await this.assertCanWrite(user.id, incident.workspaceId);
    const cleanNote = cleanActionNote(note);
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      const success = await resolveIncident(tx, {
        dedupeKey: incident.dedupeKey,
        eventKey: `incident-manually-resolved:${incident.id}`,
        resolvedAt: now,
        actorId: user.id,
        timelineType: IncidentTimelineType.RESOLVED,
        summary: cleanNote ? `Incident manually resolved: ${cleanNote}` : "Incident manually resolved.",
        details: cleanNote ? { note: cleanNote } : undefined,
      });
      if (!success) throw new ConflictException("This incident has already been resolved.");
      await tx.auditLog.create({ data: { workspaceId: incident.workspaceId, actorId: user.id, action: "INCIDENT_RESOLVED", targetType: "Incident", targetId: incident.id, details: { note: cleanNote } } });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return this.get(user, incidentId);
  }

  private async findAccessible(userId: string, incidentId: string) {
    const incident = await this.prisma.incident.findFirst({ where: { id: incidentId, website: { workspace: { memberships: { some: { userId } } } }, status: { in: [IncidentStatus.OPEN, IncidentStatus.ACKNOWLEDGED] } }, select: { id: true, workspaceId: true, dedupeKey: true } });
    if (incident) return incident;
    const exists = await this.prisma.incident.findFirst({ where: { id: incidentId, website: { workspace: { memberships: { some: { userId } } } } }, select: { id: true } });
    if (!exists) throw new NotFoundException("Incident not found.");
    throw new ConflictException("This incident has already been resolved.");
  }

  private async assertCanWrite(userId: string, workspaceId: string): Promise<void> {
    const membership = await this.prisma.workspaceMembership.findUnique({ where: { workspaceId_userId: { workspaceId, userId } }, select: { role: true } });
    if (!membership) throw new NotFoundException("Incident not found.");
    if (membership.role === "VIEWER") throw new ForbiddenException("You have read-only access to this incident.");
  }

  private async safeScreenshotUrl(user: AuthenticatedUser, websiteId: string, screenshotId: string): Promise<string | null> {
    try { return (await this.screenshots.downloadUrl(user, websiteId, screenshotId)).url; }
    catch { return null; }
  }
}

function cleanActionNote(note?: string): string | null {
  const value = note?.trim();
  return value ? value.slice(0, 1000) : null;
}

function serializeIncident(row: Prisma.IncidentGetPayload<{ include: typeof listInclude }> | Prisma.IncidentGetPayload<{ include: typeof detailInclude }>, now: Date) {
  const resolvedAt = row.resolvedAt;
  return {
    id: row.id,
    type: row.type,
    severity: row.severity === "WARNING" ? "MEDIUM" : row.severity,
    status: row.status,
    title: row.title,
    details: row.details,
    dedupeKey: row.dedupeKey,
    occurrenceCount: row.occurrenceCount,
    failureCount: row.failureCount,
    detectedAt: row.detectedAt.toISOString(),
    lastDetectedAt: row.lastDetectedAt.toISOString(),
    lastSeenAt: row.lastSeenAt?.toISOString() ?? null,
    acknowledgedAt: row.acknowledgedAt?.toISOString() ?? null,
    acknowledgedBy: row.acknowledgedBy,
    resolvedAt: resolvedAt?.toISOString() ?? null,
    resolvedBy: row.resolvedBy,
    durationMs: Math.max(0, (resolvedAt ?? now).getTime() - row.detectedAt.getTime()),
    createdAt: row.createdAt.toISOString(),
    website: row.website,
    page: row.websitePage,
  };
}

function serializeJob(job: NonNullable<Prisma.IncidentTimelineEventGetPayload<{ include: typeof detailInclude.timelineEvents.include }> ["monitoringJob"]>) {
  return { id: job.id, type: job.type, status: job.status, scheduledFor: job.scheduledFor.toISOString(), startedAt: job.startedAt?.toISOString() ?? null, finishedAt: job.finishedAt?.toISOString() ?? null, durationMs: job.durationMs, errorCode: job.errorCode, errorSummary: job.errorSummary };
}
