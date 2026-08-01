import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import { trendingRouter } from "./routes/trending.js";
import { businessesRouter } from "./routes/businesses.js";
import { adminRouter } from "./routes/admin.js";
import { portfolioRouter } from "./routes/portfolio.js";
import { authRouter } from "./routes/auth.js";
import { posRouter } from "./routes/pos.js";
import { marketRouter } from "./routes/market.js";
import { analyticsRouter } from "./routes/analytics.js";
import { startIndexer } from "./chain/indexer.js";
import { startPosWorker } from "./chain/posWorker.js";
import { scheduleRecurringScan } from "./chain/queue.js";
import { readLimiter, authLimiter, adminLimiter } from "./middleware/rateLimit.js";
import { initSchema } from "./db/index.js";

const app = express();
app.use(cors({ origin: process.env.FRONTEND_ORIGIN || "http://localhost:5173", credentials: true }));
app.use(cookieParser());

// POS webhooks need the raw request body for signature verification (see
// routes/pos.js), so they're mounted BEFORE the app-wide express.json() —
// otherwise the body would already be parsed/re-serialized by the time the
// webhook route sees it, breaking every provider's signature check.
app.use("/api/pos", posRouter);

app.use(express.json());
app.use(readLimiter);

app.get("/api/health", (req, res) => res.json({ ok: true, service: "cornerfi-backend" }));

app.use("/api/auth", authLimiter, authRouter);
app.use("/api/trending", trendingRouter);
app.use("/api/businesses", businessesRouter);
app.use("/api/admin", adminLimiter, adminRouter);
app.use("/api/portfolio", portfolioRouter);
app.use("/api/market", marketRouter);
app.use("/api/analytics", analyticsRouter);

// Centralized async error handler — every route above calls next(err) on
// failure rather than leaking a raw stack trace to the client.
app.use((err, req, res, next) => {
  console.error("[api error]", err);
  res.status(500).json({ error: "internal_error", message: "Something went wrong." });
});

const PORT = process.env.PORT || 4000;

initSchema()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`CornerFi API listening on :${PORT}`);
      startIndexer();
      startPosWorker();
      scheduleRecurringScan().catch((err) => console.error("Failed to schedule POS scan job:", err.message));
    });
  })
  .catch((err) => {
    console.error("Failed to initialize database schema:", err);
    process.exit(1);
  });
