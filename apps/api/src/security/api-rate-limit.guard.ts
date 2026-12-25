import { createHash } from "node:crypto";
import { CanActivate, ExecutionContext, HttpException, Injectable, ServiceUnavailableException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { Request, Response } from "express";
import { RedisService } from "../redis/redis.service";

@Injectable()
export class ApiRateLimitGuard implements CanActivate {
  private readonly limit: number;
  private readonly windowMilliseconds: number;

  constructor(private readonly redis: RedisService, config: ConfigService) {
    this.limit = config.get<number>("API_RATE_LIMIT_REQUESTS", 600);
    this.windowMilliseconds = config.get<number>("API_RATE_LIMIT_WINDOW_MS", 60_000);
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    if (request.method === "OPTIONS" || request.path === "/api/v1/health" || request.path === "/api/v1/health/ready") return true;
    const identity = createHash("sha256").update(request.ip || "unknown-client", "utf8").digest("hex");
    let result: { allowed: boolean; retryAfterMilliseconds: number };
    try {
      result = await this.redis.consumeCounter({
        key: `sitesentinel:api-rate:${identity}`,
        windowMilliseconds: this.windowMilliseconds,
        limit: this.limit,
      });
    } catch {
      throw new ServiceUnavailableException("The API is temporarily unavailable. Please try again shortly.");
    }
    if (!result.allowed) {
      const seconds = Math.max(1, Math.ceil(result.retryAfterMilliseconds / 1000));
      context.switchToHttp().getResponse<Response>().setHeader("Retry-After", String(seconds));
      throw new HttpException("Too many requests. Please wait before trying again.", 429);
    }
    return true;
  }
}
