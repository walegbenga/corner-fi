import jwt from "jsonwebtoken";
import { AUTH_JWT_SECRET, SESSION_COOKIE_NAME } from "../routes/auth.js";

/** Attaches req.wallet if a valid session cookie is present; does not reject if absent. */
export function readSession(req, res, next) {
  const token = req.cookies?.[SESSION_COOKIE_NAME];
  if (token) {
    try {
      req.wallet = jwt.verify(token, AUTH_JWT_SECRET).wallet;
    } catch {
      req.wallet = null;
    }
  }
  next();
}

/** Rejects unless a valid session is present. */
export function requireSession(req, res, next) {
  if (!req.wallet) {
    return res.status(401).json({ error: "not authenticated", message: "Sign in with your wallet first." });
  }
  next();
}

/**
 * Rejects unless the session wallet matches the given field (checked against
 * body first, then params). This is what stops wallet A from acting — or
 * reading portfolio data — on behalf of wallet B.
 */
export function requireSelf(field) {
  return (req, res, next) => {
    const claimed = (req.body?.[field] ?? req.params?.[field] ?? "").toLowerCase();
    if (!req.wallet || req.wallet !== claimed) {
      return res.status(403).json({
        error: "wallet_mismatch",
        message: "This action must be signed by the wallet it's performed on behalf of.",
      });
    }
    next();
  };
}
