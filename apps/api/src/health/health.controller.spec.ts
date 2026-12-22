import { ServiceUnavailableException } from "@nestjs/common";
import { PrismaService } from "@sitesentinel/database";
import { HealthController } from "./health.controller";

describe("HealthController", () => {
  const prisma = { $queryRaw: jest.fn() } as unknown as PrismaService;
  const redis = { ping: jest.fn() };
  const storage = { checkReady: jest.fn() };
  const controller = new HealthController(prisma, redis as never, storage as never);

  it("returns process health without querying dependencies", () => {
    expect(controller.check()).toEqual({ status: "ok", service: "api" });
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it("reports database readiness when the query succeeds", async () => {
    prisma.$queryRaw = jest.fn().mockResolvedValue([{ result: 1 }]);
    redis.ping.mockResolvedValue("PONG");
    storage.checkReady.mockResolvedValue(undefined);
    await expect(controller.readiness()).resolves.toEqual({
      status: "ok",
      service: "api",
      dependencies: { database: "ok", redis: "ok", storage: "ok" },
    });
  });

  it("returns service unavailable when the database query fails", async () => {
    prisma.$queryRaw = jest.fn().mockRejectedValue(new Error("connection refused"));
    redis.ping.mockResolvedValue("PONG");
    storage.checkReady.mockResolvedValue(undefined);
    await expect(controller.readiness()).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it("returns service unavailable when Redis is unavailable", async () => {
    prisma.$queryRaw = jest.fn().mockResolvedValue([{ result: 1 }]);
    redis.ping.mockRejectedValue(new Error("connection refused"));
    storage.checkReady.mockResolvedValue(undefined);
    await expect(controller.readiness()).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it("returns service unavailable when private storage is unavailable", async () => {
    prisma.$queryRaw = jest.fn().mockResolvedValue([{ result: 1 }]);
    redis.ping.mockResolvedValue("PONG");
    storage.checkReady.mockRejectedValue(new Error("storage unavailable"));
    await expect(controller.readiness()).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});
