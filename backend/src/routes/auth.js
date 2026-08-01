import { Router } from "express";
import { SiweMessage, generateNonce } from "siwe";
import jwt from "jsonwebtoken";
import { query, queryOne } from "../db/index.js";

export const authRouter = Router();

const JWT_SECRET = process.env.JWT_SECRET || "dev-only-secret-change-me";
const SESSION_COOKIE = "cc_session";
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7;

authRouter.get("/nonce", async (req, res, next) => {
  try {
    const nonce = generateNonce();
    await query(`INSERT INTO siwe_nonces (nonce) VALUES ($1)`, [nonce]);
    res.json({ nonce });
  } catch (err) {
    next(err);
  }
});

authRouter.post("/verify", async (req, res, next) => {
  try {
    const { message, signature } = req.body;
    if (!message || !signature) {
      return res.status(400).json({ error: "missing message or signature" });
    }

    const siweMessage = new SiweMessage(message);
    const nonceRow = await queryOne(`SELECT nonce FROM siwe_nonces WHERE nonce = $1`, [siweMessage.nonce]);
    if (!nonceRow) {
      return res.status(422).json({ error: "unknown or expired nonce" });
    }

    const result = await siweMessage.verify({ signature });
    if (!result.success) {
      return res.status(401).json({ error: "signature verification failed" });
    }

    await query(`DELETE FROM siwe_nonces WHERE nonce = $1`, [siweMessage.nonce]);

    const token = jwt.sign({ wallet: siweMessage.address.toLowerCase() }, JWT_SECRET, {
      expiresIn: SESSION_TTL_SECONDS,
    });

    res.cookie(SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      maxAge: SESSION_TTL_SECONDS * 1000,
    });

    res.json({ ok: true, wallet: siweMessage.address.toLowerCase() });
  } catch (err) {
    res.status(401).json({ error: "verification error", message: err.message });
  }
});

authRouter.post("/logout", (req, res) => {
  res.clearCookie(SESSION_COOKIE);
  res.json({ ok: true });
});

authRouter.get("/session", (req, res) => {
  const token = req.cookies?.[SESSION_COOKIE];
  if (!token) return res.json({ wallet: null });
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    res.json({ wallet: payload.wallet });
  } catch {
    res.json({ wallet: null });
  }
});

export const SESSION_COOKIE_NAME = SESSION_COOKIE;
export const AUTH_JWT_SECRET = JWT_SECRET;
