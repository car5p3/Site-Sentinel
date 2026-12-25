import { ForbiddenException, NotFoundException } from "@nestjs/common";
import { PrismaService, WebsiteStatus } from "@sitesentinel/database";
import type { AuthenticatedUser } from "../auth/auth.types";
import { DomainExpirationService } from "./domain-expiration.service";
import type { DomainQueueService } from "./domain-queue.service";

const user: AuthenticatedUser = { id: "10000000-0000-4000-8000-000000000001", email: "owner@example.test", displayName: "Domain Owner", role: "USER", createdAt: "2026-01-01T00:00:00.000Z" };
const websiteId = "20000000-0000-4000-8000-000000000001";

describe("DomainExpirationService", () => {
  let service: DomainExpirationService;
  let db: ReturnType<typeof makeDatabase>;
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date("2026-01-01T12:00:00.000Z"));
    db = makeDatabase();
    service = new DomainExpirationService(db.value, { enqueue: jest.fn() } as unknown as DomainQueueService, { assertAllowed: jest.fn() } as never);
  });
  afterEach(() => jest.useRealTimers());

  it("saves manual verification history and prepares deduplicated milestone records", async () => {
    const result = await service.setManualExpiry(user, websiteId, { expiresAt: "2027-04-05", note: "Confirmed in registrar account" });

    expect(result).toMatchObject({ status: "verified", domain: "example.com", expiresAt: "2027-04-05T23:59:59.999Z" });
    expect(db.tx.website.update).toHaveBeenCalledWith({ where: { id: websiteId }, data: expect.objectContaining({ manualDomainExpiresAt: new Date("2027-04-05T23:59:59.999Z"), manualDomainExpiryVerifiedById: user.id }) });
    expect(db.tx.domainCheck.create).toHaveBeenCalledWith({ data: expect.objectContaining({ lookupSource: "MANUAL", verifiedById: user.id, verificationNote: "Confirmed in registrar account" }) });
    expect(db.tx.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ action: "domain.expiry.manual.verify", actorId: user.id }) }));
    expect(db.tx.domainReminderEvent.upsert).toHaveBeenCalledWith(expect.objectContaining({ where: { websiteId_domain_expiresAt_milestone: expect.objectContaining({ milestone: "DAYS_60" }) }, update: { cancelledAt: null, remindAt: expect.any(Date) } }));
    expect(db.tx.domainReminderEvent.upsert).toHaveBeenCalledWith(expect.objectContaining({ where: { websiteId_domain_expiresAt_milestone: expect.objectContaining({ milestone: "EXPIRED" }) } }));
  });

  it("blocks viewers and hides websites outside their workspace", async () => {
    db.workspaceMembership.findUnique.mockResolvedValue({ role: "VIEWER" });
    await expect(service.setManualExpiry(user, websiteId, { expiresAt: "2027-04-05" })).rejects.toBeInstanceOf(ForbiddenException);
    expect(db.tx.domainCheck.create).not.toHaveBeenCalled();

    db.website.findFirst.mockResolvedValue(null);
    await expect(service.history(user, websiteId)).rejects.toBeInstanceOf(NotFoundException);
  });

  it("shows a manually verified expired domain without guessing or replacing its date", async () => {
    db.website.findMany.mockResolvedValue([{ ...website(), manualDomainExpiresAt: new Date("2025-12-30T23:59:59.999Z"), manualDomainExpiryVerifiedAt: new Date("2025-12-01T12:00:00.000Z"), manualDomainExpiryVerifiedBy: { id: user.id, displayName: user.displayName }, domainChecks: [] }]);
    db.website.count.mockResolvedValue(1);

    const response = await service.list(user, {});
    expect(response.domains[0]).toMatchObject({ domain: "example.com", source: "MANUAL", status: "EXPIRED", expiresAt: "2025-12-30T23:59:59.999Z", lastLookupStatus: null });
  });
});

function website() {
  return { id: websiteId, workspaceId: "30000000-0000-4000-8000-000000000001", name: "Example", rootUrl: "https://www.example.com/", normalizedHost: "www.example.com", status: WebsiteStatus.ACTIVE, authorizationRecord: "written authorization", authorizationAcknowledgedAt: new Date(), domainMonitoringEnabled: true, domainReminderDays: [60, 30, 14, 7, 1], manualDomainExpiresAt: null, manualDomainExpiryVerifiedAt: null, manualDomainExpiryVerifiedById: null, updatedAt: new Date("2026-01-01T00:00:00.000Z") };
}

function makeDatabase() {
  const tx = {
    website: { update: jest.fn().mockResolvedValue(website()) },
    domainCheck: { create: jest.fn().mockResolvedValue({}) },
    auditLog: { create: jest.fn().mockResolvedValue({}) },
    domainReminderEvent: { updateMany: jest.fn().mockResolvedValue({ count: 0 }), upsert: jest.fn().mockResolvedValue({}) },
  };
  const db = {
    website: { findFirst: jest.fn().mockResolvedValue(website()), findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0) },
    workspaceMembership: { findUnique: jest.fn().mockResolvedValue({ role: "OWNER" }) },
    domainCheck: { findMany: jest.fn().mockResolvedValue([]) },
    $transaction: jest.fn().mockImplementation((callback: (client: unknown) => Promise<unknown>) => callback(tx)),
    tx,
  };
  return { ...db, value: db as unknown as PrismaService };
}
