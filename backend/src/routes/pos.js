import { Router } from "express";
import express from "express";
import { z } from "zod";
import { queryOne } from "../db/index.js";
import { getProvider, supportedProviders } from "../chain/posProviders.js";
import { recordPosEvent } from "../chain/posWorker.js";
import { posWebhookLimiter } from "../middleware/rateLimit.js";
import { schemas } from "../lib/validate.js";

export const posRouter = Router();

posRouter.post(
  "/webhook/:businessId/:provider",
  posWebhookLimiter,
  express.raw({ type: "*/*", limit: "1mb" }),
  async (req, res) => {
    const { businessId, provider } = req.params;

    if (!z.string().uuid().safeParse(businessId).success) {
      return res.status(400).json({ error: "invalid_business_id" });
    }
    if (!supportedProviders().includes(provider)) {
      return res.status(400).json({ error: "unsupported_provider", supported: supportedProviders() });
    }

    try {
      const business = await queryOne(`SELECT id, webhook_secret FROM businesses WHERE id = $1`, [businessId]);
      if (!business) return res.status(404).json({ error: "not found" });
      if (!business.webhook_secret) {
        return res.status(412).json({
          error: "webhook_not_configured",
          message: "This business has no webhook secret yet — issue one via /api/admin/businesses/:id/webhook-secret first.",
        });
      }

      const adapter = getProvider(provider);
      const notificationUrl = `${req.protocol}://${req.get("host")}${req.originalUrl}`;
      const verified = adapter.verifySignature({
        rawBody: req.body, // Buffer, thanks to express.raw()
        headers: req.headers,
        notificationUrl,
        secret: business.webhook_secret,
      });

      if (!verified) {
        return res.status(401).json({ error: "invalid_signature" });
      }

      let payload;
      try {
        payload = JSON.parse(req.body.toString("utf8"));
      } catch {
        return res.status(400).json({ error: "invalid_json" });
      }

      const normalized = adapter.normalize(payload);
      if (!normalized) {
        // Not an error — plenty of webhook event types aren't "a completed
        // sale" (refunds, pending payments, order-created-but-not-paid,
        // etc.) and should just be acknowledged and ignored.
        return res.status(200).json({ ok: true, ignored: true });
      }

      const validation = schemas.posEventNormalized.safeParse(normalized);
      if (!validation.success) {
        // A provider adapter producing a malformed normalized shape (e.g.
        // negative or absurd amount) is a bug worth surfacing loudly rather
        // than silently writing garbage into pos_events — this would only
        // fire if posProviders.js's normalize() itself has a bug, not from
        // anything a POS system's payload alone could trigger.
        console.error("[pos webhook] normalized payload failed validation:", validation.error.issues);
        return res.status(500).json({ error: "normalization_error" });
      }

      const isNew = await recordPosEvent({
        businessId,
        provider,
        externalId: validation.data.externalId,
        amountUsd: validation.data.amountUsd,
        rawPayload: payload,
      });

      res.status(200).json({ ok: true, recorded: isNew, deduped: !isNew });
    } catch (err) {
      console.error("[pos webhook] error:", err.message);
      res.status(500).json({ error: "internal_error" });
    }
  }
);
