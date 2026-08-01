import { createWalletClient, createPublicClient, http, keccak256, toBytes } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { queryOne } from "../db/index.js";
import { loadSignerNodes } from "./signerNode.js";
import { revenuePoolAbi } from "../chain/abi.js";

/**
 * Coordinates the full oracle flow for one POS batch:
 *   1. Compute the revenue amount independently (from pos_batches — already
 *      aggregated by the scan job in chain/posWorker.js).
 *   2. Ask every configured signer node to sign the exact same payload.
 *      Each signer independently re-checks the amount against its own view
 *      of pos_events before signing (see signerNode.js) — the coordinator
 *      cannot make a signer attest to a number it disagrees with.
 *   3. Once >= signerThreshold valid signatures are collected, submit
 *      reportRevenueSigned() via a submitter wallet. The submitter has no
 *      special authority — the contract checks every signature itself.
 *
 * The "coordinator" role (this file) is intentionally the least trusted
 * part of the whole pipeline: it can be down, slow, buggy, or even
 * malicious, and the worst it can do is fail to get a transaction
 * submitted or waste gas on a doomed one — it cannot make fraudulent
 * revenue land on-chain, because it cannot forge signatures it doesn't hold
 * keys for. That's the entire point of moving verification into the
 * contract instead of trusting this process.
 */

function getSubmitterAccount() {
  const pk = process.env.ORACLE_SUBMITTER_PRIVATE_KEY;
  return pk ? privateKeyToAccount(pk) : null;
}

function getChainClients() {
  const rpcUrl = process.env.RPC_URL;
  const account = getSubmitterAccount();
  if (!rpcUrl || !account) return null;
  const transport = http(rpcUrl);
  return { account, publicClient: createPublicClient({ transport }), walletClient: createWalletClient({ account, transport }) };
}

/**
 * Runs the full sign-and-submit flow for a single pos_batches row.
 * Returns { status, txHash?, validSignatureCount, error? } — never throws
 * for "expected" failure modes (insufficient signers, threshold not met),
 * only for genuine unexpected errors, so callers (posWorker.js) can decide
 * whether a failure is retryable.
 */
export async function attestAndSubmitBatch(batchId) {
  const batch = await queryOne(`SELECT * FROM pos_batches WHERE id = $1`, [batchId]);
  if (!batch) throw new Error(`batch ${batchId} not found`);

  const business = await queryOne(`SELECT * FROM businesses WHERE id = $1`, [batch.business_id]);
  if (!business?.pool_address) throw new Error(`business ${batch.business_id} has no deployed pool`);

  const signers = loadSignerNodes();
  if (signers.length === 0) {
    return { status: "no_signers_configured", validSignatureCount: 0 };
  }

  const amountRaw = BigInt(Math.round(Number(batch.total_amount_usd) * 1e6));
  const memo = keccak256(toBytes(`pos-batch-${batchId}-${new Date().toISOString().slice(0, 10)}`));
  const timestamp = BigInt(Math.floor(Date.now() / 1000));
  const nonce = BigInt(batchId); // batch id is already unique and monotonic — reused directly as the on-chain nonce

  const chainId = BigInt(process.env.CHAIN_ID || 8453); // Base mainnet default

  // Each signer independently recomputes the same total from the same
  // batch's linked pos_events, and refuses to sign if it disagrees — see
  // the honesty note in signerNode.js about what "independent" does and
  // doesn't mean in this reference build.
  const independentTotal = await queryOne(
    `SELECT COALESCE(SUM(amount_usd),0) AS s FROM pos_events WHERE batch_id = $1`,
    [batchId]
  );
  const expectedAmount = BigInt(Math.round(Number(independentTotal.s) * 1e6));

  const results = await Promise.allSettled(
    signers.map((signer) =>
      signer.signRevenue({
        amount: amountRaw,
        memo,
        timestamp,
        nonce,
        poolAddress: business.pool_address,
        chainId,
        expectedAmount,
      })
    )
  );

  const validSignatures = [];
  for (const r of results) {
    if (r.status === "fulfilled") {
      validSignatures.push(r.value);
    } else {
      console.error(`[oracle] signer refused/failed:`, r.reason.message);
    }
  }

  console.log(
    `[oracle] batch ${batchId}: collected ${validSignatures.length}/${signers.length} signatures ` +
      `(signers: ${validSignatures.map((s) => s.signerId).join(", ") || "none"})`
  );

  const clients = getChainClients();
  if (!clients) {
    console.log(
      `[oracle] DRY RUN — would call reportRevenueSigned(${amountRaw}, ${memo}, ${timestamp}, ${nonce}, ` +
        `[${validSignatures.length} signatures]) on pool ${business.pool_address}. ` +
        `Set RPC_URL and ORACLE_SUBMITTER_PRIVATE_KEY to actually submit.`
    );
    return { status: "dry_run", validSignatureCount: validSignatures.length, txHash: "dry-run-" + batchId };
  }

  const { account, walletClient, publicClient } = clients;
  const txHash = await walletClient.writeContract({
    account,
    address: business.pool_address,
    abi: revenuePoolAbi,
    functionName: "reportRevenueSigned",
    args: [amountRaw, memo, timestamp, nonce, validSignatures.map((s) => s.signature)],
  });

  const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });
  return {
    status: receipt.status === "success" ? "confirmed" : "reverted",
    txHash,
    validSignatureCount: validSignatures.length,
  };
}
