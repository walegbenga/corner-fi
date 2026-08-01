// Event-only ABI slice matching contracts/src/SecondaryMarket.sol.
export const secondaryMarketAbi = [
  {
    type: "event",
    name: "Listed",
    inputs: [
      { name: "listingId", type: "uint256", indexed: true },
      { name: "seller", type: "address", indexed: true },
      { name: "cornerToken", type: "address", indexed: true },
      { name: "amount", type: "uint256", indexed: false },
      { name: "pricePerShare", type: "uint256", indexed: false },
    ],
  },
  {
    type: "event",
    name: "Filled",
    inputs: [
      { name: "listingId", type: "uint256", indexed: true },
      { name: "buyer", type: "address", indexed: true },
      { name: "amount", type: "uint256", indexed: false },
      { name: "totalPaid", type: "uint256", indexed: false },
      { name: "feeTaken", type: "uint256", indexed: false },
      { name: "feeRecipient", type: "address", indexed: false },
    ],
  },
  {
    type: "event",
    name: "Cancelled",
    inputs: [{ name: "listingId", type: "uint256", indexed: true }],
  },
];
