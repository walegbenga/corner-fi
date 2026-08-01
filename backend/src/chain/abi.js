// Full RevenuePool ABI (functions + events), matching contracts/src/RevenuePool.sol.
// Kept in sync manually for this reference build — in a larger project this
// would be generated from Foundry build artifacts instead of hand-written.
export const revenuePoolAbi = [
  // --- events (used by chain/indexer.js) ---
  {
    type: "event",
    name: "Invested",
    inputs: [
      { name: "investor", type: "address", indexed: true },
      { name: "stableIn", type: "uint256", indexed: false },
      { name: "sharesOut", type: "uint256", indexed: false },
    ],
  },
  {
    type: "event",
    name: "RevenueReported",
    inputs: [
      { name: "amount", type: "uint256", indexed: false },
      { name: "memo", type: "bytes32", indexed: false },
      { name: "timestamp", type: "uint256", indexed: false },
    ],
  },
  {
    type: "event",
    name: "RevenueClaimed",
    inputs: [
      { name: "investor", type: "address", indexed: true },
      { name: "amount", type: "uint256", indexed: false },
    ],
  },

  // --- functions (used by chain/posRelayer.js and the frontend's direct
  // wallet-signed contract calls — see frontend/src/lib/contracts.js) ---
  {
    type: "function",
    name: "invest",
    stateMutability: "nonpayable",
    inputs: [{ name: "stableAmount", type: "uint256" }],
    outputs: [],
  },
  {
    type: "function",
    name: "reportRevenueSigned",
    stateMutability: "nonpayable",
    inputs: [
      { name: "amount", type: "uint256" },
      { name: "memo", type: "bytes32" },
      { name: "timestamp", type: "uint256" },
      { name: "nonce", type: "uint256" },
      { name: "signatures", type: "bytes[]" },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "emergencyReportRevenue",
    stateMutability: "nonpayable",
    inputs: [
      { name: "amount", type: "uint256" },
      { name: "memo", type: "bytes32" },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "addSigner",
    stateMutability: "nonpayable",
    inputs: [{ name: "signer", type: "address" }],
    outputs: [],
  },
  {
    type: "function",
    name: "removeSigner",
    stateMutability: "nonpayable",
    inputs: [{ name: "signer", type: "address" }],
    outputs: [],
  },
  {
    type: "function",
    name: "setThreshold",
    stateMutability: "nonpayable",
    inputs: [{ name: "_threshold", type: "uint256" }],
    outputs: [],
  },
  {
    type: "function",
    name: "signerThreshold",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "signerCount",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "setFeeConfig",
    stateMutability: "nonpayable",
    inputs: [
      { name: "_feeRecipient", type: "address" },
      { name: "_feeBps", type: "uint256" },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "feeRecipient",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "address" }],
  },
  {
    type: "function",
    name: "feeBps",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "totalPlatformFeesCollected",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "event",
    name: "PlatformFeeCollected",
    inputs: [
      { name: "nonce", type: "uint256", indexed: true },
      { name: "amount", type: "uint256", indexed: false },
      { name: "feeRecipient", type: "address", indexed: true },
    ],
  },
  {
    type: "event",
    name: "FeeConfigUpdated",
    inputs: [
      { name: "feeRecipient", type: "address", indexed: false },
      { name: "feeBps", type: "uint256", indexed: false },
    ],
  },
  {
    type: "event",
    name: "ThresholdUpdated",
    inputs: [
      { name: "threshold", type: "uint256", indexed: false },
      { name: "totalSigners", type: "uint256", indexed: false },
    ],
  },
  {
    type: "event",
    name: "RevenueVerified",
    inputs: [
      { name: "nonce", type: "uint256", indexed: true },
      { name: "payloadHash", type: "bytes32", indexed: false },
      { name: "validSignatureCount", type: "uint256", indexed: false },
      { name: "amount", type: "uint256", indexed: false },
      { name: "memo", type: "bytes32", indexed: false },
      { name: "attestedAt", type: "uint256", indexed: false },
    ],
  },
  {
    type: "event",
    name: "SignerApprovedRevenue",
    inputs: [
      { name: "nonce", type: "uint256", indexed: true },
      { name: "signer", type: "address", indexed: true },
    ],
  },
  {
    type: "function",
    name: "claim",
    stateMutability: "nonpayable",
    inputs: [],
    outputs: [],
  },
  {
    type: "function",
    name: "setCaps",
    stateMutability: "nonpayable",
    inputs: [
      { name: "_supplyCap", type: "uint256" },
      { name: "_perInvestorCap", type: "uint256" },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "setPaused",
    stateMutability: "nonpayable",
    inputs: [{ name: "_paused", type: "bool" }],
    outputs: [],
  },
  {
    type: "function",
    name: "pending",
    stateMutability: "view",
    inputs: [{ name: "", type: "address" }],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "shares",
    stateMutability: "view",
    inputs: [{ name: "", type: "address" }],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "supplyCap",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "perInvestorCap",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "totalShares",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint256" }],
  },
];

// Minimal ERC-20-shaped ABI for the B20 stablecoin — approve + permit, used
// by the frontend before calling invest() (see contracts.js).
export const b20StablecoinAbi = [
  {
    type: "function",
    name: "approve",
    stateMutability: "nonpayable",
    inputs: [
      { name: "spender", type: "address" },
      { name: "amount", type: "uint256" },
    ],
    outputs: [{ name: "", type: "bool" }],
  },
  {
    type: "function",
    name: "allowance",
    stateMutability: "view",
    inputs: [
      { name: "owner", type: "address" },
      { name: "spender", type: "address" },
    ],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "balanceOf",
    stateMutability: "view",
    inputs: [{ name: "account", type: "address" }],
    outputs: [{ name: "", type: "uint256" }],
  },
];
