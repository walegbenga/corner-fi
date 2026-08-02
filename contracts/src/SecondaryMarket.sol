// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IB20Token} from "./IB20Factory.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

/// @title SecondaryMarket
/// @notice Simple escrow-based listing/fill order book letting holders exit
///         a corner-token position (or buy into one) without waiting on
///         revenue claims. One shared market contract across every business
///         on the platform, keyed by listing id.
/// @dev Deliberately NOT an AMM (no constant-product pool, no open liquidity
///      anyone can add to). An AMM would let anyone accumulate an arbitrary
///      amount of a corner token by just paying more, which works against
///      the whole point of RevenuePool's on-chain per-investor cap — a pool
///      is easy to cap at the mint step, much harder to cap once it's an
///      open market anyone can trade into. A discrete listing/fill model at
///      least keeps trades as distinct, observable transfers.
///
///      IMPORTANT CAVEAT, stated plainly rather than glossed over: this
///      contract does NOT re-check RevenuePool's perInvestorCap before
///      letting a buy() go through. It relies entirely on the corner
///      token's own native B20 policy gating (IB20Token.setPolicy) to
///      block a transfer that would push a buyer over their allowed
///      holdings. Whether B20's policy hook actually enforces a *balance*
///      cap on incoming transfers (as opposed to just an allow/deny list of
///      addresses) is a Base-precompile behavior this codebase can't verify
///      without live access to it — confirm against Base's B20 docs before
///      relying on this for real compliance enforcement. If it turns out
///      policy gating doesn't cover balance caps, a buyer could exceed the
///      per-investor cap by buying on the secondary market even though they
///      could never get there via RevenuePool.invest() directly. Treat this
///      as an open item, not a solved one.
contract SecondaryMarket is ReentrancyGuard, Ownable {
    error ZeroAmount();
    error NotSeller();
    error ListingNotOpen();
    error InsufficientAllowance();
    error FeeTooHigh();

    enum Status {
        Open,
        Filled,
        Cancelled
    }

    struct Listing {
        address seller;
        address cornerToken;
        address stableToken;
        uint256 amount;         // in the corner token's smallest unit
        uint256 pricePerShare;  // price for one WHOLE corner token, in the
                                 // stablecoin's smallest unit — e.g. $2.00
                                 // per share, with both tokens at 6 decimals,
                                 // is pricePerShare = 2_000000. This used to
                                 // be documented (and computed) as "price per
                                 // 1 raw unit," which silently made every
                                 // trade's totalPrice ~1e6x too large — see
                                 // PRICE_SCALE below for the fix.
        Status status;
    }

    // Both the corner token and stablecoin run 6 decimals platform-wide
    // (see CornerFiRegistry.sol's decimals-match comment and
    // Deploy.s.sol's cUSD decimals) — this constant converts "amount in
    // raw units × price per whole token" into "total price in raw units"
    // without that 1e6 scaling error. If either token's decimals ever
    // diverge from 6, this needs to become a per-listing value instead of
    // a single constant.
    uint256 public constant PRICE_SCALE = 1e6;

    mapping(uint256 => Listing) public listings;
    uint256 public nextListingId = 1;

    // Platform monetization: a cut of every trade, taken from the buyer's
    // payment before the remainder reaches the seller — same "off by
    // default, capped, explicit admin action to enable" posture as
    // RevenuePool's fee (see setFeeConfig there for the full rationale).
    // Capped lower than the revenue fee (5% vs 10%) since a trading fee is
    // a more standard, more scrutinized number in any marketplace context.
    address public feeRecipient;
    uint256 public feeBps; // out of 10_000
    uint256 public constant MAX_FEE_BPS = 500; // 5% hard ceiling

    event Listed(
        uint256 indexed listingId,
        address indexed seller,
        address indexed cornerToken,
        uint256 amount,
        uint256 pricePerShare
    );
    event Filled(uint256 indexed listingId, address indexed buyer, uint256 amount, uint256 totalPaid, uint256 feeTaken, address feeRecipient);
    event Cancelled(uint256 indexed listingId);
    event FeeConfigUpdated(address feeRecipient, uint256 feeBps);

    constructor(address initialOwner) Ownable(initialOwner) {}

    /// @notice Admin sets the platform's cut of future trades. Capped at
    ///         MAX_FEE_BPS regardless of what's requested. feeRecipient ==
    ///         address(0) disables the fee entirely, same convention as
    ///         RevenuePool.setFeeConfig().
    function setFeeConfig(address _feeRecipient, uint256 _feeBps) external onlyOwner {
        if (_feeBps > MAX_FEE_BPS) revert FeeTooHigh();
        feeRecipient = _feeRecipient;
        feeBps = _feeBps;
        emit FeeConfigUpdated(_feeRecipient, _feeBps);
    }

    /// @notice List corner-token shares for sale. Pulls the tokens into this
    ///         contract's escrow immediately (via transferFrom — the seller
    ///         must approve this contract first) so a listing can never be
    ///         filled against tokens the seller no longer actually holds.
    function list(address cornerToken, address stableToken, uint256 amount, uint256 pricePerShare)
        external
        nonReentrant
        returns (uint256 listingId)
    {
        if (amount == 0 || pricePerShare == 0) revert ZeroAmount();

        bool ok = IB20Token(cornerToken).transferFrom(msg.sender, address(this), amount);
        require(ok, "escrow transfer failed");

        listingId = nextListingId++;
        listings[listingId] = Listing({
            seller: msg.sender,
            cornerToken: cornerToken,
            stableToken: stableToken,
            amount: amount,
            pricePerShare: pricePerShare,
            status: Status.Open
        });

        emit Listed(listingId, msg.sender, cornerToken, amount, pricePerShare);
    }

    /// @notice Buy an entire listing outright (no partial fills in v1 — keeps
    ///         accounting simple; partial fills are a reasonable follow-up).
    ///         Buyer must have approved this contract for the total price in
    ///         the listing's stableToken before calling — total approval
    ///         needed is the full listing price; the fee (if any) comes out
    ///         of that same amount, it isn't charged on top.
    function buy(uint256 listingId) external nonReentrant {
        Listing storage listing = listings[listingId];
        if (listing.status != Status.Open) revert ListingNotOpen();

        uint256 totalPrice = (listing.amount * listing.pricePerShare) / PRICE_SCALE;
        uint256 fee = (feeRecipient != address(0) && feeBps > 0) ? (totalPrice * feeBps) / 10_000 : 0;
        uint256 sellerProceeds = totalPrice - fee;

        // Paid directly seller <- buyer (and fee <- buyer if applicable),
        // not routed through this contract — the contract never custodies
        // stablecoin, only ever the escrowed corner-token shares between
        // list() and buy()/cancel().
        bool paidSeller = IB20Token(listing.stableToken).transferFrom(msg.sender, listing.seller, sellerProceeds);
        require(paidSeller, "payment failed");

        if (fee > 0) {
            bool paidFee = IB20Token(listing.stableToken).transferFrom(msg.sender, feeRecipient, fee);
            require(paidFee, "fee payment failed");
        }

        listing.status = Status.Filled;
        bool delivered = IB20Token(listing.cornerToken).transfer(msg.sender, listing.amount);
        require(delivered, "delivery failed");

        emit Filled(listingId, msg.sender, listing.amount, totalPrice, fee, fee > 0 ? feeRecipient : address(0));
    }

    /// @notice Seller reclaims escrowed tokens for a listing that hasn't filled.
    function cancel(uint256 listingId) external nonReentrant {
        Listing storage listing = listings[listingId];
        if (listing.seller != msg.sender) revert NotSeller();
        if (listing.status != Status.Open) revert ListingNotOpen();

        listing.status = Status.Cancelled;
        bool returned = IB20Token(listing.cornerToken).transfer(listing.seller, listing.amount);
        require(returned, "return transfer failed");

        emit Cancelled(listingId);
    }
}
