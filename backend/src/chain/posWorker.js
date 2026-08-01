import { Worker } from "bullmq";
import { query, queryOne, withTransaction } from "../db/index.js";
import { posQueue, queueConnection } from "./queue.js";
import { attestAndSubmitBatch } from "../oracle/coordinator.js";
import { loadSignerNodes } from "../oracle/signerNode.js";

/**
 * Records a single normalized POS event (called directly from the webhook
 * route, not a queue job — signature verification + dedup insert is cheap
 * and needs to return a fast HTTP response to the POS provider).
 */
export async function recordPosEvent({ businessId, provider, externalId, amountUsd, rawPayload }) {
  const result = await query(
    `INSERT INTO pos_events (business_id, provider, external_id, amount_usd, raw_payload)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (provider, external_id) DO NOTHING
     RETURNING id`,
    [businessId, provider, externalId, amountUsd, JSON.stringify(rawPayload)]
  );
  return result.length > 0;
}

/** "scan" job: bookkeeping only — create batch rows, enqueue one "submit" job per batch. Not retried. */
async function handleScan() {
  const businessIds = (
    await query(`SELECT DISTINCT business_id FROM pos_events WHERE batch_id IS NULL`)
  ).map((r) => r.business_id);

  for (const businessId of businessIds) {
    const business = await queryOne(`SELECT id, pool_address FROM businesses WHERE id = $1`, [businessId]);
    if (!business?.pool_address) continue;

    const unbatched = await query(
      `SELECT id, amount_usd FROM pos_events WHERE business_id = $1 AND batch_id IS NULL`,
      [businessId]
    );
    if (unbatched.length === 0) continue;

    const totalAmountUsd = unbatched.reduce((s, e) => s + Number(e.amount_usd), 0);

    const batch = await withTransaction(async (client) => {
      const batchRow = (
        await client.query(
          `INSERT INTO pos_batches (business_id, total_amount_usd, event_count, status)
           VALUES ($1, $2, $3, 'pending') RETURNING id`,
          [businessId, totalAmountUsd, unbatched.length]
        )
      ).rows[0];
      await client.query(`UPDATE pos_events SET batch_id = $1 WHERE id = ANY($2::bigint[])`, [
        batchRow.id,
        unbatched.map((e) => e.id),
      ]);
      return batchRow;
    });

    // Enqueue the actual on-chain attestation+submission as its own
    // retryable job, so one business's failing transaction can't block
    // another's, and a transient RPC/signer failure gets retried with
    // backoff instead of waiting a full 15 minutes for the next scan tick.
    await posQueue.add(
      "submit",
      { batchId: batch.id },
      {
        attempts: 5,
        backoff: { type: "exponential", delay: 10000 },
        jobId: `submit-batch-${batch.id}`,
      }
    );
  }
}

/**
 * "submit" job: runs the full oracle flow (collect signer attestations,
 * submit reportRevenueSigned) via oracle/coordinator.js — this file no
 * longer talks to a single relayer key directly. See coordinator.js and
 * signerNode.js for the actual multi-signer logic and its honest caveats.
 */
async function handleSubmit(job) {
  const { batchId } = job.data;
  const batch = await queryOne(`SELECT * FROM pos_batches WHERE id = $1`, [batchId]);
  if (!batch) return;
  if (batch.status === "confirmed") return;

  const result = await attestAndSubmitBatch(batchId);

  if (result.status === "no_signers_configured") {
    // Not a transient failure — retrying won't help until SIGNER_N_PRIVATE_KEY
    // env vars are actually set. Mark it distinctly rather than "failed" so
    // the admin's pos-status view can tell "oracle isn't set up yet" apart
    // from "oracle tried and failed."
    await query(`UPDATE pos_batches SET status = 'awaiting_oracle_setup' WHERE id = $1`, [batchId]);
    return;
  }

  if (result.status === "dry_run") {
    await query(`UPDATE pos_batches SET status = 'confirmed', tx_hash = $1 WHERE id = $2`, [result.txHash, batchId]);
    return;
  }

  await query(`UPDATE pos_batches SET status = $1, tx_hash = $2 WHERE id = $3`, [
    result.status === "confirmed" ? "confirmed" : "failed",
    result.txHash,
    batchId,
  ]);

  if (result.status !== "confirmed") {
    throw new Error(`reportRevenueSigned reverted (tx ${result.txHash})`);
  }
}

let worker = null;

export function startPosWorker() {
  if (worker) return;
  worker = new Worker(
    "pos-batch",
    async (job) => {
      if (job.name === "scan") return handleScan();
      if (job.name === "submit") return handleSubmit(job);
    },
    { connection: queueConnection, concurrency: 5 }
  );

  worker.on("failed", async (job, err) => {
    console.error(`[pos-worker] job ${job.id} (${job.name}) failed:`, err.message);
    if (job.name === "submit" && job.attemptsMade >= job.opts.attempts) {
      await query(`UPDATE pos_batches SET status = 'failed', error_message = $1 WHERE id = $2`, [
        err.message,
        job.data.batchId,
      ]).catch(() => {});
    }
  });

  const signerCount = loadSignerNodes().length;
  const mode = signerCount > 0 ? `oracle mode, ${signerCount} signer(s) configured` : "no signers configured — batches will wait for oracle setup";
  console.log(`[pos-worker] started, concurrency 5, ${mode}, backing off 10s/20s/40s/80s/160s on failure`);
}

export function stopPosWorker() {
  return worker?.close();
}
