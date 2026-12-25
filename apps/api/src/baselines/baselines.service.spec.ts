import { ConflictException, ForbiddenException, NotFoundException } from "@nestjs/common";
import { BaselineStatus, PrismaService } from "@sitesentinel/database";
import type { AuthenticatedUser } from "../auth/auth.types";
import { BaselinesService } from "./baselines.service";

const actor: AuthenticatedUser = { id: "10000000-0000-4000-8000-000000000001", email: "owner@example.test", displayName: "Workspace Owner", role: "USER", createdAt: new Date().toISOString() };
const pageId = "20000000-0000-4000-8000-000000000001";
const viewportId = "30000000-0000-4000-8000-000000000001";
const candidateId = "40000000-0000-4000-8000-000000000001";
const hash = "a".repeat(64);

describe("BaselinesService", () => {
  it("approves the first screenshot and records an audit entry", async () => {
    const harness = createHarness({ candidateStatus: BaselineStatus.PENDING });
    const result = await harness.service.approve(actor, candidateId, "Reviewed first capture");

    expect(result.baseline.status).toBe(BaselineStatus.ACTIVE);
    expect(harness.tx.baseline.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: candidateId }, data: expect.objectContaining({ status: BaselineStatus.ACTIVE, approvedById: actor.id, approvalNote: "Reviewed first capture", previousBaselineId: null }) }));
    expect(harness.tx.screenshot.update).toHaveBeenCalledWith({ where: { id: harness.candidate.screenshotId }, data: { purpose: "BASELINE" } });
    expect(harness.tx.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ action: "BASELINE_APPROVED", actorId: actor.id }) }));
  });

  it("archives the active version when a compatible candidate replaces it", async () => {
    const current = baselineRecord({ id: "50000000-0000-4000-8000-000000000001", screenshotId: "60000000-0000-4000-8000-000000000001", status: BaselineStatus.ACTIVE, version: 1 });
    const harness = createHarness({ candidateStatus: BaselineStatus.PENDING, active: current });
    await harness.service.approve(actor, candidateId);

    expect(harness.tx.baseline.update).toHaveBeenCalledWith({ where: { id: current.id }, data: { status: BaselineStatus.ARCHIVED } });
    expect(harness.tx.baseline.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: candidateId }, data: expect.objectContaining({ previousBaselineId: current.id, status: BaselineStatus.ACTIVE }) }));
  });

  it("resolves visual incidents only for the approved compatible configuration", async () => {
    const compatible = `page:${pageId}:viewport:${viewportId}:config:${hash}`;
    const harness = createHarness({
      candidateStatus: BaselineStatus.PENDING,
      incidents: [
        { id: "incident-visual", dedupeKey: `visual-change:${compatible}`, status: "OPEN", workspaceId: "b0000000-0000-4000-8000-000000000001" },
        { id: "incident-size", dedupeKey: `screenshot-size-mismatch:${compatible}`, status: "ACKNOWLEDGED", workspaceId: "b0000000-0000-4000-8000-000000000001" },
        { id: "incident-other-config", dedupeKey: `visual-change:${compatible.replace(hash, "b".repeat(64))}`, status: "OPEN", workspaceId: "b0000000-0000-4000-8000-000000000001" },
      ],
    });

    await harness.service.approve(actor, candidateId);

    expect(harness.incidents.map(({ id, status }) => [id, status])).toEqual([
      ["incident-visual", "RESOLVED"],
      ["incident-size", "RESOLVED"],
      ["incident-other-config", "OPEN"],
    ]);
    expect(harness.timelineEvents).toHaveLength(2);
    expect(harness.outboxEvents).toHaveLength(2);
  });

  it("rejects a candidate with the review reason and does not replace the active baseline", async () => {
    const active = baselineRecord({ id: "50000000-0000-4000-8000-000000000001", status: BaselineStatus.ACTIVE });
    const harness = createHarness({ candidateStatus: BaselineStatus.PENDING, active });
    await harness.service.reject(actor, candidateId, "The header is still changing");

    expect(harness.tx.baseline.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: candidateId, status: BaselineStatus.PENDING }, data: expect.objectContaining({ status: BaselineStatus.REJECTED, rejectionReason: "The header is still changing" }) }));
    expect(harness.tx.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ action: "BASELINE_REJECTED", details: expect.objectContaining({ reason: "The header is still changing" }) }) }));
    expect(harness.tx.baseline.update).not.toHaveBeenCalled();
  });

  it("restores a previous screenshot as a new version and preserves history", async () => {
    const previous = baselineRecord({ id: "50000000-0000-4000-8000-000000000001", status: BaselineStatus.ARCHIVED, version: 2 });
    const active = baselineRecord({ id: "60000000-0000-4000-8000-000000000001", screenshotId: "70000000-0000-4000-8000-000000000001", status: BaselineStatus.ACTIVE, version: 3 });
    const harness = createHarness({ candidateStatus: BaselineStatus.ARCHIVED, candidate: previous, active, latestVersion: 3 });
    const result = await harness.service.restore(actor, previous.id, "Restore known good version");

    expect(harness.tx.baseline.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ screenshotId: previous.screenshotId, version: 4, status: BaselineStatus.ACTIVE, previousBaselineId: active.id, approvedById: actor.id }) }));
    expect(harness.tx.baseline.update).toHaveBeenCalledWith({ where: { id: active.id }, data: { status: BaselineStatus.ARCHIVED } });
    expect(result.baseline.version).toBe(4);
    expect(result.baseline.screenshotId).toBe(previous.screenshotId);
    expect(harness.tx.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ action: "BASELINE_RESTORED" }) }));
  });

  it("requires a current compatible configuration before approval or rollback", async () => {
    const harness = createHarness({ candidateStatus: BaselineStatus.PENDING, configHash: "b".repeat(64) });
    await expect(harness.service.approve(actor, candidateId)).rejects.toBeInstanceOf(ConflictException);
    expect(harness.tx.baseline.update).not.toHaveBeenCalled();
  });

  it("returns not found for another workspace and forbids a viewer from approving", async () => {
    const outside = createHarness({ candidateStatus: BaselineStatus.PENDING, accessible: false });
    await expect(outside.service.approve(actor, candidateId)).rejects.toBeInstanceOf(NotFoundException);

    const viewer = createHarness({ candidateStatus: BaselineStatus.PENDING, role: "VIEWER" });
    await expect(viewer.service.approve(actor, candidateId)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it("allows only one of two concurrent approval requests to transition the candidate", async () => {
    const harness = createHarness({ candidateStatus: BaselineStatus.PENDING, serializeTransactions: true });
    const results = await Promise.allSettled([harness.service.approve(actor, candidateId), harness.service.approve(actor, candidateId)]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((result) => result.status === "rejected" && result.reason instanceof ConflictException)).toHaveLength(1);
    expect(harness.tx.auditLog.create).toHaveBeenCalledTimes(1);
  });
});

function createHarness(options: { candidateStatus: BaselineStatus; candidate?: ReturnType<typeof baselineRecord>; active?: ReturnType<typeof baselineRecord> | null; latestVersion?: number; configHash?: string; role?: string; accessible?: boolean; serializeTransactions?: boolean; incidents?: Array<{ id: string; dedupeKey: string; status: string; workspaceId: string }> }) {
  const candidate = options.candidate ?? baselineRecord({ id: candidateId, status: options.candidateStatus });
  let currentStatus = options.candidateStatus;
  const active = options.active ?? null;
  const incidents = options.incidents ?? [];
  const timelineEvents: Array<Record<string, unknown>> = [];
  const outboxEvents: Array<Record<string, unknown>> = [];
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    $executeRaw: jest.fn().mockResolvedValue(1),
    incident: {
      findMany: jest.fn().mockImplementation(({ where }: { where: { dedupeKey: { startsWith: string }; status: { in: string[] } } }) => Promise.resolve(incidents.filter((row) => row.dedupeKey.startsWith(where.dedupeKey.startsWith) && where.status.in.includes(row.status)).map(({ dedupeKey }) => ({ dedupeKey })))),
      findFirst: jest.fn().mockImplementation(({ where }: { where: { dedupeKey: string; status: { in: string[] } } }) => Promise.resolve(incidents.find((row) => row.dedupeKey === where.dedupeKey && where.status.in.includes(row.status)) ?? null)),
      update: jest.fn().mockImplementation(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const row = incidents.find((item) => item.id === where.id);
        if (!row) throw new Error("Incident fixture not found.");
        Object.assign(row, data);
        return row;
      }),
    },
    incidentTimelineEvent: {
      findUnique: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockImplementation(async ({ data }: { data: Record<string, unknown> }) => { timelineEvents.push(data); return data; }),
    },
    notificationOutboxEvent: { createMany: jest.fn().mockImplementation(async ({ data }: { data: Array<Record<string, unknown>> }) => { outboxEvents.push(...data); return { count: data.length }; }) },
    baseline: {
      findUnique: jest.fn().mockImplementation(async () => ({ id: candidate.id, status: currentStatus, screenshot: { storageDeletedAt: null } })),
      findFirst: jest.fn().mockImplementation(async () => active ? { id: active.id, version: active.version, screenshotId: active.screenshotId } : null),
      update: jest.fn().mockImplementation(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        if (where.id === candidate.id) currentStatus = data.status as BaselineStatus;
        return { ...candidate, ...data };
      }),
      updateMany: jest.fn().mockImplementation(async ({ where, data }: { where: { status?: BaselineStatus }; data: Record<string, unknown> }) => {
        if (currentStatus !== where.status) return { count: 0 };
        currentStatus = data.status as BaselineStatus;
        return { count: 1 };
      }),
      aggregate: jest.fn().mockResolvedValue({ _max: { version: options.latestVersion ?? 0 } }),
      create: jest.fn().mockImplementation(async ({ data }: { data: Record<string, unknown> }) => baselineRecord({ ...data, id: "80000000-0000-4000-8000-000000000001" } as Partial<ReturnType<typeof baselineRecord>>)),
      findUniqueOrThrow: jest.fn().mockImplementation(async () => ({ ...candidate, status: currentStatus, rejectionReason: "The header is still changing" })),
    },
    monitorConfig: { findUnique: jest.fn().mockResolvedValue({ captureConfigHash: options.configHash ?? hash }) },
    screenshot: { update: jest.fn().mockResolvedValue({}) },
    visualComparison: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    auditLog: { create: jest.fn().mockResolvedValue({}) },
  };
  let previousTransaction = Promise.resolve();
  const prisma = {
    baseline: { findFirst: jest.fn().mockResolvedValue(options.accessible === false ? null : candidate) },
    workspaceMembership: { findUnique: jest.fn().mockResolvedValue(options.role === "VIEWER" ? { role: "VIEWER" } : { role: options.role ?? "OWNER" }) },
    $transaction: jest.fn().mockImplementation(async (callback: (client: typeof tx) => Promise<unknown>) => {
      if (!options.serializeTransactions) return callback(tx);
      const previous = previousTransaction;
      let release!: () => void;
      previousTransaction = new Promise<void>((resolve) => { release = resolve; });
      await previous;
      try { return await callback(tx); } finally { release(); }
    }),
  };
  return { service: new BaselinesService(prisma as unknown as PrismaService), tx, candidate, incidents, timelineEvents, outboxEvents };
}

