// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IB20Factory} from "../IB20Factory.sol";
import {MockERC20} from "./MockERC20.sol";

/// @notice TEST-ONLY. Implements IB20Factory by deploying a plain MockERC20
///         per call instead of interacting with Base's real B20 precompile
///         — there's nothing to call locally, since the precompile doesn't
///         exist off Base. This lets CornerFiRegistry.onboardBusiness() run
///         end to end in a Hardhat test (mint a token, deploy a pool) and
///         prove the registry's own logic is correct, but it proves
///         NOTHING about whether CornerFiRegistry's actual call shape
///         (selector, encoding, InitCall handling) matches what the real
///         B20 factory precompile expects — that can only be verified
///         against Base itself, per DEPLOYMENT.md's repeated warning about
///         the placeholder factory address. Passing tests against this mock
///         is a necessary check, not a sufficient one.
contract MockB20Factory is IB20Factory {
    mapping(bytes32 => address) public deployed;

    function createB20(bytes32 salt, Variant, bytes calldata params, InitCall[] calldata)
        external
        override
        returns (address token)
    {
        (string memory name, string memory symbol, , uint8 decimals) =
            abi.decode(params, (string, string, address, uint8));

        token = address(new MockERC20(name, symbol, decimals));
        deployed[salt] = token;
    }

    function predictAddress(bytes32 salt, Variant, bytes calldata) external view override returns (address) {
        return deployed[salt];
    }
}
