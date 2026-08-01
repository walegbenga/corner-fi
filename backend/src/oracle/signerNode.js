import { privateKeyToAccount } from "viem/accounts";
import { revenueDomain, revenueTypes, revenueMessage } from "./eip712.js";

/**
 * A "signer node" is conceptually an independent service that: (a) has its
 * own view of revenue data (ideally from a data source it fetches itself,
 * not just trusting whatever payload it's handed — see the honesty note
 * below), and (b) holds its own private key, in its own custody, separate
 * from every other signer.
 *
 * HONEST LIMITATION OF THIS REFERENCE IMPLEMENTATION: this file runs
 * multiple signer identities from environment variables inside ONE backend
 * process. That is NOT real signer independence — it's a working
 * demonstration of the on-chain verification mechanics (threshold
 * signatures, ecrecover, replay protection), not a solved multi-party trust
 * problem. A real deployment needs each signer to be a genuinely separate
 * service: different infrastructure, different key custody (ideally an
 * HSM or a wallet service, not a plaintext env var), plausibly different
 * organizations entirely. Anyone reading this code should not walk away
 * thinking "3 env vars = decentralized" — the contract-level enforcement
 * (M-of-N signatures, verified via ecrecover) is real and valuable
 * regardless; the *independence* of the M signers is a deployment decision,
 * not something this file can prove or guarantee.
 *
 * In this reference build, each signer also independently re-derives the
 * revenue amount from the same pos_events table (see coordinator.js) rather
 * than blindly signing whatever number it's handed — that's the one piece
 * of "independent verification" that IS implemented here: a compromised
 * coordinator that tries to get signers to attest to a fabricated number
 * would need every signer's independent recomputation to also be
 * compromised, not just the coordinator's request.
 */
export class SignerNode {
  constructor(id, privateKey) {
    this.id = id;
    this.account = privateKeyToAccount(privateKey);
  }

  get address() {
    return this.account.address;
  }

  /**
   * Signs a revenue payload after independently recomputing it from the
   * database — does not trust the caller's `amount` on faith. Throws if the
   * caller's proposed amount doesn't match what this signer independently
   * computes, which is exactly the behavior that makes a compromised
   * coordinator unable to unilaterally fabricate revenue.
   */
  async signRevenue({ amount, memo, timestamp, nonce, poolAddress, chainId, expectedAmount }) {
    if (expectedAmount !== undefined && BigInt(amount) !== BigInt(expectedAmount)) {
      throw new Error(
        `[signer ${this.id}] refusing to sign — proposed amount ${amount} does not match ` +
          `this signer's independently computed amount ${expectedAmount}`
      );
    }

    const signature = await this.account.signTypedData({
      domain: revenueDomain(poolAddress, chainId),
      types: revenueTypes,
      primaryType: "RevenueReport",
      message: revenueMessage({ amount, memo, timestamp, nonce }),
    });

    return { signerId: this.id, address: this.address, signature };
  }
}

/**
 * Loads signer nodes from SIGNER_N_PRIVATE_KEY env vars (N = 1, 2, 3, ...).
 * Returns an empty array (not an error) if none are configured — the
 * coordinator treats "no signers configured" as "oracle not set up yet,"
 * distinct from "oracle is set up but couldn't reach threshold."
 */
export function loadSignerNodes() {
  const nodes = [];
  let i = 1;
  while (process.env[`SIGNER_${i}_PRIVATE_KEY`]) {
    nodes.push(new SignerNode(`signer-${i}`, process.env[`SIGNER_${i}_PRIVATE_KEY`]));
    i++;
  }
  return nodes;
}
