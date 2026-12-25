import { Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { RedisModule } from "../redis/redis.module";
import { ApiRateLimitGuard } from "./api-rate-limit.guard";
import { ManualCheckRateLimitService } from "./resource-limits.service";

@Module({
  imports: [RedisModule],
  providers: [
    ManualCheckRateLimitService,
    ApiRateLimitGuard,
    { provide: APP_GUARD, useClass: ApiRateLimitGuard },
  ],
  exports: [ManualCheckRateLimitService],
})
export class SecurityModule {}
