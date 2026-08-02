import { createWalletClient, createPublicClient, custom, parseUnits, keccak256, toBytes, decodeEventLog } from "viem";
import { revenuePoolAbi, b20StablecoinAbi, secondaryMarketAbi, cornerFiRegistryAbi } from "./abi.js";

/**
 * Every write in this file goes straight from the connected browser wallet
 * to the chain — there is no backend route behind invest/claim/reportRevenue
 * anymore (see backend/src/routes/businesses.js and portfolio.js, which
 * document their own removal). The backend's only remaining job for this
 * data is reading it back out via the chain indexer once the transaction
 * confirms. This is a real architecture change from the earlier build,
 * where investing/claiming had a backend fallback for demo purposes —
 * that fallback is gone, so none of this will work without RPC_URL pointed
 * at a real, funded Base network from the wallet's side.
 *
 * STABLE_TOKEN_ADDRESS below is a placeholder — the real deployed cUSD
 * address from running contracts/script/Deploy.s.sol needs to go here (or
 * be fetched from a config endpoint) before any of this can actually run
 * against a live chain.
 */
export const STABLE_TOKEN_ADDRESS = import.meta.env.VITE_STABLE_TOKEN_ADDRESS || "0x0000000000000000000000000000000000000000";
export const SECONDARY_MARKET_ADDRESS = import.meta.env.VITE_SECONDARY_MARKET_ADDRESS || "0x0000000000000000000000000000000000000000";
export const REGISTRY_ADDRESS = import.meta.env.VITE_REGISTRY_ADDRESS || "0x0000000000000000000000000000000000000000";
const STABLE_DECIMALS = 6; // matches Deploy.s.sol's cUSD and the corner-token decimals fix

function getClients() {
  if (!window.ethereum) throw new Error("No wallet found. Install Coinbase Wallet or MetaMask to continue.");
  const transport = custom(window.ethereum);
  return {
    walletClient: createWalletClient({ transport }),
    publicClient: createPublicClient({ transport }),
  };
}

/**
 * Invest in a corner: approve the stablecoin spend (if not already
 * sufficient), then call RevenuePool.invest(). Two wallet prompts unless a
 * prior approval already covers this amount — B20's ERC-2612 permit support
 * could collapse this to one prompt via signed approval instead of an
 * approve() transaction, which is a worthwhile follow-up but out of scope
 * for this pass.
 */
export async function investInPool({ poolAddress, amountUsd, account }) {
  const { walletClient, publicClient } = getClients();
  const amountRaw = parseUnits(amountUsd.toString(), STABLE_DECIMALS);

  const currentAllowance = await publicClient.readContract({
    address: STABLE_TOKEN_ADDRESS,
    abi: b20StablecoinAbi,
    functionName: "allowance",
    args: [account, poolAddress],
  });

  if (currentAllowance < amountRaw) {
    const approveTx = await walletClient.writeContract({
      account,
      address: STABLE_TOKEN_ADDRESS,
      abi: b20StablecoinAbi,
      functionName: "approve",
      args: [poolAddress, amountRaw],
    });
    await publicClient.waitForTransactionReceipt({ hash: approveTx });
  }

  const investTx = await walletClient.writeContract({
    account,
    address: poolAddress,
    abi: revenuePoolAbi,
    functionName: "invest",
    args: [amountRaw],
  });
  const receipt = await publicClient.waitForTransactionReceipt({ hash: investTx });
  return { txHash: investTx, status: receipt.status };
}

/** Claim accrued revenue share directly from the pool. */
export async function claimFromPool({ poolAddress, account }) {
  const { walletClient, publicClient } = getClients();
  const tx = await walletClient.writeContract({
    account,
    address: poolAddress,
    abi: revenuePoolAbi,
    functionName: "claim",
  });
  const receipt = await publicClient.waitForTransactionReceipt({ hash: tx });
  return { txHash: tx, status: receipt.status };
}

/**
 * Admin approves a pending business: mints its B20 Security token and
 * deploys its RevenuePool via CornerFiRegistry.onboardBusiness(), called
 * directly from the admin's connected wallet. Uses the registry's own
 * default caps unless the admin overrides them — see Admin.jsx.
 */
