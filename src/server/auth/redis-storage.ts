import type Redis from "ioredis";

/**
 * Better Auth secondary storage over Redis.
 *
 * Rate limits need atomic increments and one-use links need getAndDelete.
 * Make both required here so a missing method fails at compile time.
 */
export interface SecondaryStorage {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttl?: number): Promise<void>;
  delete(key: string): Promise<void>;
  getAndDelete(key: string): Promise<string | null>;
  increment(key: string, ttl?: number): Promise<number>;
}

export function redisSecondaryStorage(redis: Redis): SecondaryStorage {
  return {
    async get(key) {
      return redis.get(key);
    },

    async set(key, value, ttl) {
      // ttl is seconds in Better Auth's contract, matching SETEX.
      if (ttl && ttl > 0) await redis.setex(key, ttl, value);
      else await redis.set(key, value);
    },

    async delete(key) {
      await redis.del(key);
    },

    /**
     * Single-use tokens: read and consume atomically. Two callers racing on the
     * same magic link must not both succeed, so this is GETDEL rather than a
     * GET followed by a DEL.
     */
    async getAndDelete(key) {
      return redis.getdel(key);
    },

    /**
     * Rate limiting. INCR creates the key at 1 when absent; the expiry is set
     * only on that first increment, so a sustained caller cannot keep pushing
     * the window forward and never be limited.
     */
    async increment(key, ttl) {
      const count = await redis.incr(key);
      if (count === 1 && ttl && ttl > 0) await redis.expire(key, ttl);
      return count;
    },
  };
}