function baselineRecord(overrides: Partial<{
  id: string; screenshotId: string; status: BaselineStatus; version: number; previousBaselineId: string | null; rejectionReason: string | null;
}> = {}) {
  const id = overrides.id ?? candidateId;
  const screenshotId = overrides.screenshotId ?? "90000000-0000-4000-8000-000000000001";
  const status = overrides.status ?? BaselineStatus.PENDING;
  return {
    id,
    websitePageId: pageId,
    viewportId,
    screenshotId,
    previousBaselineId: overrides.previousBaselineId ?? null,
    captureConfigHash: hash,
    captureConfig: { fullPage: true },
    version: overrides.version ?? 1,
    status,
    approvedById: status === BaselineStatus.ACTIVE ? actor.id : null,
    approvedAt: status === BaselineStatus.ACTIVE ? new Date("2026-12-01T00:00:00.000Z") : null,
    approvalNote: null,
    rejectionReason: overrides.rejectionReason ?? null,
    rejectedAt: null,
    createdAt: new Date("2026-12-01T00:00:00.000Z"),
    updatedAt: new Date("2026-12-01T00:00:00.000Z"),
    screenshot: { id: screenshotId, width: 1440, height: 900, byteSize: 100n, capturedAt: new Date("2026-12-01T00:00:00.000Z"), storageDeletedAt: null, purpose: "BASELINE" },
    viewport: { id: viewportId, name: "Desktop", key: "desktop-default", width: 1440, height: 900, deviceScaleFactor: 1 },
    websitePage: { id: pageId, name: "Home", url: "https://example.test", website: { id: "a0000000-0000-4000-8000-000000000001", name: "Example", workspaceId: "b0000000-0000-4000-8000-000000000001" } },
    approvedBy: null,
    previousBaseline: null,
  };
}
