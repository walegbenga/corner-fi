// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script} from "./Script.sol";
import {IB20Factory} from "../src/IB20Factory.sol";
import {CornerFiRegistry} from "../src/CornerFiRegistry.sol";
import {SecondaryMarket} from "../src/SecondaryMarket.sol";

/// @notice Single network-agnostic deploy script for both testnet and
///         mainnet — the deployment logic is identical either way; only the
///         target RPC and a couple of env vars differ. Two copy-pasted
///         near-identical scripts would be a maintenance trap (fix a bug in
///         one, forget the other) for zero real benefit over one script
///         driven by environment configuration.
///
/// Usage:
///   Testnet (Base Sepolia):
///     cp .env.testnet.example .env.testnet && fill it in
///     source .env.testnet
///     base-forge script script/Deploy.s.sol --rpc-url base_sepolia --broadcast --verify
///
///   Mainnet (Base):
///     cp .env.mainnet.example .env.mainnet && fill it in
///     source .env.mainnet
///     base-forge script script/Deploy.s.sol --rpc-url base_mainnet --broadcast --verify
///
/// See DEPLOYMENT.md for the full checklist — especially the mainnet one.
/// This script deliberately refuses to run if EXPECTED_CHAIN_ID doesn't
/// match the RPC's actual chain id, specifically to catch the "meant to hit
/// testnet, --rpc-url pointed at mainnet" class of mistake before it costs
/// real money.
contract Deploy is Script {
    error ChainIdMismatch(uint256 expected, uint256 actual);
    error FactoryAddressNotSet();

    function run() external returns (address stableToken, address registry, address secondaryMarket) {
        uint256 expectedChainId = vm.envUint("EXPECTED_CHAIN_ID");
        if (block.chainid != expectedChainId) {
            revert ChainIdMismatch(expectedChainId, block.chainid);
        }

        address b20Factory = vm.envAddress("B20_FACTORY_ADDRESS");
        if (b20Factory == address(0)) revert FactoryAddressNotSet();

        uint256 deployerKey = vm.envUint("DEPLOYER_PRIVATE_KEY");
        address deployer = vm.addr(deployerKey);

        vm.startBroadcast(deployerKey);

        bytes memory params = abi.encode("CornerFi USD", "cUSD", deployer, uint8(6));
        IB20Factory.InitCall[] memory initCalls = new IB20Factory.InitCall[](0);

        // Salt includes chainid so the same deployer key produces distinct
        // deterministic addresses per network — defensive, in case Base's
        // B20 factory ever shares create2 address space across networks.
        stableToken = IB20Factory(b20Factory).createB20(
            keccak256(abi.encodePacked("cornerfi.stablecoin.v1", block.chainid)),
            IB20Factory.Variant.Stablecoin,
            params,
            initCalls
        );

        registry = address(new CornerFiRegistry(deployer, stableToken, b20Factory));
        secondaryMarket = address(new SecondaryMarket(deployer));

        vm.stopBroadcast();

        // NOTE: platform fees on both RevenuePool (per-pool, set at
        // approval time) and SecondaryMarket are off by default — this
        // script does not turn them on. See TRUST.md and each contract's
        // setFeeConfig() NatSpec for why that's deliberate, not an
        // oversight, and DEPLOYMENT.md for the post-deploy checklist that
        // covers turning them on if/when you're ready to.
    }
}
