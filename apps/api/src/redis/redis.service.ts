import { Injectable, Logger, OnModuleDestroy } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import Redis from "ioredis";

@Injectable()
export class RedisService implements OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name);
  private readonly client: Redis;
  private connecting?: Promise<void>;

  constructor(config: ConfigService) {
    this.client = new Redis(config.getOrThrow<string>("REDIS_URL"), {
      lazyConnect: true,
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
      connectTimeout: 3000,
      retryStrategy: (attempt) => (attempt > 2 ? null : Math.min(attempt * 250, 750)),
      connectionName: "sitesentinel-api",
    });
    this.client.on("error", (error: Error) => this.logger.warn(`Redis operation failed: ${error.name}`));
  }

  async ping(): Promise<string> {
    await this.ensureConnected();
    return this.client.ping();
  }

  async consumeCounters(input: {
    keys: [string, string];
    windowMilliseconds: number;
    firstLimit: number;
    secondLimit: number;
  }): Promise<{ allowed: boolean; retryAfterMilliseconds: number }> {
    await this.ensureConnected();
    const result = (await this.client.eval(
      `local first = redis.call('INCR', KEYS[1])
       if first == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
       local second = redis.call('INCR', KEYS[2])
       if second == 1 then redis.call('PEXPIRE', KEYS[2], ARGV[1]) end
       local ttl1 = redis.call('PTTL', KEYS[1])
       local ttl2 = redis.call('PTTL', KEYS[2])
       if first > tonumber(ARGV[2]) or second > tonumber(ARGV[3]) then
         return {0, math.max(ttl1, ttl2)}
       end
       return {1, 0}`,
      2,
      input.keys[0],
      input.keys[1],
      String(input.windowMilliseconds),
      String(input.firstLimit),
      String(input.secondLimit),
    )) as [number, number];

    return { allowed: result[0] === 1, retryAfterMilliseconds: Math.max(0, result[1]) };
  }

  async consumeCounter(input: {
    key: string;
    windowMilliseconds: number;
    limit: number;
  }): Promise<{ allowed: boolean; retryAfterMilliseconds: number }> {
    await this.ensureConnected();
    const result = (await this.client.eval(
      `local count = redis.call('INCR', KEYS[1])
       if count == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
       local ttl = redis.call('PTTL', KEYS[1])
       if count > tonumber(ARGV[2]) then return {0, ttl} end
       return {1, 0}`,
      1,
      input.key,
      String(input.windowMilliseconds),
      String(input.limit),
    )) as [number, number];
    return { allowed: result[0] === 1, retryAfterMilliseconds: Math.max(0, result[1]) };
  }

  async delete(key: string): Promise<void> {
    await this.ensureConnected();
    await this.client.del(key);
  }

  async workerHeartbeats(): Promise<Array<{ workerId: string; heartbeatAt: string; queues: string[] }>> {
    await this.ensureConnected();
    const keys: string[] = [];
    let cursor = "0";
    do {
      const [next, found] = await this.client.scan(cursor, "MATCH", "sitesentinel:worker:heartbeat:*", "COUNT", 100);
      cursor = next;
      keys.push(...found);
    } while (cursor !== "0");
    if (!keys.length) return [];
    const values = await this.client.mget(...keys);
    const workers: Array<{ workerId: string; heartbeatAt: string; queues: string[] }> = [];
    for (const value of values) {
      if (!value) continue;
      try {
        const parsed = JSON.parse(value) as { workerId?: unknown; heartbeatAt?: unknown; queues?: unknown };
        if (typeof parsed.workerId !== "string" || typeof parsed.heartbeatAt !== "string" || !Array.isArray(parsed.queues) || !parsed.queues.every((queue) => typeof queue === "string")) continue;
        const heartbeatTime = Date.parse(parsed.heartbeatAt);
        if (!Number.isFinite(heartbeatTime) || Date.now() - heartbeatTime > 35_000 || heartbeatTime > Date.now() + 5_000) continue;
        workers.push({ workerId: parsed.workerId, heartbeatAt: parsed.heartbeatAt, queues: parsed.queues });
      } catch { /* Ignore malformed or expired worker state. */ }
    }
    return workers.sort((left, right) => left.workerId.localeCompare(right.workerId));
  }

  async onModuleDestroy(): Promise<void> {
    if (this.client.status === "ready") await this.client.quit();
    else this.client.disconnect();
  }

  private async ensureConnected(): Promise<void> {
    if (this.client.status === "ready") return;
    if (!this.connecting) {
      this.connecting = this.client.connect().finally(() => {
        this.connecting = undefined;
      });
    }
    await this.connecting;
  }
}
