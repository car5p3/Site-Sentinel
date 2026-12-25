import { ConflictException, ForbiddenException, NotFoundException } from "@nestjs/common";
import { IncidentSeverity, IncidentStatus, IncidentTimelineType, IncidentType, PrismaService } from "@sitesentinel/database";
import type { AuthenticatedUser } from "../auth/auth.types";
import { IncidentsService } from "./incidents.service";

const actor: AuthenticatedUser = { id: "10000000-0000-4000-8000-000000000001", email: "owner@example.test", displayName: "Workspace Owner", role: "USER", createdAt: new Date().toISOString() };
const incidentId = "20000000-0000-4000-8000-000000000001";

describe("IncidentsService", () => {
  it("acknowledges an accessible open incident and writes a user timeline event", async () => {
    const harness = createHarness();
    const result = await harness.service.acknowledge(actor, incidentId, "Investigating now");
    expect(result.incident.status).toBe(IncidentStatus.ACKNOWLEDGED);
    expect(harness.timeline).toHaveLength(1);
    expect(harness.timeline[0]).toMatchObject({ actorId: actor.id, type: IncidentTimelineType.ACKNOWLEDGED, summary: "Incident acknowledged: Investigating now" });
    expect(harness.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ action: "INCIDENT_ACKNOWLEDGED", actorId: actor.id }) }));
  });

  it("manually resolves an incident and commits a recovery outbox event", async () => {
    const harness = createHarness();
    const result = await harness.service.resolve(actor, incidentId, "Verified recovery");
    expect(result.incident.status).toBe(IncidentStatus.RESOLVED);
    expect(harness.timeline[0]).toMatchObject({ actorId: actor.id, type: IncidentTimelineType.RESOLVED, summary: "Incident manually resolved: Verified recovery" });
    expect(harness.outbox).toHaveLength(1);
    expect(harness.outbox[0]).toMatchObject({ incidentId, type: "INCIDENT_RECOVERED" });
  });

  it("gets screenshot links through the private website-scoped storage service", async () => {
    const harness = createHarness();
    const screenshotId = "60000000-0000-4000-8000-000000000001";
    const capturedAt = new Date("2026-12-23T00:01:00.000Z");
    harness.timeline.push({
      id: "timeline-screenshot",
      type: IncidentTimelineType.OPENED,
      summary: "A screenshot was attached.",
      details: null,
      createdAt: new Date("2026-12-23T00:02:00.000Z"),
      screenshotId,
      screenshot: { id: screenshotId, width: 1280, height: 800, capturedAt, storageDeletedAt: null },
    });
    harness.screenshots.downloadUrl.mockResolvedValue({ url: "https://private.example/signed.png" });

    const result = await harness.service.get(actor, incidentId);

    expect(harness.screenshots.downloadUrl).toHaveBeenCalledWith(actor, "40000000-0000-4000-8000-000000000001", screenshotId);
    expect(result.timeline[0]?.screenshot).toMatchObject({ id: screenshotId, available: true, url: "https://private.example/signed.png" });
  });

  it("enforces workspace ownership and read-only membership", async () => {
    const viewer = createHarness({ role: "VIEWER" });
    await expect(viewer.service.acknowledge(actor, incidentId)).rejects.toBeInstanceOf(ForbiddenException);
    const inaccessible = createHarness({ accessible: false });
    await expect(inaccessible.service.get(actor, incidentId)).rejects.toBeInstanceOf(NotFoundException);
  });

  it("rejects a second acknowledgement after the state transition", async () => {
    const harness = createHarness();
    await harness.service.acknowledge(actor, incidentId);
    await expect(harness.service.acknowledge(actor, incidentId)).rejects.toBeInstanceOf(ConflictException);
  });
});

function createHarness(options: { role?: string; accessible?: boolean } = {}) {
  const timeline: Array<Record<string, any>> = [];
  const outbox: Array<Record<string, any>> = [];
  const incident: Record<string, any> = {
    id: incidentId,
    workspaceId: "30000000-0000-4000-8000-000000000001",
    websiteId: "40000000-0000-4000-8000-000000000001",
    websitePageId: null,
    dedupeKey: "website-down:website:site-1",
    type: IncidentType.WEBSITE_DOWN,
    severity: IncidentSeverity.CRITICAL,
    status: IncidentStatus.OPEN,
    title: "Website unavailable",
    details: "Three HTTP checks failed.",
    detectedAt: new Date("2026-12-23T00:00:00.000Z"),
    lastDetectedAt: new Date("2026-12-23T00:02:00.000Z"),
    lastSeenAt: new Date("2026-12-23T00:02:00.000Z"),
    occurrenceCount: 2,
    failureCount: 3,
    acknowledgedAt: null,
    acknowledgedBy: null,
    resolvedAt: null,
    resolvedBy: null,
    createdAt: new Date("2026-12-23T00:00:00.000Z"),
    website: { id: "40000000-0000-4000-8000-000000000001", name: "Example", rootUrl: "https://example.com" },
    websitePage: null,
  };
  const findAccessible = jest.fn(async ({ where, include }: any) => {
    if (options.accessible === false || where.id !== incidentId) return null;
    return include ? { ...incident, timelineEvents: timeline.map((event) => ({ ...event, actor: { id: actor.id, displayName: actor.displayName }, monitoringJob: event.monitoringJob ?? null, visualComparison: event.visualComparison ?? null, screenshot: event.screenshot ?? null, uptimeCheck: event.uptimeCheck ?? null, domainCheck: event.domainCheck ?? null, certificateCheck: event.certificateCheck ?? null })) } : { id: incident.id, workspaceId: incident.workspaceId, dedupeKey: incident.dedupeKey };
  });
  const tx: any = {
    $executeRaw: jest.fn().mockResolvedValue(1),
    incident: {
      findFirst: jest.fn(async ({ where }: any) => where.dedupeKey ? (incident.dedupeKey === where.dedupeKey && incident.status !== IncidentStatus.RESOLVED ? { id: incident.id, workspaceId: incident.workspaceId } : null) : findAccessible({ where, include: undefined })),
      updateMany: jest.fn(async ({ where, data }: any) => { if (incident.id !== where.id || incident.status !== where.status) return { count: 0 }; Object.assign(incident, data); return { count: 1 }; }),
      update: jest.fn(async ({ data }: any) => { Object.assign(incident, data); return incident; }),
    },
    incidentTimelineEvent: {
      findUnique: jest.fn(async ({ where }: any) => timeline.find((event) => event.eventKey === where.eventKey) ?? null),
      create: jest.fn(async ({ data }: any) => { const row = { id: `timeline-${timeline.length + 1}`, createdAt: new Date(), ...data }; timeline.push(row); return row; }),
    },
    notificationOutboxEvent: { createMany: jest.fn(async ({ data }: any) => { outbox.push(...data); return { count: data.length }; }) },
    auditLog: { create: jest.fn().mockResolvedValue({}) },
  };
  const prisma: any = {
    incident: { findFirst: findAccessible },
    workspaceMembership: { findUnique: jest.fn().mockResolvedValue({ role: options.role ?? "OWNER" }) },
    $transaction: jest.fn(async (callback: (value: unknown) => Promise<unknown>) => callback(tx)),
  };
  const screenshots = { downloadUrl: jest.fn() };
  const service = new IncidentsService(prisma as PrismaService, screenshots as never);
  return { service, timeline, outbox, auditLog: tx.auditLog, screenshots };
}
