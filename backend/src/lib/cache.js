import Redis from "ioredis";

/**
 * Separate Redis connection from both the rate limiter's and BullMQ's — kept
 * distinct so each concern (rate limiting, job queue, response caching) has
 * its own client with its own reasonable defaults, rather than one shared
 * client trying to satisfy three different consumers' expectations.
 */
const redis = new Redis(process.env.REDIS_URL || "redis://localhost:6379");
redis.on("error", (err) => console.error("[cache] redis error:", err.message));

export async function getCache(key) {
  try {
    const raw = await redis.get(key);
    return raw ? JSON.parse(raw) : null;
  } catch (err) {
    console.error("[cache] get failed:", err.message);
    return null; // cache failure should degrade to "compute it fresh," never crash the request
  }
}

export async function setCache(key, value, ttlSeconds) {
  try {
    await redis.set(key, JSON.stringify(value), "EX", ttlSeconds);
  } catch (err) {
    console.error("[cache] set failed:", err.message);
  }
}

export async function invalidateCache(key) {
  try {
    await redis.del(key);
  } catch (err) {
    console.error("[cache] invalidate failed:", err.message);
  }
}