export async function onboardBusinessOnChain({ businessOwner, name, symbol, category, city, supplyCap, perInvestorCap, account }) {
  const { walletClient, publicClient } = getClients();
  const salt = keccak256(toBytes(`${symbol}-${Date.now()}`));

  const tx = await walletClient.writeContract({
    account,
    address: REGISTRY_ADDRESS,
    abi: cornerFiRegistryAbi,
    functionName: "onboardBusiness",
    args: [businessOwner, name, symbol, category, city, salt, supplyCap, perInvestorCap, []],
  });
  const receipt = await publicClient.waitForTransactionReceipt({ hash: tx });

  // Decode the BusinessOnboarded event to get the real deployed addresses —
  // no manual copy-paste needed, since the registry emits exactly this.
  let pool = null;
  let cornerToken = null;
  for (const log of receipt.logs) {
    if (log.address?.toLowerCase() !== REGISTRY_ADDRESS.toLowerCase()) continue;
    try {
      const decoded = decodeEventLog({ abi: cornerFiRegistryAbi, data: log.data, topics: log.topics });
      if (decoded.eventName === "BusinessOnboarded") {
        pool = decoded.args.pool;
        cornerToken = decoded.args.cornerToken;
        break;
      }
    } catch {
      // not the event we're looking for, keep scanning
    }
  }

  return { txHash: tx, status: receipt.status, pool, cornerToken };
}

/**
 * Admin registers a signer's address as authorized to attest revenue for a
 * given pool. Called once per signer during oracle setup — see Admin.jsx's
 * signer-management section.
 */
export async function addPoolSigner({ poolAddress, signerAddress, account }) {
  const { walletClient, publicClient } = getClients();
  const tx = await walletClient.writeContract({
    account,
    address: poolAddress,
    abi: revenuePoolAbi,
    functionName: "addSigner",
    args: [signerAddress],
  });
  const receipt = await publicClient.waitForTransactionReceipt({ hash: tx });
  return { txHash: tx, status: receipt.status };
}

export async function removePoolSigner({ poolAddress, signerAddress, account }) {
  const { walletClient, publicClient } = getClients();
  const tx = await walletClient.writeContract({
    account,
    address: poolAddress,
    abi: revenuePoolAbi,
    functionName: "removeSigner",
    args: [signerAddress],
  });
  const receipt = await publicClient.waitForTransactionReceipt({ hash: tx });
  return { txHash: tx, status: receipt.status };
}

/** Sets the M-of-N threshold — must be <= the current number of registered signers. */
export async function setPoolThreshold({ poolAddress, threshold, account }) {
  const { walletClient, publicClient } = getClients();
  const tx = await walletClient.writeContract({
    account,
    address: poolAddress,
    abi: revenuePoolAbi,
    functionName: "setThreshold",
    args: [BigInt(threshold)],
  });
  const receipt = await publicClient.waitForTransactionReceipt({ hash: tx });
  return { txHash: tx, status: receipt.status };
}

/**
 * One-way switch: permanently disables the emergencyReportRevenue()
 * break-glass path once the admin is confident the multi-signer oracle is
 * working correctly. Cannot be undone by any future admin.
 */
export async function disableLegacyReporting({ poolAddress, account }) {
  const { walletClient, publicClient } = getClients();
  const tx = await walletClient.writeContract({
    account,
    address: poolAddress,
    abi: revenuePoolAbi,
    functionName: "disableLegacyReporting",
  });
  const receipt = await publicClient.waitForTransactionReceipt({ hash: tx });
  return { txHash: tx, status: receipt.status };
}

/**
 * Admin sets (or disables, with feeRecipient = zero address) the platform's
 * cut of this pool's future revenue distributions. Hard-capped on-chain at
 * MAX_FEE_BPS (10%) regardless of what's requested — see RevenuePool's
 * setFeeConfig NatSpec. feeBpsValue is a plain number, e.g. 250 for 2.5%.
 */
export async function setPoolFeeConfig({ poolAddress, feeRecipient, feeBpsValue, account }) {
  const { walletClient, publicClient } = getClients();
  const tx = await walletClient.writeContract({
    account,
    address: poolAddress,
    abi: revenuePoolAbi,
    functionName: "setFeeConfig",
    args: [feeRecipient, BigInt(feeBpsValue)],
  });
  const receipt = await publicClient.waitForTransactionReceipt({ hash: tx });
  return { txHash: tx, status: receipt.status };
}

