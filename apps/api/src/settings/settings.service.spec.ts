import { ConflictException, ForbiddenException } from "@nestjs/common";
import { UserRole } from "@sitesentinel/database";
import { hashPassword } from "../auth/auth.security";
import { SettingsService } from "./settings.service";

describe("SettingsService security controls", () => {
  it("blocks deletion of the final active administrator after reauthentication", async () => {
    const passwordHash = await hashPassword("Correct!Horse42");
    const tx = {
      $executeRaw: jest.fn(),
      user: { findUniqueOrThrow: jest.fn().mockResolvedValue({ role: UserRole.ADMIN, disabledAt: null }), count: jest.fn().mockResolvedValue(0), delete: jest.fn() },
      workspaceMembership: { findMany: jest.fn() },
      auditLog: { create: jest.fn() },
    };
    const prisma = {
      user: { findUniqueOrThrow: jest.fn().mockResolvedValue({ passwordHash, role: UserRole.ADMIN, disabledAt: null }) },
      $transaction: jest.fn(async (callback: (value: typeof tx) => Promise<unknown>) => callback(tx)),
    };
    const service = new SettingsService(prisma as never, {} as never, {} as never, {} as never, { getOrThrow: () => "settings-test-secret-with-more-than-32-characters", get: (_key: string, fallback: unknown) => fallback } as never);
    await expect(service.deleteAccount(user, { currentPassword: "Correct!Horse42", confirmation: "DELETE MY ACCOUNT" })).rejects.toBeInstanceOf(ConflictException);
    expect(tx.user.delete).not.toHaveBeenCalled();
    expect(tx.workspaceMembership.findMany).not.toHaveBeenCalled();
  });

  it("rejects account deletion when reauthentication fails", async () => {
    const prisma = { user: { findUniqueOrThrow: jest.fn().mockResolvedValue({ passwordHash: await hashPassword("Correct!Horse42"), role: UserRole.USER, disabledAt: null }) } };
    const service = new SettingsService(prisma as never, {} as never, {} as never, {} as never, { getOrThrow: () => "settings-test-secret-with-more-than-32-characters", get: (_key: string, fallback: unknown) => fallback } as never);
    await expect(service.deleteAccount(user, { currentPassword: "incorrect", confirmation: "DELETE MY ACCOUNT" })).rejects.toBeInstanceOf(ForbiddenException);
  });

  it("checks all workspace ownership before deleting any personal workspace objects", async () => {
    const passwordHash = await hashPassword("Correct!Horse42");
    const tx = {
      $executeRaw: jest.fn(),
      user: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({ role: UserRole.USER, disabledAt: null }),
        count: jest.fn(),
        delete: jest.fn(),
      },
      workspaceMembership: {
        findMany: jest.fn().mockResolvedValue([
          {
            workspaceId: "personal-workspace",
            workspace: {
              name: "Personal workspace",
              memberships: [{ userId: user.id, role: "OWNER" }],
              websites: [{ id: "personal-website" }],
            },
          },
          {
            workspaceId: "shared-workspace",
            workspace: {
              name: "Shared workspace",
              memberships: [{ userId: user.id, role: "OWNER" }, { userId: "another-user", role: "MEMBER" }],
              websites: [],
            },
          },
        ]),
      },
      workspace: { delete: jest.fn() },
      auditLog: { create: jest.fn() },
    };
    const screenshots = { lockWebsite: jest.fn(), deleteWebsiteObjects: jest.fn() };
    const prisma = {
      user: { findUniqueOrThrow: jest.fn().mockResolvedValue({ passwordHash, role: UserRole.USER, disabledAt: null }) },
      $transaction: jest.fn(async (callback: (value: typeof tx) => Promise<unknown>) => callback(tx)),
    };
    const service = new SettingsService(prisma as never, {} as never, screenshots as never, {} as never, { getOrThrow: () => "settings-test-secret-with-more-than-32-characters", get: (_key: string, fallback: unknown) => fallback } as never);

    await expect(service.deleteAccount(user, { currentPassword: "Correct!Horse42", confirmation: "DELETE MY ACCOUNT" })).rejects.toBeInstanceOf(ConflictException);

    expect(screenshots.lockWebsite).not.toHaveBeenCalled();
    expect(screenshots.deleteWebsiteObjects).not.toHaveBeenCalled();
    expect(tx.workspace.delete).not.toHaveBeenCalled();
    expect(tx.user.delete).not.toHaveBeenCalled();
  });

  it("checks active screenshot reservations across personal websites before cleanup", async () => {
    const passwordHash = await hashPassword("Correct!Horse42");
    const tx = {
      $executeRaw: jest.fn(),
      user: { findUniqueOrThrow: jest.fn().mockResolvedValue({ role: UserRole.USER, disabledAt: null }), count: jest.fn(), delete: jest.fn() },
      workspaceMembership: {
        findMany: jest.fn().mockResolvedValue([{
          workspaceId: "personal-workspace",
          workspace: { name: "Personal workspace", memberships: [{ userId: user.id, role: "OWNER" }], websites: [{ id: "website-one" }, { id: "website-two" }] },
        }]),
      },
      storageReservation: { findFirst: jest.fn().mockResolvedValue({ websiteId: "website-two" }) },
      workspace: { delete: jest.fn() },
      auditLog: { create: jest.fn() },
    };
    const screenshots = { lockWebsite: jest.fn(), deleteWebsiteObjects: jest.fn() };
    const prisma = {
      user: { findUniqueOrThrow: jest.fn().mockResolvedValue({ passwordHash, role: UserRole.USER, disabledAt: null }) },
      $transaction: jest.fn(async (callback: (value: typeof tx) => Promise<unknown>) => callback(tx)),
    };
    const service = new SettingsService(prisma as never, {} as never, screenshots as never, {} as never, { getOrThrow: () => "settings-test-secret-with-more-than-32-characters", get: (_key: string, fallback: unknown) => fallback } as never);

    await expect(service.deleteAccount(user, { currentPassword: "Correct!Horse42", confirmation: "DELETE MY ACCOUNT" })).rejects.toBeInstanceOf(ConflictException);

    expect(screenshots.lockWebsite).not.toHaveBeenCalled();
    expect(screenshots.deleteWebsiteObjects).not.toHaveBeenCalled();
    expect(tx.workspace.delete).not.toHaveBeenCalled();
    expect(tx.user.delete).not.toHaveBeenCalled();
  });
});

const user = { id: "30000000-0000-4000-8000-000000000001", email: "admin@example.test", displayName: "Admin", role: UserRole.ADMIN, createdAt: new Date().toISOString() };
