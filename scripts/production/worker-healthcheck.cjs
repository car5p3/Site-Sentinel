const Redis = require("ioredis");

const redisUrl = process.env.REDIS_URL;
const configuredWorkerId = process.env.WORKER_ID;
if (!redisUrl || !configuredWorkerId) process.exit(1);

const client = new Redis(redisUrl, {
  lazyConnect: true,
  enableOfflineQueue: false,
  maxRetriesPerRequest: 1,
  connectTimeout: 1500,
  commandTimeout: 2500,
  retryStrategy: () => null,
});

async function main() {
  await client.connect();
  let cursor = "0";
  do {
    const [nextCursor, keys] = await client.scan(cursor, "MATCH", "sitesentinel:worker:heartbeat:*", "COUNT", 100);
    cursor = nextCursor;
    if (!keys.length) continue;
    const values = await client.mget(...keys);
    const healthy = values.some((value) => {
      if (!value) return false;
      try {
        const heartbeat = JSON.parse(value);
        const age = Date.now() - Date.parse(heartbeat.heartbeatAt);
        return typeof heartbeat.workerId === "string"
          && heartbeat.workerId.startsWith(`${configuredWorkerId}:`)
          && Array.isArray(heartbeat.queues)
          && Number.isFinite(age)
          && age >= 0
          && age < 35_000;
      } catch {
        return false;
      }
    });
    if (healthy) return true;
  } while (cursor !== "0");
  return false;
}

const timeout = setTimeout(() => {
  client.disconnect();
  process.exit(1);
}, 4000);

main()
  .then((healthy) => {
    clearTimeout(timeout);
    client.disconnect();
    process.exit(healthy ? 0 : 1);
  })
  .catch(() => {
    clearTimeout(timeout);
    client.disconnect();
    process.exit(1);
  });
