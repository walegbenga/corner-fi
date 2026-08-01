import { query, initSchema } from "./index.js";
import { randomUUID, randomBytes } from "node:crypto";

// randomUUID() only yields 32 hex characters (after stripping dashes) — a
// real address needs 40. This bug shipped for a while: seeded pool/token
// addresses were silently truncated to 34 chars total, which looked fine
// until something (the oracle coordinator, in this case) actually tried to
// use them as real addresses with viem, which correctly rejects anything
// that isn't exactly 20 bytes.
function fakeAddress() {
  return "0x" + randomBytes(20).toString("hex");
}

const businesses = [
  { name: "Hyperfine Coffee", symbol: "HYPE", category: "coffee", city: "Austin", state: "TX",
    tagline: "Third-wave espresso, first-wave hustle.", perk: "Free drink for every 100 $HYPE held.", investor_cap_usd: 5000 },
  { name: "Loud Tacos", symbol: "LOUD", category: "food-truck", city: "Los Angeles", state: "CA",
    tagline: "Street tacos, on-chain streaks.", perk: "10% off for holders, free taco at a 30-day streak.", investor_cap_usd: 2500 },
  { name: "Ironclad Gym", symbol: "IRON", category: "gym", city: "Miami", state: "FL",
    tagline: "Degen gains, actual gains.", perk: "1 free month at 500 $IRON.", investor_cap_usd: 10000 },
  { name: "The Rusty Anchor", symbol: "RUST", category: "bar", city: "Portland", state: "OR",
    tagline: "Your local, now liquid.", perk: "House tab credit weekly for top holders.", investor_cap_usd: 5000 },
  { name: "Fade Kingdom Barbershop", symbol: "FADE", category: "barbershop", city: "Brooklyn", state: "NY",
    tagline: "The chair with a chart.", perk: "Skip-the-line + free lineup monthly.", investor_cap_usd: 3000 },
];

async function seed() {
  await initSchema();

  for (const b of businesses) {
    const id = randomUUID();
    await query(
      `INSERT INTO businesses (id, name, symbol, category, city, state, owner_wallet, corner_token, pool_address, status, tagline, perk, investor_cap_usd)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'approved',$10,$11,$12)`,
      [
        id, b.name, b.symbol, b.category, b.city, b.state,
        fakeAddress(),
        fakeAddress(),
        fakeAddress(),
        b.tagline, b.perk, b.investor_cap_usd,
      ]
    );

    for (let d = 13; d >= 0; d--) {
      const base = { coffee: 900, "food-truck": 1400, gym: 2600, bar: 2100, barbershop: 700 }[b.category] ?? 800;
      const amount = Math.round(base * (0.7 + Math.random() * 0.6));
      await query(
        `INSERT INTO receipts (business_id, amount_usd, memo, tx_hash, reported_at) VALUES ($1,$2,$3,$4, now() - ($5 || ' days')::interval)`,
        [id, amount, `daily-sales-${d}`, "0xseed" + d, d]
      );
    }

    const investorCount = 4 + Math.floor(Math.random() * 6);
    for (let i = 0; i < investorCount; i++) {
      const amt = [25, 50, 100, 250, 500][Math.floor(Math.random() * 5)];
      const daysAgo = Math.floor(Math.random() * 13);
      await query(
        `INSERT INTO investments (business_id, investor_wallet, amount_usd, shares, tx_hash, created_at)
         VALUES ($1,$2,$3,$4,$5, now() - ($6 || ' days')::interval)`,
        [id, "0xinvestor" + i + b.symbol, amt, amt, "0xseedinv" + i, daysAgo]
      );
    }
  }

  console.log(`Seeded ${businesses.length} businesses with receipts + investments.`);
  process.exit(0);
}

seed().catch((err) => {
  console.error("seed failed:", err);
  process.exit(1);
});
