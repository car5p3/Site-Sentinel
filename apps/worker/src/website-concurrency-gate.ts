import { Injectable, OnApplicationShutdown } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { randomUUID } from "node:crypto";
import Redis from "ioredis";

const compareAndExtend = "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('pexpire', KEYS[1], ARGV[2]) else return 0 end";
const compareAndDelete = "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end";

@Injectable()
export class WebsiteConcurrencyGate implements OnApplicationShutdown {
  private readonly redis: Redis;
  private readonly slots: number;
  private readonly waitMs: number;
  private readonly leaseMs: number;

  constructor(config: ConfigService) {
    this.redis = new Redis(config.getOrThrow<string>("REDIS_URL"), { maxRetriesPerRequest: null, enableReadyCheck: true });
    this.slots = positiveInteger(config.get<string>("PER_SITE_CONCURRENCY"), 1, 1, 20);
    this.waitMs = positiveInteger(config.get<string>("SITE_CONCURRENCY_WAIT_MS"), 15_000, 100, 120_000);
    this.leaseMs = positiveInteger(config.get<string>("SITE_CONCURRENCY_LEASE_MS"), 180_000, 30_000, 600_000);
  }

  async run<T>(websiteId: string, operation: () => Promise<T>): Promise<T> {
    const token = randomUUID();
    const expires = Date.now() + this.waitMs;
    let acquired: string | undefined;
    while (!acquired && Date.now() < expires) {
      for (let slot = 0; slot < this.slots; slot += 1) {
        const key = `sitesentinel:monitoring:website:${websiteId}:${slot}`;
        if (await this.redis.set(key, token, "PX", this.leaseMs, "NX") === "OK") { acquired = key; break; }
      }
      if (!acquired) await delay(100 + Math.floor(Math.random() * 100));
    }
    if (!acquired) throw new Error("SITE_CONCURRENCY_LIMIT: the website already has the maximum number of checks running.");
    const refresh = setInterval(() => { void this.redis.eval(compareAndExtend, 1, acquired!, token, this.leaseMs).catch(() => undefined); }, Math.floor(this.leaseMs / 3));
    refresh.unref?.();
    try { return await operation(); }
    finally {
      clearInterval(refresh);
      await this.redis.eval(compareAndDelete, 1, acquired, token).catch(() => 0);
    }
  }

  async onApplicationShutdown(): Promise<void> { await this.redis.quit(); }
}

function positiveInteger(value: string | undefined, fallback: number, minimum: number, maximum: number): number {
  const parsed = Number(value ?? fallback);
  return Number.isSafeInteger(parsed) && parsed >= minimum && parsed <= maximum ? parsed : fallback;
}

function delay(ms: number): Promise<void> { return new Promise((resolve) => setTimeout(resolve, ms)); }
