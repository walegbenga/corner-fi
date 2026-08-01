// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice The minimal slice of Foundry's cheatcode interface this repo's
///         scripts actually use. Deliberately not depending on forge-std
///         being installed as a submodule — this is the same well-known
///         cheatcode address forge-std's own Script.sol uses internally
///         (0x7109...DD12D is a constant every Foundry version resolves to
///         the VM), so `forge script` / `base-forge script` picks this up
///         identically to importing forge-std, without requiring
///         `forge install foundry-rs/forge-std` as a prerequisite step.
interface Vm {
    function envAddress(string calldata name) external view returns (address);
    function envUint(string calldata name) external view returns (uint256);
    function envOr(string calldata name, address defaultValue) external view returns (address);
    function addr(uint256 privateKey) external pure returns (address);
    function startBroadcast(uint256 privateKey) external;
    function stopBroadcast() external;
}

address constant VM_ADDRESS = 0x7109709ECfa91a80626fF3989D68f67F5b1DD12D;

/// @notice Tiny base contract giving scripts access to `vm` and basic
///         console logging, without a forge-std dependency. If forge-std
///         *is* available in the project, this still works fine side by
///         side — `forge script` just needs the VM cheatcode address to
///         match, which it always does.
abstract contract Script {
    Vm internal constant vm = Vm(VM_ADDRESS);
}