/** Same idea as setPoolFeeConfig, for the shared SecondaryMarket contract (owner-only, capped at 5%). */
export async function setMarketFeeConfig({ feeRecipient, feeBpsValue, account }) {
  const { walletClient, publicClient } = getClients();
  const tx = await walletClient.writeContract({
    account,
    address: SECONDARY_MARKET_ADDRESS,
    abi: secondaryMarketAbi,
    functionName: "setFeeConfig",
    args: [feeRecipient, BigInt(feeBpsValue)],
  });
  const receipt = await publicClient.waitForTransactionReceipt({ hash: tx });
  return { txHash: tx, status: receipt.status };
}

/**
 * List corner-token shares for sale on the secondary market. Two wallet
 * prompts: approve the corner token for the market contract's escrow pull,
 * then the actual list() call.
 */
export async function listForSale({ cornerTokenAddress, amount, pricePerShareUsd, account }) {
  const { walletClient, publicClient } = getClients();
  const amountRaw = parseUnits(amount.toString(), STABLE_DECIMALS);
  const priceRaw = parseUnits(pricePerShareUsd.toString(), STABLE_DECIMALS);

  const currentAllowance = await publicClient.readContract({
    address: cornerTokenAddress,
    abi: b20StablecoinAbi, // same approve/allowance shape as the stablecoin ABI
    functionName: "allowance",
    args: [account, SECONDARY_MARKET_ADDRESS],
  });
  if (currentAllowance < amountRaw) {
    const approveTx = await walletClient.writeContract({
      account,
      address: cornerTokenAddress,
      abi: b20StablecoinAbi,
      functionName: "approve",
      args: [SECONDARY_MARKET_ADDRESS, amountRaw],
    });
    await publicClient.waitForTransactionReceipt({ hash: approveTx });
  }

  const tx = await walletClient.writeContract({
    account,
    address: SECONDARY_MARKET_ADDRESS,
    abi: secondaryMarketAbi,
    functionName: "list",
    args: [cornerTokenAddress, STABLE_TOKEN_ADDRESS, amountRaw, priceRaw],
  });
  const receipt = await publicClient.waitForTransactionReceipt({ hash: tx });
  return { txHash: tx, status: receipt.status };
}

/**
 * Buy an open secondary-market listing. Requires the buyer to have already
 * approved the market contract for the total price in the stablecoin —
 * callers should check listing.amount * listing.pricePerShare and prompt an
 * approve() first if the allowance is insufficient (see MarketListing.jsx).
 */
export async function buyListing({ listingId, account }) {
  const { walletClient, publicClient } = getClients();

  const [, , stableToken, amount, pricePerShare] = await publicClient.readContract({
    address: SECONDARY_MARKET_ADDRESS,
    abi: secondaryMarketAbi,
    functionName: "listings",
    args: [listingId],
  });
  const totalPrice = (amount * pricePerShare) / 1_000_000n; // matches SecondaryMarket.PRICE_SCALE — see that contract's comment for why

  const currentAllowance = await publicClient.readContract({
    address: stableToken,
    abi: b20StablecoinAbi,
    functionName: "allowance",
    args: [account, SECONDARY_MARKET_ADDRESS],
  });
  if (currentAllowance < totalPrice) {
    const approveTx = await walletClient.writeContract({
      account,
      address: stableToken,
      abi: b20StablecoinAbi,
      functionName: "approve",
      args: [SECONDARY_MARKET_ADDRESS, totalPrice],
    });
    await publicClient.waitForTransactionReceipt({ hash: approveTx });
  }

  const tx = await walletClient.writeContract({
    account,
    address: SECONDARY_MARKET_ADDRESS,
    abi: secondaryMarketAbi,
    functionName: "buy",
    args: [listingId],
  });
  const receipt = await publicClient.waitForTransactionReceipt({ hash: tx });
  return { txHash: tx, status: receipt.status };
}

/** Cancel your own open listing. */
export async function cancelListing({ listingId, account }) {
  const { walletClient, publicClient } = getClients();
  const tx = await walletClient.writeContract({
    account,
    address: SECONDARY_MARKET_ADDRESS,
    abi: secondaryMarketAbi,
    functionName: "cancel",
    args: [listingId],
  });
  const receipt = await publicClient.waitForTransactionReceipt({ hash: tx });
  return { txHash: tx, status: receipt.status };
}
