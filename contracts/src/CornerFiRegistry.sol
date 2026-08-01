// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IB20Factory} from "./IB20Factory.sol";
import {RevenuePool} from "./RevenuePool.sol";

/// @title CornerFiRegistry
/// @notice Platform entrypoint. Admin approves a business, mints its corner coin
///         as a B20 Security token via the native factory precompile, and deploys
///         a RevenuePool for it. Also the read surface the backend indexer polls
///         to build the trending leaderboard and admin dashboard.
contract CornerFiRegistry {
    error NotAdmin();
    error AlreadyExists();
    error UnknownBusiness();
    error CapRequired();

    event BusinessOnboarded(
        address indexed pool,
        address indexed cornerToken,
        address indexed businessOwner,
        string name,
        string category,
        string city,
        uint256 supplyCap,
        uint256 perInvestorCap
    );
    event AdminTransferred(address indexed newAdmin);

    address public admin;
    address public immutable stableToken; // shared B20 stablecoin used platform-wide (e.g. USDC-B20)
    // The B20 factory precompile address. Passed at deployment, not
    // hardcoded — this used to be a compiled-in `constant` shared with every
    // network the bytecode was deployed to, which silently broke on any
    // network where the precompile lives at a different address than Base
    // mainnet's. See script/Deploy.s.sol for how this gets set per network.
    address public immutable b20Factory;
    address[] public allPools;
    mapping(address => bool) public isPool;
    mapping(address => address[]) public poolsByOwner;

    // Reg CF-style default ceiling if a caller doesn't specify a tighter cap.
    // Expressed in the stablecoin's smallest unit (6 decimals for cUSD, so
    // this is $250,000). Not a legal opinion — just a sane non-zero default
    // so a pool can never accidentally launch fully uncapped.
    uint256 public constant DEFAULT_SUPPLY_CAP = 250_000 * 1e6;
    uint256 public constant DEFAULT_INVESTOR_CAP = 5_000 * 1e6;

    modifier onlyAdmin() {
        if (msg.sender != admin) revert NotAdmin();
        _;
    }

    constructor(address _admin, address _stableToken, address _b20Factory) {
        admin = _admin;
        stableToken = _stableToken;
        b20Factory = _b20Factory;
    }

    /// @notice Admin-gated onboarding flow. In production this is called after
    ///         off-chain KYB on the business (see backend /admin/businesses routes).
    /// @param supplyCap Max total shares (0 is rejected — pass DEFAULT_SUPPLY_CAP
    ///        if the business hasn't negotiated a custom limit). This is enforced
    ///        twice: once via policyInitCalls at the B20 token level, once again
    ///        in RevenuePool itself, so neither layer alone is a single point of failure.
    /// @param perInvestorCap Max shares any single wallet can hold (0 is rejected
    ///        for the same reason).
    function onboardBusiness(
        address businessOwner,
        string calldata name,
        string calldata symbol,
        string calldata category,
        string calldata city,
        bytes32 salt,
        uint256 supplyCap,
        uint256 perInvestorCap,
        IB20Factory.InitCall[] calldata policyInitCalls
    ) external onlyAdmin returns (address pool, address cornerToken) {
        if (supplyCap == 0 || perInvestorCap == 0) revert CapRequired();

        bytes memory params = abi.encode(name, symbol, address(this), uint8(6));
        // Corner token decimals deliberately match the stablecoin's (6, same as
        // cUSD in Deploy.s.sol). RevenuePool.invest() mints the raw stablecoin
        // amount directly as corner-token units for simplicity — if the two
        // decimal counts ever diverge, that mint becomes wrong by a factor of
        // 10^(their difference) and a $50 deposit would display as a near-zero
        // token balance in any wallet. Keep these in lockstep, or add explicit
        // rescaling in RevenuePool if a business ever needs a different precision.

        // Mint the corner coin as a native B20 Security token. Policy gating
        // (e.g. per-investor caps, allowed jurisdictions) is passed in as
        // initCalls so it's enforced at the token level, not bolted on here —
        // the caller is expected to include a cap-setting init call matching
        // supplyCap/perInvestorCap; RevenuePool enforces the same numbers
        // independently below as defense in depth.
        cornerToken = IB20Factory(b20Factory).createB20(
            salt,
            IB20Factory.Variant.Security,
            params,
            policyInitCalls
        );

        pool = address(
            new RevenuePool(
                admin,
                businessOwner,
                cornerToken,
                stableToken,
                name,
                category,
                city,
                supplyCap,
                perInvestorCap
            )
        );

        allPools.push(pool);
        isPool[pool] = true;
        poolsByOwner[businessOwner].push(pool);

        emit BusinessOnboarded(pool, cornerToken, businessOwner, name, category, city, supplyCap, perInvestorCap);
    }

    function poolCount() external view returns (uint256) {
        return allPools.length;
    }

    function getPools(uint256 offset, uint256 limit) external view returns (address[] memory page) {
        uint256 end = offset + limit;
        if (end > allPools.length) end = allPools.length;
        if (offset >= end) return new address[](0);
        page = new address[](end - offset);
        for (uint256 i = offset; i < end; i++) {
            page[i - offset] = allPools[i];
        }
    }

    function transferAdmin(address newAdmin) external onlyAdmin {
        admin = newAdmin;
        emit AdminTransferred(newAdmin);
    }
}
