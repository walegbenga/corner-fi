/**
 * Makes the multi-signer oracle visible. Before this, a user had no way to
 * tell "this revenue was independently verified by 3 signers" from "someone
 * typed a number in" — the verification machinery existed entirely in the
 * contract and was invisible in the product. This is the whole point of
 * building it: trust that isn't visible doesn't do anything for the person
 * deciding whether to invest $50.
 */
export default function VerificationBadge({ verification, oracleConfig }) {
  if (!verification) {
    return (
      <span className="font-mono text-[10px] uppercase bg-[var(--mustard)]/20 border border-[var(--mustard)] text-[var(--ink)] px-1.5 py-0.5">
        Legacy path — not oracle-verified
      </span>
    );
  }

  const { validSignatureCount } = verification;
  const threshold = oracleConfig?.signerThreshold;

  return (
    <span
      className="font-mono text-[10px] uppercase bg-[var(--cash)]/15 border border-[var(--cash)] text-[var(--cash)] px-1.5 py-0.5"
      title={verification.signers?.length ? `Signed by: ${verification.signers.join(", ")}` : undefined}
    >
      ✓ Verified {validSignatureCount}{threshold ? `/${threshold}` : ""} signers
    </span>
  );
}
