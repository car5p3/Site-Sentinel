import { createHash } from "node:crypto";
import { HttpException, Injectable, ServiceUnavailableException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { RedisService } from "../redis/redis.service";

@Injectable()
export class ManualCheckRateLimitService {
  private readonly limit: number;
  private readonly windowMilliseconds: number;

  constructor(private readonly redis: RedisService, config: ConfigService) {
    this.limit = config.get<number>("MANUAL_CHECK_MAX_PER_WINDOW", 5);
    this.windowMilliseconds = config.get<number>("MANUAL_CHECK_WINDOW_MS", 60_000);
  }

  async assertAllowed(userId: string, operation: string): Promise<void> {
    const identity = createHash("sha256").update(`${userId}:${operation}`, "utf8").digest("hex");
    let result: { allowed: boolean; retryAfterMilliseconds: number };
    try {
      result = await this.redis.consumeCounter({
        key: `sitesentinel:manual-check:${identity}`,
        windowMilliseconds: this.windowMilliseconds,
        limit: this.limit,
      });
    } catch {
      throw new ServiceUnavailableException("Manual monitoring checks are temporarily unavailable. Please try again shortly.");
    }
    if (!result.allowed) {
      throw new HttpException({
        statusCode: 429,
        message: "Too many manual monitoring requests. Please wait before trying again.",
        retryAfterSeconds: Math.max(1, Math.ceil(result.retryAfterMilliseconds / 1000)),
      }, 429);
    }
  }
}
