// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice Interface to Base's native B20 Factory precompile (Beryl upgrade).
/// @dev Confirm the live factory address and exact selector against
///      https://docs.base.org/get-started/launch-b20-token before mainnet use —
///      Base ships this as a singleton precompile, not a contract you deploy.
interface IB20Factory {
    enum Variant {
        Asset,
        Stablecoin,
        Security
    }

    struct InitCall {
        bytes4 selector;
        bytes data;
    }

    /// @param salt caller-chosen entropy that fixes the deterministic token address
    /// @param variant which B20 flavor to mint (Asset / Stablecoin / Security)
    /// @param params ABI-encoded (name, symbol, initialAdmin, decimals)
    /// @param initCalls optional batch of config calls (supply cap, pause admin,
    ///        policy gating rules) applied atomically at creation
    function createB20(
        bytes32 salt,
        Variant variant,
        bytes calldata params,
        InitCall[] calldata initCalls
    ) external returns (address token);

    function predictAddress(bytes32 salt, Variant variant, bytes calldata params)
        external
        view
        returns (address predicted);
}

/// @notice Minimal interface for interacting with a deployed B20 token —
///         behaves as a standard ERC-20 plus policy gating, pausing, and memo transfers.
interface IB20Token {
    function transfer(address to, uint256 amount) external returns (bool);
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
    function approve(address spender, uint256 amount) external returns (bool);
    function allowance(address owner, address spender) external view returns (uint256);
    function transferWithMemo(address to, uint256 amount, bytes32 memo) external returns (bool);
    function balanceOf(address account) external view returns (uint256);
    function mint(address to, uint256 amount) external;
    function setPolicy(address investor, bool allowed) external;
    function pause() external;
    function unpause() external;
}

// NOTE: this file used to also declare BASE_ACTIVATION_REGISTRY and
// BASE_B20_FACTORY as hardcoded `constant` addresses, baked identically
// into every contract that imported them regardless of which network they
// were deployed to. That was a real bug, not just an inconvenience —
// CornerFiRegistry called the factory through that constant directly, so
// the same compiled bytecode would silently target the wrong address on
// any network where the precompile address differs from Base mainnet's
// (testnet almost certainly differs). The factory address is now passed
// as an immutable constructor parameter to CornerFiRegistry instead — see
// that contract and script/Deploy.s.sol, which reads the correct address
// per network from an environment variable rather than a compiled-in
// constant.
