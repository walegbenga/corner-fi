import rateLimit from "express-rate-limit";
import { RedisStore } from "rate-limit-redis";
import Redis from "ioredis";

/**
 * Redis-backed rate limiting. This replaces the earlier in-memory limiter.
 * The in-memory version worked for exactly one backend process — each
 * instance tracked its own counters, so the moment you run more than one
 * (multiple dynos, a rolling deploy with old+new process briefly both live,
 * etc.) an attacker effectively gets a fresh limit per instance. A shared
 * Redis store means every instance enforces the same counters, so the limit
 * is actually a limit regardless of how many processes are serving traffic.
 *
 * Also just more correct operationally: counters survive a process restart
 * instead of resetting, and you can inspect/clear them independently of the
 * API process (redis-cli KEYS 'rl:*') if you ever need to during an incident.
 */
const redis = new Redis(process.env.REDIS_URL || "redis://localhost:6379");

redis.on("error", (err) => {
  console.error("[redis] connection error:", err.message);
});

function makeLimiter({ windowMs, limit, message, prefix }) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    message,
    store: new RedisStore({
      sendCommand: (...args) => redis.call(...args),
      prefix: `rl:${prefix}:`,
    }),
  });
}

export const readLimiter = makeLimiter({
  windowMs: 15 * 60 * 1000,
  limit: 300,
  prefix: "read",
  message: { error: "rate_limited", message: "Too many requests. Try again shortly." },
});

export const authLimiter = makeLimiter({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  prefix: "auth",
  message: { error: "rate_limited", message: "Too many auth attempts. Try again shortly." },
});

export const writeLimiter = makeLimiter({
  windowMs: 15 * 60 * 1000,
  limit: 40,
  prefix: "write",
  message: { error: "rate_limited", message: "Too many write requests. Try again shortly." },
});

export const adminLimiter = makeLimiter({
  windowMs: 15 * 60 * 1000,
  limit: 120,
  prefix: "admin",
  message: { error: "rate_limited", message: "Too many admin requests. Try again shortly." },
});

export const posWebhookLimiter = makeLimiter({
  windowMs: 60 * 1000,
  limit: 120, // POS webhooks can burst during rushes — allow more, per-minute not per-15min
  prefix: "pos",
  message: { error: "rate_limited", message: "Too many webhook events. Try again shortly." },
});
