import { z } from "zod";

/**
 * Centralized input validation. Before this, write routes only checked
 * "is this field present" — no length limits, no format constraints, no
 * bounds on numeric fields. That's a real gap: an unbounded `tagline` field
 * could store megabytes of text, `investorCapUsd` could be negative or
 * absurdly large, `symbol` could contain anything at all despite the UI
 * only ever sending short uppercase tickers. None of this was SQL-injectable
 * (parameterized queries throughout) or directly XSS-exploitable (React
 * escapes render output), but "not exploitable today" isn't the same as
 * "validated" — a future non-React consumer of this API, or a future code
 * path that renders this data differently, would inherit whatever garbage
 * got stored. Validating at the write boundary is cheap insurance.
 */

const ETH_ADDRESS = /^0x[a-fA-F0-9]{40}$/;
const CATEGORIES = ["coffee", "food-truck", "gym", "bar", "barbershop", "other"];
const US_STATE = /^[A-Z]{2}$/;
const TICKER_SYMBOL = /^[A-Z0-9]{2,8}$/;

export const schemas = {
  businessApply: z.object({
    name: z.string().trim().min(2).max(80),
    symbol: z
      .string()
      .trim()
      .toUpperCase()
      .regex(TICKER_SYMBOL, "symbol must be 2-8 uppercase letters/numbers"),
    category: z.enum(CATEGORIES),
    city: z.string().trim().min(1).max(60),
    state: z.string().trim().toUpperCase().regex(US_STATE, "state must be a 2-letter US state code"),
    tagline: z.string().trim().max(140).optional().default(""),
    perk: z.string().trim().max(140).optional().default(""),
    investorCapUsd: z.coerce.number().int().min(100).max(1_000_000).optional().default(5000),
  }),

  adminApprove: z.object({
    cornerToken: z.string().regex(ETH_ADDRESS, "cornerToken must be a valid address").nullable().optional(),
    poolAddress: z.string().regex(ETH_ADDRESS, "poolAddress must be a valid address").nullable().optional(),
  }),

  adminSetCap: z.object({
    investorCapUsd: z.coerce.number().int().min(100).max(1_000_000),
  }),

  businessListQuery: z.object({
    category: z.enum(CATEGORIES).optional(),
    city: z.string().trim().max(60).optional(),
    q: z.string().trim().max(80).optional(),
  }),

  marketListQuery: z.object({
    businessId: z.string().uuid().optional(),
    status: z.enum(["open", "filled", "cancelled"]).optional(),
  }),

  posEventNormalized: z.object({
    externalId: z.string().min(1).max(200),
    amountUsd: z.coerce.number().positive().max(1_000_000),
  }),
};

/**
 * Express middleware factory: validates req.body against a zod schema,
 * replaces req.body with the parsed-and-coerced result (so downstream
 * handlers get clean typed values — e.g. investorCapUsd arrives as an
 * actual number, not whatever the client sent), and returns a structured
 * 422 on failure instead of letting a malformed request reach a query.
 */
export function validateBody(schema) {
  return (req, res, next) => {
    const result = schema.safeParse(req.body);
    if (!result.success) {
      return res.status(422).json({
        error: "validation_failed",
        issues: result.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
      });
    }
    req.body = result.data;
    next();
  };
}

/** Same as validateBody but for req.query (used by GET routes with filters). */
export function validateQuery(schema) {
  return (req, res, next) => {
    const result = schema.safeParse(req.query);
    if (!result.success) {
      return res.status(422).json({
        error: "validation_failed",
        issues: result.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
      });
    }
    req.query = result.data;
    next();
  };
}
