import {
  IncidentSeverity,
  IncidentStatus,
  IncidentTimelineType,
  IncidentType,
  NotificationOutboxType,
  Prisma,
} from "@sitesentinel/database";

type Tx = Prisma.TransactionClient;
type IncidentTypeValue = (typeof IncidentType)[keyof typeof IncidentType];
type IncidentSeverityValue = (typeof IncidentSeverity)[keyof typeof IncidentSeverity];

export interface IncidentEvidence {
  monitoringJobId?: string | null;
  visualComparisonId?: string | null;
  screenshotId?: string | null;
  uptimeCheckId?: string | null;
  domainCheckId?: string | null;
  certificateCheckId?: string | null;
  details?: Prisma.InputJsonValue;
}

export interface OpenIncidentInput extends IncidentEvidence {
  workspaceId: string;
  websiteId: string;
  websitePageId?: string | null;
  type: IncidentTypeValue;
  severity: IncidentSeverityValue;
  dedupeKey: string;
  eventKey: string;
  title: string;
  summary: string;
  detailsText?: string | null;
  detectedAt: Date;
  lastDetectedAt?: Date;
  failureCountIncrement?: number;
  failureCountInitial?: number;
}

export async function openOrRecordIncident(tx: Tx, input: OpenIncidentInput): Promise<{ id: string; created: boolean } | null> {
  await lockIncident(tx, input.dedupeKey);
  const priorEvent = await tx.incidentTimelineEvent.findUnique({ where: { eventKey: input.eventKey }, select: { incidentId: true } });
  if (priorEvent) return { id: priorEvent.incidentId, created: false };

  const active = await tx.incident.findFirst({
    where: { dedupeKey: input.dedupeKey, status: { in: [IncidentStatus.OPEN, IncidentStatus.ACKNOWLEDGED] } },
    select: { id: true },
  });
  const created = !active;
  const incident = active
    ? await tx.incident.update({ where: { id: active.id }, data: {
        occurrenceCount: { increment: 1 },
        failureCount: input.failureCountIncrement ? { increment: input.failureCountIncrement } : undefined,
        lastDetectedAt: input.lastDetectedAt ?? input.detectedAt,
        lastSeenAt: input.lastDetectedAt ?? input.detectedAt,
        details: input.detailsText ?? undefined,
      }, select: { id: true } })
    : await tx.incident.create({ data: {
        workspaceId: input.workspaceId,
        websiteId: input.websiteId,
        websitePageId: input.websitePageId ?? null,
        dedupeKey: input.dedupeKey,
        type: input.type,
        severity: input.severity,
        status: IncidentStatus.OPEN,
        title: input.title,
        details: input.detailsText ?? null,
        detectedAt: input.detectedAt,
        lastSeenAt: input.lastDetectedAt ?? input.detectedAt,
        lastDetectedAt: input.lastDetectedAt ?? input.detectedAt,
        failureCount: input.failureCountInitial ?? input.failureCountIncrement ?? 0,
        occurrenceCount: 1,
      }, select: { id: true } });

  await addTimeline(tx, incident.id, input.eventKey, created ? IncidentTimelineType.OPENED : IncidentTimelineType.OCCURRED,
    created ? input.title : input.summary, input);
  if (created) await addOutbox(tx, {
    workspaceId: input.workspaceId,
    incidentId: incident.id,
    type: NotificationOutboxType.INCIDENT_CREATED,
    dedupeKey: `incident-created:${input.eventKey}`,
    payload: { incidentId: incident.id, incidentType: input.type, severity: input.severity, title: input.title },
  });
  return { id: incident.id, created };
}

export interface ResolveIncidentInput extends IncidentEvidence {
  dedupeKey: string;
  eventKey: string;
  summary: string;
  resolvedAt: Date;
  actorId?: string | null;
  timelineType?: typeof IncidentTimelineType.RECOVERED | typeof IncidentTimelineType.RESOLVED;
}

