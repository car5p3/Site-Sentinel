import { Controller, Get, ServiceUnavailableException } from "@nestjs/common";
import { ApiOperation, ApiResponse, ApiTags } from "@nestjs/swagger";
import { PrismaService } from "@sitesentinel/database";
import { Public } from "../auth/decorators/public.decorator";
import { RedisService } from "../redis/redis.service";
import { PrivateS3ObjectStorage } from "@sitesentinel/storage";
import { Inject } from "@nestjs/common";
import { PRIVATE_OBJECT_STORAGE } from "../storage/storage.constants";

@ApiTags("health")
@Public()
@Controller("health")
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    @Inject(PRIVATE_OBJECT_STORAGE) private readonly storage: PrivateS3ObjectStorage,
  ) {}

  @Get()
  @ApiOperation({ summary: "Check API process health" })
  check() {
    return { status: "ok", service: "api" };
  }

  @Get("ready")
  @ApiOperation({ summary: "Check API, PostgreSQL, Redis and private storage readiness" })
  @ApiResponse({ status: 200, description: "The API, database, Redis and private storage are ready." })
  @ApiResponse({ status: 503, description: "A required dependency is unavailable." })
  async readiness() {
    let database: "ok" | "unavailable" = "ok";
    let redis: "ok" | "unavailable" = "ok";
    let storage: "ok" | "unavailable" = "ok";
    try {
      await this.prisma.$queryRaw`SELECT 1`;
    } catch {
      database = "unavailable";
    }
    try {
      await this.redis.ping();
    } catch {
      redis = "unavailable";
    }
    try {
      await this.storage.checkReady();
    } catch {
      storage = "unavailable";
    }
    if (database !== "ok" || redis !== "ok" || storage !== "ok") {
      throw new ServiceUnavailableException({
        status: "error",
        service: "api",
        dependencies: { database, redis, storage },
      });
    }
    return { status: "ok", service: "api", dependencies: { database, redis, storage } };
  }
}
