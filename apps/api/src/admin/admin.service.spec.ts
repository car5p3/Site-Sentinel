import { ConflictException, ServiceUnavailableException } from "@nestjs/common";
import { UserRole } from "@sitesentinel/database";
import { AdminService } from "./admin.service";

jest.mock("bullmq", () => ({
  Queue: class MockQueue {
    constructor(readonly name: string) {}
    close = jest.fn().mockResolvedValue(undefined);
  },
}));

describe("AdminService user safeguards", () => {
  it("reports unavailable database connectivity instead of returning fabricated metrics", async () => {
    const service = new AdminService(
      { $queryRaw: jest.fn().mockRejectedValue(new Error("connection refused")) } as never,
      { ping: jest.fn().mockResolvedValue("PONG"), workerHeartbeats: jest.fn().mockResolvedValue([]) } as never,
      { getOrThrow: jest.fn().mockReturnValue("redis://127.0.0.1:6379/0"), get: jest.fn().mockReturnValue("http://127.0.0.1:4080") } as never,
    );
    await expect(service.dashboard()).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it("blocks suspending the final active administrator before changing the account", async () => {
    const harness = createHarness({ adminCount: 0 });
    await expect(harness.service.setUserStatus(adminActor, userId, true)).rejects.toBeInstanceOf(ConflictException);
    expect(harness.tx.user.update).not.toHaveBeenCalled();
    expect(harness.tx.session.updateMany).not.toHaveBeenCalled();
    expect(harness.tx.auditLog.create).not.toHaveBeenCalled();
  });

  it("blocks demoting the final active administrator", async () => {
    const harness = createHarness({ adminCount: 0 });
    await expect(harness.service.setUserRole(adminActor, userId, UserRole.USER)).rejects.toBeInstanceOf(ConflictException);
    expect(harness.tx.user.update).not.toHaveBeenCalled();
  });

  it("suspends a user, revokes sessions and writes an audit record in the same transaction", async () => {
    const harness = createHarness({ adminCount: 1, targetRole: UserRole.USER, revokedSessions: 3 });
    const result = await harness.service.setUserStatus(adminActor, userId, true);
    expect(result.revokedSessions).toBe(3);
    expect(harness.tx.user.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: userId }, data: { disabledAt: expect.any(Date) } }));
    expect(harness.tx.session.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { userId, revokedAt: null } }));
    expect(harness.tx.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ actorId: adminActor.id, action: "ADMIN_USER_SUSPENDED", targetId: userId }) }));
  });

  it("reactivates accounts without revoking sessions and records the state change", async () => {
    const harness = createHarness({ adminCount: 1, targetRole: UserRole.USER });
    const result = await harness.service.setUserStatus(adminActor, userId, false);
    expect(result.revokedSessions).toBe(0);
    expect(harness.tx.user.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: userId }, data: { disabledAt: null } }));
    expect(harness.tx.session.updateMany).not.toHaveBeenCalled();
    expect(harness.tx.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ action: "ADMIN_USER_REACTIVATED" }) }));
  });
});

const userId = "11111111-1111-4111-8111-111111111111";
const adminActor = { id: "22222222-2222-4222-8222-222222222222", email: "admin@example.test", displayName: "Admin", role: UserRole.ADMIN, createdAt: new Date().toISOString() };

function createHarness(input: { adminCount: number; targetRole?: UserRole; revokedSessions?: number }) {
  const tx = {
    $executeRaw: jest.fn().mockResolvedValue(1),
    user: {
      findUnique: jest.fn().mockResolvedValue({ id: userId, role: input.targetRole ?? UserRole.ADMIN, disabledAt: null }),
      count: jest.fn().mockResolvedValue(input.adminCount),
      update: jest.fn().mockImplementation(async ({ data }: { data: { role?: UserRole; disabledAt?: Date | null } }) => ({ id: userId, role: data.role ?? input.targetRole ?? UserRole.USER, disabledAt: data.disabledAt ?? null })),
    },
    session: { updateMany: jest.fn().mockResolvedValue({ count: input.revokedSessions ?? 0 }) },
    auditLog: { create: jest.fn().mockResolvedValue({}) },
  };
  const prisma = { $transaction: jest.fn(async (callback: (transaction: typeof tx) => Promise<unknown>) => callback(tx)) };
  const redis = { workerHeartbeats: jest.fn().mockResolvedValue([]), ping: jest.fn().mockResolvedValue("PONG") };
  const config = { getOrThrow: jest.fn().mockReturnValue("redis://127.0.0.1:6379/0"), get: jest.fn().mockReturnValue("http://127.0.0.1:4080") };
  const service = new AdminService(prisma as never, redis as never, config as never);
  return { service, tx };
}
