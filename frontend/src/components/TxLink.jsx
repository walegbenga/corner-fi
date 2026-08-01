const EXPLORER_BASE = import.meta.env.VITE_BLOCK_EXPLORER_URL || "https://basescan.org/tx/";

/**
 * Turns a tx hash into a real link to a block explorer. Renders nothing
 * useful for placeholder/dry-run hashes (e.g. "dry-run-12", "sim-abc") since
 * those aren't real on-chain transactions — showing a dead/wrong link would
 * be worse than showing no link, and would undercut the whole point of a
 * "proof" link being trustworthy.
 */
export default function TxLink({ txHash, children }) {
  const isRealTxHash = typeof txHash === "string" && /^0x[a-fA-F0-9]{64}$/.test(txHash);

  if (!isRealTxHash) {
    return <span className="opacity-40">{children ?? "no on-chain proof yet"}</span>;
  }

  return (
    <a
      href={`${EXPLORER_BASE}${txHash}`}
      target="_blank"
      rel="noopener noreferrer"
      className="underline decoration-dotted hover:decoration-solid"
    >
      {children ?? `${txHash.slice(0, 10)}…`}
    </a>
  );
}