export async function resolveIncident(tx: Tx, input: ResolveIncidentInput): Promise<boolean> {
  await lockIncident(tx, input.dedupeKey);
  if (await tx.incidentTimelineEvent.findUnique({ where: { eventKey: input.eventKey }, select: { id: true } })) return false;
  const active = await tx.incident.findFirst({
    where: { dedupeKey: input.dedupeKey, status: { in: [IncidentStatus.OPEN, IncidentStatus.ACKNOWLEDGED] } },
    select: { id: true, workspaceId: true },
  });
  if (!active) return false;
  await tx.incident.update({ where: { id: active.id }, data: {
    status: IncidentStatus.RESOLVED,
    resolvedAt: input.resolvedAt,
    resolvedById: input.actorId ?? null,
    lastSeenAt: input.resolvedAt,
  } });
  await addTimeline(tx, active.id, input.eventKey, input.timelineType ?? IncidentTimelineType.RECOVERED, input.summary, input, input.actorId ?? null);
  await addOutbox(tx, {
    workspaceId: active.workspaceId,
    incidentId: active.id,
    type: NotificationOutboxType.INCIDENT_RECOVERED,
    dedupeKey: `incident-recovered:${input.eventKey}`,
    payload: { incidentId: active.id, summary: input.summary },
  });
  return true;
}

export async function resolveIncidentsByPrefix(tx: Tx, prefix: string, eventKey: string, resolvedAt: Date, summary: string, actorId?: string, exceptDedupeKey?: string): Promise<number> {
  const active = await tx.incident.findMany({
    where: { dedupeKey: { startsWith: prefix }, status: { in: [IncidentStatus.OPEN, IncidentStatus.ACKNOWLEDGED] } },
    select: { dedupeKey: true },
  });
  let resolved = 0;
  for (const incident of active) {
    if (incident.dedupeKey === exceptDedupeKey) continue;
    if (await resolveIncident(tx, { dedupeKey: incident.dedupeKey, eventKey: `${eventKey}:${incident.dedupeKey}`, resolvedAt, summary, actorId, timelineType: actorId ? IncidentTimelineType.RESOLVED : IncidentTimelineType.RECOVERED })) resolved += 1;
  }
  return resolved;
}

export async function recordIncidentReminder(tx: Tx, input: {
  dedupeKey: string;
  milestone: string;
  eventKey: string;
  detectedAt: Date;
  summary: string;
  details?: Prisma.InputJsonValue;
}): Promise<boolean> {
  await lockIncident(tx, input.dedupeKey);
  const incident = await tx.incident.findFirst({
    where: { dedupeKey: input.dedupeKey, status: { in: [IncidentStatus.OPEN, IncidentStatus.ACKNOWLEDGED] } },
    select: { id: true, workspaceId: true },
  });
  if (!incident || await tx.incidentTimelineEvent.findUnique({ where: { eventKey: input.eventKey }, select: { id: true } })) return false;
  await addTimeline(tx, incident.id, input.eventKey, IncidentTimelineType.REMINDER, input.summary, input);
  await addOutbox(tx, {
    workspaceId: incident.workspaceId,
    incidentId: incident.id,
    type: NotificationOutboxType.INCIDENT_REMINDER,
    dedupeKey: `incident-reminder:${input.eventKey}`,
    payload: { incidentId: incident.id, milestone: input.milestone, summary: input.summary },
  });
  return true;
}

async function addTimeline(tx: Tx, incidentId: string, eventKey: string, type: IncidentTimelineType, summary: string, evidence: IncidentEvidence, actorId: string | null = null): Promise<void> {
  await tx.incidentTimelineEvent.create({ data: {
    incidentId,
    eventKey,
    actorId,
    type,
    summary: summary.slice(0, 500),
    details: evidence.details ?? Prisma.DbNull,
    monitoringJobId: evidence.monitoringJobId ?? null,
    visualComparisonId: evidence.visualComparisonId ?? null,
    screenshotId: evidence.screenshotId ?? null,
    uptimeCheckId: evidence.uptimeCheckId ?? null,
    domainCheckId: evidence.domainCheckId ?? null,
    certificateCheckId: evidence.certificateCheckId ?? null,
  } });
}

async function addOutbox(tx: Tx, input: { workspaceId: string; incidentId: string; type: NotificationOutboxType; dedupeKey: string; payload: Prisma.InputJsonValue }): Promise<void> {
  await tx.notificationOutboxEvent.createMany({ data: [input], skipDuplicates: true });
}

async function lockIncident(tx: Tx, dedupeKey: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`sitesentinel-incident:${dedupeKey}`}, 0))`;
}
