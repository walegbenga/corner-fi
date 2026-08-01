import crypto from "node:crypto";

/**
 * Per-provider webhook handling. Two responsibilities per provider:
 *   1. verifySignature — confirm the webhook actually came from the provider
 *   2. normalize — extract { externalId, amountUsd } from their payload shape
 *
 * IMPORTANT — these are implemented against each provider's *publicly
 * documented* webhook scheme as of this build, but webhook payload shapes
 * and signature schemes do shift over time and I don't have a live
 * Square/Toast developer account to test against in this environment.
 * Before going live: create a real sandbox account with the provider, send
 * a test webhook, and confirm the signature check passes and normalize()
 * extracts the right fields from an actual payload — don't trust this
 * blind. Treat this file as "structurally correct, needs a real handshake
 * test" rather than "done."
 */

/**
 * Square webhooks (Payments API): signature is
 *   base64(HMAC-SHA256(signatureKey, notificationUrl + rawRequestBody))
 * sent in the `x-square-hmacsha256-signature` header. Square signs over the
 * exact bytes received, which is why the webhook route must capture the raw
 * body before JSON parsing — see routes/pos.js's express.raw() usage.
 */
function verifySquareSignature({ rawBody, headers, notificationUrl, secret }) {
  const signature = headers["x-square-hmacsha256-signature"];
  if (!signature) return false;
  const hmac = crypto.createHmac("sha256", secret);
  hmac.update(notificationUrl + rawBody.toString("utf8"));
  const expected = hmac.digest("base64");
  // Timing-safe comparison, and guard against length mismatch throwing.
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function normalizeSquare(payload) {
  // Square "payment.updated" event shape (Payments API v2). Only completed
  // payments should count as revenue — pending/failed payments are ignored.
  const payment = payload?.data?.object?.payment;
  if (!payment || payment.status !== "COMPLETED") return null;
  return {
    externalId: payment.id,
    amountUsd: (payment.amount_money?.amount ?? 0) / 100, // Square amounts are in cents
  };
}

/**
 * Toast webhooks: HMAC-SHA256 signature in `Toast-Signature` header, over
 * the raw body, using a per-restaurant webhook secret issued in the Toast
 * dev portal. (Toast's exact header name/casing has varied across API
 * versions — confirm against the specific webhook subscription type used,
 * e.g. orders vs payments, before relying on this.)
 */
function verifyToastSignature({ rawBody, headers, secret }) {
  const signature = headers["toast-signature"];
  if (!signature) return false;
  const hmac = crypto.createHmac("sha256", secret);
  hmac.update(rawBody);
  const expected = hmac.digest("hex");
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function normalizeToast(payload) {
  const check = payload?.order?.checks?.[0];
  if (!check || check.paymentStatus !== "CLOSED") return null;
  return {
    externalId: payload?.order?.guid,
    amountUsd: (check.totalAmount ?? 0), // Toast totals are already in dollars, unlike Square's cents
  };
}

const PROVIDERS = {
  square: { verifySignature: verifySquareSignature, normalize: normalizeSquare },
  toast: { verifySignature: verifyToastSignature, normalize: normalizeToast },
};

export function getProvider(name) {
  const p = PROVIDERS[name];
  if (!p) throw new Error(`Unknown POS provider: ${name}`);
  return p;
}

export function supportedProviders() {
  return Object.keys(PROVIDERS);
}
