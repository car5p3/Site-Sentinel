import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { PrismaService } from "@sitesentinel/database";
import request from "supertest";
import { AppModule } from "../app.module";
import { RedisService } from "../redis/redis.service";
import { PRIVATE_OBJECT_STORAGE } from "../storage/storage.constants";

describe("Health endpoint (e2e)", () => {
  let app: INestApplication;
  const prisma = { $queryRaw: jest.fn() };
  const redis = { ping: jest.fn() };
  const storage = { checkReady: jest.fn() };

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .overrideProvider(RedisService)
      .useValue(redis)
      .overrideProvider(PRIVATE_OBJECT_STORAGE)
      .useValue(storage)
      .compile();
    app = module.createNestApplication();
    app.setGlobalPrefix("api/v1");
    await app.init();
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  it("returns process health under the versioned API prefix", async () => {
    await request(app.getHttpServer()).get("/api/v1/health").expect(200).expect({ status: "ok", service: "api" });
  });

  it("reports database readiness separately from process liveness", async () => {
    prisma.$queryRaw.mockResolvedValue([{ result: 1 }]);
    redis.ping.mockResolvedValue("PONG");
    storage.checkReady.mockResolvedValue(undefined);
    await request(app.getHttpServer())
      .get("/api/v1/health/ready")
      .expect(200)
      .expect({ status: "ok", service: "api", dependencies: { database: "ok", redis: "ok", storage: "ok" } });
  });

  it("returns 503 when PostgreSQL is unavailable", async () => {
    prisma.$queryRaw.mockRejectedValue(new Error("connection refused"));
    redis.ping.mockResolvedValue("PONG");
    storage.checkReady.mockResolvedValue(undefined);
    await request(app.getHttpServer())
      .get("/api/v1/health/ready")
      .expect(503)
      .expect({
        status: "error",
        service: "api",
        dependencies: { database: "unavailable", redis: "ok", storage: "ok" },
      });
  });

  it("returns 503 when Redis is unavailable", async () => {
    prisma.$queryRaw.mockResolvedValue([{ result: 1 }]);
    redis.ping.mockRejectedValue(new Error("connection refused"));
    storage.checkReady.mockResolvedValue(undefined);
    await request(app.getHttpServer())
      .get("/api/v1/health/ready")
      .expect(503)
      .expect({ status: "error", service: "api", dependencies: { database: "ok", redis: "unavailable", storage: "ok" } });
  });

  it("returns 503 when private object storage is unavailable", async () => {
    prisma.$queryRaw.mockResolvedValue([{ result: 1 }]);
    redis.ping.mockResolvedValue("PONG");
    storage.checkReady.mockRejectedValue(new Error("storage unavailable"));
    await request(app.getHttpServer())
      .get("/api/v1/health/ready")
      .expect(503)
      .expect({
        status: "error",
        service: "api",
        dependencies: { database: "ok", redis: "ok", storage: "unavailable" },
      });
  });
});
