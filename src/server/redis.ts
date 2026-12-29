import Redis from "ioredis";

/** Shared by the session store and the health check. */
let client: Redis | undefined;

export function createRedis(url: string): Redis {
  client ??= new Redis(url, {
    maxRetriesPerRequest: 3,
    lazyConnect: false,
  });
  return client;
}

export async function pingRedis(redis: Redis): Promise<boolean> {
  return (await redis.ping()) === "PONG";
}

export async function closeRedis(): Promise<void> {
  await client?.quit();
  client = undefined;
}
