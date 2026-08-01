// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IB20Token} from "./IB20Factory.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";

/// @title RevenuePool
/// @notice One pool per business ("corner"). Investors deposit a B20 Stablecoin
///         to buy the business's B20 Security token (its "corner coin"). Revenue
///         is reported through a multi-signer oracle scheme (see reportRevenueSigned)
///         rather than trusted from a single backend — see the contract-level
///         NatSpec below for the full rationale.
/// @dev Deliberately simple pull-based accounting (like a dividend/rewards pool)
///      so gas stays low enough for genuinely small, frequent payouts — the thing
///      B20's native precompile execution makes economical in the first place.
///      Inherits OpenZeppelin's ReentrancyGuard as defense in depth on top of the
///      checks-effects-interactions ordering already used in invest/claim/reportRevenue
///      — belt and suspenders, not a replacement for the ordering itself.
///
/// REVENUE ORACLE MODEL — why this exists and what it does and doesn't solve:
///
/// Earlier versions of this contract trusted a single `reporter` address to
/// call reportRevenue() with whatever number it liked — that address was a
/// backend-controlled hot wallet, meaning the backend was a single point of
/// truth for every dollar of revenue this pool ever paid out against. That's
/// the core trust gap a revenue-share protocol can't really afford.
///
/// This version replaces that with `reportRevenueSigned()`: instead of one
/// address's say-so, revenue is only accepted when a threshold (M-of-N) of
/// independently-held signing keys have each produced a valid EIP-712
/// signature over the exact same (amount, memo, timestamp, nonce) payload.
/// The contract verifies every signature itself via ecrecover — it does not
/// trust whoever submits the transaction (the submitter only pays gas and
/// funds the stablecoin transfer; submitting a transaction with insufficient
/// or invalid signatures simply reverts, submitter privilege buys nothing).
///
/// What this genuinely fixes: no single compromised or malicious key can put
/// fake revenue on-chain. What it does NOT fix by itself, stated plainly:
/// the signers still have to be actually independent — different custody,
/// different infrastructure, ideally different organizations — for the
/// threshold to mean anything. If one operator holds all N keys on one
/// server, "3-of-5 signers" is theater; it's still one trust root wearing
/// five hats. The reference oracle implementation in this repo
/// (backend/src/oracle/) runs multiple signer identities from one backend
/// process for demonstration purposes and says so explicitly — achieving
/// real signer independence is an infrastructure/organizational decision
/// this codebase can enable but can't make for you.
contract RevenuePool is ReentrancyGuard, EIP712 {
    error NotBusinessOwner();
    error NotAdmin();
    error PoolPaused();
    error ZeroAmount();
    error InsufficientShares();
    error InvestorNotAllowed();
    error SupplyCapExceeded();
    error InvestorCapExceeded();
    error CapBelowCurrentSupply();
    error NonceAlreadyUsed();
    error PayloadStale();
    error PayloadFuture();
    error InsufficientValidSignatures();
    error SignerAlreadyAuthorized();
    error SignerNotAuthorized();
    error ThresholdTooHigh();
    error ThresholdZero();
    error LegacyReportingDisabled();
    error FeeTooHigh();

    event Invested(address indexed investor, uint256 stableIn, uint256 sharesOut);
    event Divested(address indexed investor, uint256 sharesIn, uint256 stableOut);
    event RevenueReported(uint256 amount, bytes32 memo, uint256 timestamp);
    event RevenueClaimed(address indexed investor, uint256 amount);
    event StatusChanged(bool paused);
    event CapsUpdated(uint256 supplyCap, uint256 perInvestorCap);
    event SignerAdded(address indexed signer);
    event SignerRemoved(address indexed signer);
    event ThresholdUpdated(uint256 threshold, uint256 totalSigners);
    event SignerApprovedRevenue(uint256 indexed nonce, address indexed signer);
    event RevenueVerified(uint256 indexed nonce, bytes32 payloadHash, uint256 validSignatureCount, uint256 amount, bytes32 memo, uint256 attestedAt);
    event LegacyReportingDisabledPermanently();
    event FeeConfigUpdated(address feeRecipient, uint256 feeBps);
    event PlatformFeeCollected(uint256 indexed nonce, uint256 amount, address indexed feeRecipient);

    address public immutable admin;          // CornerFi platform admin (multisig in prod)
    address public immutable businessOwner;  // Business's wallet
    address public immutable cornerToken;    // B20 Security token representing this business
    address public immutable stableToken;    // B20 Stablecoin used for deposits/payouts
    string public businessName;
    string public category;                  // "coffee", "food-truck", "gym", "bar", "barbershop"...
    string public city;

    bool public paused;
    uint256 public totalShares;
    uint256 public totalRevenueReported;   // gross — includes any platform fee taken
    uint256 public totalRevenueClaimed;
    uint256 public totalPlatformFeesCollected;

    // Platform monetization: an optional cut of every revenue distribution,
    // taken before the remainder is split pro-rata to investors. Off by
    // default (feeRecipient == address(0) means zero fee regardless of
    // feeBps) — turning this on is a deliberate admin action, not a silent
    // default a business or investor would discover after the fact. Hard-
    // capped at 10% so no admin key, compromised or not, can set a fee that
    // effectively expropriates investors.
    address public feeRecipient;
    uint256 public feeBps; // out of 10_000 (e.g. 250 = 2.5%)
    uint256 public constant MAX_FEE_BPS = 1000; // 10% hard ceiling

    // On-chain enforced caps — set at pool creation, adjustable only by admin,
    // and only ever tightened-or-loosened within invest()'s own checks (never
    // bypassable from the backend, unlike the old backend-only cap check).
    // This mirrors the B20 token's own policy gating (see IB20Factory
    // policyInitCalls in CornerFiRegistry) so the limit is enforced twice:
    // once by the native B20 token's policy hooks, once here as defense in depth.
    uint256 public supplyCap;       // 0 = uncapped (not recommended; registry sets a real value by default)
    uint256 public perInvestorCap;  // 0 = uncapped

    // --- Revenue oracle: multi-signer attestation state ---
    bytes32 private constant REVENUE_TYPEHASH =
        keccak256("RevenueReport(uint256 amount,bytes32 memo,uint256 timestamp,uint256 nonce)");

    mapping(address => bool) public isAuthorizedSigner;
    address[] public signerList; // enumerable for off-chain tooling / the admin UI
    uint256 public signerThreshold; // M — minimum valid unique signatures required
    mapping(uint256 => bool) public usedNonces; // replay protection, also doubles as an on-chain audit log of every accepted nonce

    // A signed payload older than this is rejected — bounds how long a
    // captured signature set could theoretically be replayed-in-spirit
    // (the nonce check already prevents literal replay; this additionally
    // stops a batch of signatures being held back and submitted much later
    // against a materially different pool state).
    uint256 public constant MAX_PAYLOAD_STALENESS = 1 days;
    // Small forward tolerance for clock skew between signer nodes and the
    // submitting node — not an invitation to pre-sign future data.
    uint256 public constant MAX_PAYLOAD_FUTURE_SKEW = 5 minutes;

    // Break-glass path only. True multi-signer oracle reporting is the
    // intended production path; this legacy single-reporter function exists
    // for operational recovery (e.g. oracle infrastructure is down and a
    // business needs a manual correction) and is gated to admin, not the
    // business or an arbitrary reporter key. Admin can permanently disable
    // it once oracle infrastructure is proven out — see disableLegacyReporting().
    bool public legacyReportingDisabled;

    // Reward-per-share accounting (scaled by 1e18), standard staking-pool pattern.
    uint256 public accRevenuePerShare;
    mapping(address => uint256) public shares;
    mapping(address => uint256) public rewardDebt;

    // Public receipt log — the "meme leaderboard" reads straight off this.
    struct Receipt {
        uint256 amount;
        bytes32 memo; // e.g. keccak of "2026-07-09 sales" or a POS batch id
        uint256 timestamp;
    }
    Receipt[] public receipts;

    modifier onlyBusiness() {
        if (msg.sender != businessOwner) revert NotBusinessOwner();
        _;
    }

    modifier onlyAdmin() {
        if (msg.sender != admin) revert NotAdmin();
        _;
    }

    modifier whenNotPaused() {
        if (paused) revert PoolPaused();
        _;
    }

    constructor(
        address _admin,
        address _businessOwner,
        address _cornerToken,
        address _stableToken,
        string memory _businessName,
        string memory _category,
        string memory _city,
        uint256 _supplyCap,
        uint256 _perInvestorCap
    ) EIP712("CornerFiRevenuePool", "1") {
        admin = _admin;
        businessOwner = _businessOwner;
        cornerToken = _cornerToken;
        stableToken = _stableToken;
        businessName = _businessName;
        category = _category;
        city = _city;
        supplyCap = _supplyCap;
        perInvestorCap = _perInvestorCap;
    }

    /// @notice Buy into a corner. 1:1 stable-to-share bonding curve for v1 simplicity;
    ///         a future version can price shares off a bonding curve for degen upside.
    /// @dev Both caps are enforced here, on-chain, unconditionally — this is what
    ///      closes the earlier gap where the per-investor cap was only checked by
    ///      the backend API and could be bypassed by calling this function directly.
    function invest(uint256 stableAmount) external nonReentrant whenNotPaused {
        if (stableAmount == 0) revert ZeroAmount();
        if (supplyCap != 0 && totalShares + stableAmount > supplyCap) revert SupplyCapExceeded();
        if (perInvestorCap != 0 && shares[msg.sender] + stableAmount > perInvestorCap) {
            revert InvestorCapExceeded();
        }

        _settle(msg.sender);

        // Pulls funds via transferFrom on the B20 stablecoin. Because B20 supports
        // ERC-2612 permit, the frontend can obtain a gasless signature-based
        // approval right before this call instead of a separate approve tx.
        _pullStable(msg.sender, stableAmount);

        shares[msg.sender] += stableAmount;
        totalShares += stableAmount;
        rewardDebt[msg.sender] = (shares[msg.sender] * accRevenuePerShare) / 1e18;

        IB20Token(cornerToken).mint(msg.sender, stableAmount);
        emit Invested(msg.sender, stableAmount, stableAmount);
    }

    /// @notice PRIMARY revenue reporting path. Accepts revenue only when at
    ///         least `signerThreshold` distinct authorized signers have each
    ///         produced a valid EIP-712 signature over the exact same
    ///         (amount, memo, timestamp, nonce) payload. The contract does
    ///         all verification itself via ecrecover — whoever calls this
    ///         function (the "submitter") gains no special trust from doing
    ///         so; they're just paying gas and funding the stablecoin pull.
    /// @param amount Revenue amount in the stablecoin's smallest unit.
    /// @param memo Arbitrary reference (e.g. keccak of a POS batch id).
    /// @param timestamp When the signers attested this payload (not necessarily
    ///        block.timestamp — this is when the *data* was true, checked
    ///        against staleness/future bounds below).
    /// @param nonce Caller-chosen, must be unused — the actual replay guard.
    /// @param signatures Array of EIP-712 signatures over this exact payload.
    ///        Must contain at least `signerThreshold` valid, unique,
    ///        authorized-signer signatures; extras/invalid ones are ignored
    ///        rather than causing a revert, so a submitter can pass every
    ///        signature they collected without pre-filtering.
    function reportRevenueSigned(
        uint256 amount,
        bytes32 memo,
        uint256 timestamp,
        uint256 nonce,
        bytes[] calldata signatures
    ) external nonReentrant whenNotPaused {
        if (amount == 0) revert ZeroAmount();
        if (usedNonces[nonce]) revert NonceAlreadyUsed();
        if (timestamp + MAX_PAYLOAD_STALENESS < block.timestamp) revert PayloadStale();
        if (timestamp > block.timestamp + MAX_PAYLOAD_FUTURE_SKEW) revert PayloadFuture();

        bytes32 structHash = keccak256(abi.encode(REVENUE_TYPEHASH, amount, memo, timestamp, nonce));
        bytes32 digest = _hashTypedDataV4(structHash);

        uint256 validCount = _countValidSignatures(digest, nonce, signatures);
        if (validCount < signerThreshold || signerThreshold == 0) revert InsufficientValidSignatures();

        usedNonces[nonce] = true;
        _applyRevenue(amount, memo, nonce);

        emit RevenueVerified(nonce, digest, validCount, amount, memo, timestamp);
    }

    /// @dev Recovers each signature's signer, counts only authorized & unique
    ///      ones, and emits a per-signer approval event for each valid one —
    ///      this is the on-chain audit trail an outside observer can use to
    ///      confirm exactly which signers attested to which payload, not just
    ///      that "enough" of them did.
    function _countValidSignatures(bytes32 digest, uint256 nonce, bytes[] calldata signatures)
        internal
        returns (uint256 validCount)
    {
        address[] memory seen = new address[](signatures.length);
        for (uint256 i = 0; i < signatures.length; i++) {
            address signer = ECDSA.recover(digest, signatures[i]);
            if (!isAuthorizedSigner[signer]) continue;

            bool duplicate = false;
            for (uint256 j = 0; j < validCount; j++) {
                if (seen[j] == signer) {
                    duplicate = true;
                    break;
                }
            }
            if (duplicate) continue;

            seen[validCount] = signer;
            validCount++;
            emit SignerApprovedRevenue(nonce, signer);
        }
    }

    /// @dev `nonce` is passed through purely for the PlatformFeeCollected event's
    ///      correlation with the oracle-verified report it came from; the legacy
    ///      emergencyReportRevenue() path has no real nonce and passes 0.
    function _applyRevenue(uint256 amount, bytes32 memo, uint256 nonce) internal {
        _pullStable(msg.sender, amount);

        uint256 fee = (feeRecipient != address(0) && feeBps > 0) ? (amount * feeBps) / 10_000 : 0;
        uint256 distributable = amount - fee;

        if (fee > 0) {
            bool feeSent = IB20Token(stableToken).transfer(feeRecipient, fee);
            require(feeSent, "fee transfer failed");
            totalPlatformFeesCollected += fee;
            emit PlatformFeeCollected(nonce, fee, feeRecipient);
        }

        if (totalShares > 0) {
            accRevenuePerShare += (distributable * 1e18) / totalShares;
        }
        totalRevenueReported += amount; // gross — the fee is visible separately via totalPlatformFeesCollected, not hidden by netting it out of this figure
        receipts.push(Receipt({amount: amount, memo: memo, timestamp: block.timestamp}));
        emit RevenueReported(amount, memo, block.timestamp);
    }

    /// @notice Admin sets the platform's cut of future revenue distributions.
    ///         Capped at MAX_FEE_BPS regardless of what admin requests.
    ///         Setting feeRecipient to address(0) disables the fee entirely
    ///         regardless of feeBps — an explicit "off" state, not just 0%.
    function setFeeConfig(address _feeRecipient, uint256 _feeBps) external onlyAdmin {
        if (_feeBps > MAX_FEE_BPS) revert FeeTooHigh();
        feeRecipient = _feeRecipient;
        feeBps = _feeBps;
        emit FeeConfigUpdated(_feeRecipient, _feeBps);
    }

    /// @notice BREAK-GLASS PATH ONLY. Legacy single-signer revenue reporting,
    ///         gated to the platform admin (not the business, not a reporter
    ///         key) for manual recovery when oracle infrastructure is down.
    ///         This is intentionally not the primary path — see the
    ///         contract-level NatSpec for why a single reporter isn't
    ///         trustworthy enough for routine use. Can be permanently
    ///         disabled once multi-signer oracle infrastructure is proven
    ///         out — see disableLegacyReporting().
    function emergencyReportRevenue(uint256 amount, bytes32 memo) external nonReentrant onlyAdmin whenNotPaused {
        if (legacyReportingDisabled) revert LegacyReportingDisabled();
        if (amount == 0) revert ZeroAmount();
        _applyRevenue(amount, memo, 0); // 0 = no real nonce on the legacy path
    }

    /// @notice One-way switch. Once called, emergencyReportRevenue() is
    ///         permanently unusable — including by future admins — and
    ///         reportRevenueSigned() becomes the only way revenue can ever
    ///         enter this pool again.
    function disableLegacyReporting() external onlyAdmin {
        legacyReportingDisabled = true;
        emit LegacyReportingDisabledPermanently();
    }

    /// @notice Claim accrued revenue share.
    function claim() external nonReentrant whenNotPaused {
        _settle(msg.sender);
        uint256 owed = pending[msg.sender];
        if (owed == 0) revert ZeroAmount();
        pending[msg.sender] = 0;
        totalRevenueClaimed += owed;
        IB20Token(stableToken).transfer(msg.sender, owed);
        emit RevenueClaimed(msg.sender, owed);
    }

    mapping(address => uint256) public pending;

    function _settle(address investor) internal {
        uint256 accrued = (shares[investor] * accRevenuePerShare) / 1e18 - rewardDebt[investor];
        pending[investor] += accrued;
        rewardDebt[investor] = (shares[investor] * accRevenuePerShare) / 1e18;
    }

    function _pullStable(address from, uint256 amount) internal {
        // B20 stablecoins support ERC-2612 permit, so the frontend can obtain a
        // signature-based approval and this call becomes a plain transferFrom.
        (bool ok,) = stableToken.call(
            abi.encodeWithSignature("transferFrom(address,address,uint256)", from, address(this), amount)
        );
        require(ok, "stable transfer failed");
    }

    function receiptCount() external view returns (uint256) {
        return receipts.length;
    }

    function setPaused(bool _paused) external onlyAdmin {
        paused = _paused;
        emit StatusChanged(_paused);
    }

    /// @notice Admin can tighten or loosen caps post-launch (e.g. raising the
    ///         supply cap once a business proves out demand). Cannot set the
    ///         supply cap below what's already been issued — that would leave
    ///         the pool in a state where no further accounting could be trusted.
    function setCaps(uint256 _supplyCap, uint256 _perInvestorCap) external onlyAdmin {
        if (_supplyCap != 0 && _supplyCap < totalShares) revert CapBelowCurrentSupply();
        supplyCap = _supplyCap;
        perInvestorCap = _perInvestorCap;
        emit CapsUpdated(_supplyCap, _perInvestorCap);
    }

    // --- Signer set management (admin-gated for now) ---
    //
    // A fully "elite" version of this moves signer-set changes behind a
    // timelocked governance process instead of a single admin key — adding
    // or removing a signer is itself a trust-sensitive action, and an admin
    // who can unilaterally swap out the signer set can eventually get the
    // same result as controlling one reporter key, just with extra steps.
    // That governance layer isn't implemented here; flagging it explicitly
    // rather than implying admin-gated signer management is the final word.

    function addSigner(address signer) external onlyAdmin {
        if (isAuthorizedSigner[signer]) revert SignerAlreadyAuthorized();
        isAuthorizedSigner[signer] = true;
        signerList.push(signer);
        emit SignerAdded(signer);
    }

    function removeSigner(address signer) external onlyAdmin {
        if (!isAuthorizedSigner[signer]) revert SignerNotAuthorized();
        isAuthorizedSigner[signer] = false;
        for (uint256 i = 0; i < signerList.length; i++) {
            if (signerList[i] == signer) {
                signerList[i] = signerList[signerList.length - 1];
                signerList.pop();
                break;
            }
        }
        // Deliberately does NOT auto-lower signerThreshold if removing this
        // signer would make the threshold unreachable — that's a visible,
        // loud failure state (every reportRevenueSigned call reverts) rather
        // than a silent security downgrade. Admin must explicitly call
        // setThreshold() to fix it, so the threshold change is its own
        // auditable event rather than a side effect of signer removal.
        emit SignerRemoved(signer);
    }

    function setThreshold(uint256 _threshold) external onlyAdmin {
        if (_threshold == 0) revert ThresholdZero();
        if (_threshold > signerList.length) revert ThresholdTooHigh();
        signerThreshold = _threshold;
        emit ThresholdUpdated(_threshold, signerList.length);
    }

    function signerCount() external view returns (uint256) {
        return signerList.length;
    }

    /// @notice Off-chain helper: the exact digest a signer must sign for a
    ///         given payload. Lets signer nodes and the admin UI compute
    ///         (and independently verify) the digest without duplicating
    ///         the EIP-712 encoding logic off-chain.
    function revenueDigest(uint256 amount, bytes32 memo, uint256 timestamp, uint256 nonce)
        external
        view
        returns (bytes32)
    {
        bytes32 structHash = keccak256(abi.encode(REVENUE_TYPEHASH, amount, memo, timestamp, nonce));
        return _hashTypedDataV4(structHash);
    }
}
