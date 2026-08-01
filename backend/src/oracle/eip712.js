/**
 * Shared EIP-712 domain/type definition for revenue attestation, matching
 * RevenuePool.sol exactly (domain name "CornerFiRevenuePool", version "1",
 * struct "RevenueReport(uint256 amount,bytes32 memo,uint256 timestamp,uint256 nonce)").
 *
 * This lives in one place so every signer node signs byte-for-byte the same
 * thing the contract will verify — a mismatch here (wrong domain name,
 * wrong field order, wrong type) would make every signature silently fail
 * on-chain while looking completely valid off-chain. See oracle/README.md
 * for the verification test that confirmed this matches the contract.
 */
export function revenueDomain(poolAddress, chainId) {
  return {
    name: "CornerFiRevenuePool",
    version: "1",
    chainId,
    verifyingContract: poolAddress,
  };
}

export const revenueTypes = {
  RevenueReport: [
    { name: "amount", type: "uint256" },
    { name: "memo", type: "bytes32" },
    { name: "timestamp", type: "uint256" },
    { name: "nonce", type: "uint256" },
  ],
};

export function revenueMessage({ amount, memo, timestamp, nonce }) {
  return { amount, memo, timestamp, nonce };
}
