import { Queue } from "bullmq";
import IORedis from "ioredis";

/**
 * BullMQ requires its own Redis connection with maxRetriesPerRequest: null
 * (it manages retries itself via blocking commands) — can't reuse the same
 * ioredis instance the rate limiter uses, which expects normal request
 * timeouts. Two connections to the same Redis, different client configs.
 */
export const queueConnection = new IORedis(process.env.REDIS_URL || "redis://localhost:6379", {
  maxRetriesPerRequest: null,
});

/**
 * Single queue, two job types:
 *   - "scan": runs on a repeatable schedule, finds businesses with
 *     unbatched POS events, creates the pos_batches row for each, and
 *     enqueues a "submit" job per batch. This step is NOT retried by BullMQ
 *     (it's idempotent bookkeeping, not a chain call) — see posWorker.js.
 *   - "submit": takes a batchId and actually calls reportRevenue() on-chain.
 *     THIS is the job that benefits from BullMQ retry/backoff — an RPC
 *     hiccup, a gas spike, a nonce collision are all things worth retrying
 *     a few times with backoff before giving up, rather than the old
 *     behavior of "log an error and wait for the next 15-minute tick."
 */
export const posQueue = new Queue("pos-batch", { connection: queueConnection });

export async function scheduleRecurringScan() {
  await posQueue.add(
    "scan",
    {},
    {
      repeat: { every: 15 * 60 * 1000 }, // every 15 minutes
      jobId: "pos-batch-scan-recurring", // fixed id so re-deploying doesn't stack duplicate repeatables
    }
  );
}
