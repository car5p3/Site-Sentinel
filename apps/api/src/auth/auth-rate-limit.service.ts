import { createHash } from "node:crypto";
import { HttpException, Injectable, ServiceUnavailableException } from "@nestjs/common";
import { AUTH_RATE_WINDOW_MS } from "./auth.constants";
import { RedisService } from "../redis/redis.service";

@Injectable()
export class AuthRateLimitService {
  constructor(private readonly redis: RedisService) {}

  async assertLoginAllowed(ip: string, email: string): Promise<void> {
    await this.assertAllowed("login", ip, email, 30, 5);
  }

  async assertPasswordResetAllowed(ip: string, email: string): Promise<void> {
    await this.assertAllowed("password-reset", ip, email, 10, 3);
  }

  async assertTokenResetAllowed(ip: string, tokenHash: string): Promise<void> {
    await this.assertAllowed("password-complete", ip, tokenHash, 20, 5);
  }

  async assertEmailChangeRequestAllowed(ip: string, email: string): Promise<void> {
    await this.assertAllowed("email-change-request", ip, email, 10, 3);
  }

  async assertEmailChangeVerificationAllowed(ip: string, tokenHash: string): Promise<void> {
    await this.assertAllowed("email-change-complete", ip, tokenHash, 20, 5);
  }

  async clearAccountLoginAttempts(email: string): Promise<void> {
    await this.redis.delete(this.key("login", "account", email));
  }

  private async assertAllowed(
    action: string,
    ip: string,
    identity: string,
    ipLimit: number,
    identityLimit: number,
  ): Promise<void> {
    let result: { allowed: boolean; retryAfterMilliseconds: number };
    try {
      result = await this.redis.consumeCounters({
        keys: [this.key(action, "ip", ip), this.key(action, "account", identity)],
        windowMilliseconds: AUTH_RATE_WINDOW_MS,
        firstLimit: ipLimit,
        secondLimit: identityLimit,
      });
    } catch {
      throw new ServiceUnavailableException("Authentication is temporarily unavailable. Please try again shortly.");
    }
    if (!result.allowed) {
      throw new HttpException(
        {
          statusCode: 429,
          message: "Too many attempts. Please wait before trying again.",
          retryAfterSeconds: Math.max(1, Math.ceil(result.retryAfterMilliseconds / 1000)),
        },
        429,
      );
    }
  }

  private key(action: string, scope: "ip" | "account", value: string): string {
    const digest = createHash("sha256").update(value, "utf8").digest("hex");
    return `sitesentinel:auth:${action}:${scope}:${digest}`;
  }
}
