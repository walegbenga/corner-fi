const { subtask } = require("hardhat/config");
const { TASK_COMPILE_SOLIDITY_GET_SOLC_BUILD } = require("hardhat/builtin-tasks/task-names");
require("@nomicfoundation/hardhat-toolbox");

/**
 * Hardhat's default compile task downloads the solc binary from
 * binaries.soliditylang.org on first use. In network-restricted
 * environments (CI runners with locked-down egress, offline dev boxes,
 * this sandbox) that download simply can't happen. Since `solc` is already
 * an npm package (bundles the same compiler as WASM/JS, just distributed
 * differently), this override points Hardhat at that local copy instead of
 * trying to fetch anything — `npm install` already got the compiler, no
 * separate download step needed. Only kicks in for exactly the pinned
 * version below; any other requested version falls through to Hardhat's
 * normal (network-dependent) path.
 */
subtask(TASK_COMPILE_SOLIDITY_GET_SOLC_BUILD).setAction(async (args, hre, runSuper) => {
  if (args.solcVersion !== "0.8.24") {
    return runSuper(args);
  }
  const solcJsPath = require.resolve("solc/soljson.js");
  return {
    version: args.solcVersion,
    longVersion: `${args.solcVersion}+commit.local-npm-solc`,
    compilerPath: solcJsPath,
    isSolcJs: true,
  };
});

/**
 * Both Foundry (foundry.toml) and Hardhat (this file) compile the SAME
 * source files in src/ — deliberately not duplicating contracts into a
 * separate hardhat contracts/ directory. One canonical set of .sol files,
 * two toolchains for whichever workflow you prefer (Foundry for the
 * DEPLOYMENT.md path, Hardhat for local testing — see test/README.md).
 *
 * mocks/ is Hardhat-only — Foundry tests would use its own cheatcode-based
 * mocking (vm.mockCall etc.) instead if you added forge tests later, but
 * for a real local Hardhat network you need actual mock contracts standing
 * in for Base's B20 precompile, since that precompile doesn't exist outside
 * Base itself. See test/README.md for exactly what's mocked and why.
 */
module.exports = {
  solidity: {
    version: "0.8.24",
    settings: {
      // Same requirement as foundry.toml: OpenZeppelin's Bytes.sol (pulled
      // in via ReentrancyGuard/EIP712) uses the mcopy opcode, Cancun-only.
      evmVersion: "cancun",
      optimizer: { enabled: true, runs: 200 },
      // CornerFiRegistry.onboardBusiness() has enough parameters + locals
      // to hit "stack too deep" under legacy codegen even with the
      // optimizer on — viaIR fixes it. Slower compiles, correct ones.
      viaIR: true,
    },
  },
  paths: {
    sources: "./src",
    tests: "./test",
    cache: "./cache",
    artifacts: "./artifacts",
  },
  networks: {
    hardhat: {
      // Local, ephemeral, no real B20 factory — every test that needs one
      // deploys mocks/MockB20Factory.sol first. This is where "test it
      // locally" actually happens.
    },
    base_sepolia: {
      url: process.env.BASE_SEPOLIA_RPC_URL || "https://sepolia.base.org",
      accounts: process.env.DEPLOYER_PRIVATE_KEY ? [process.env.DEPLOYER_PRIVATE_KEY] : [],
      chainId: 84532,
    },
    base_mainnet: {
      url: process.env.BASE_MAINNET_RPC_URL || "https://mainnet.base.org",
      accounts: process.env.DEPLOYER_PRIVATE_KEY ? [process.env.DEPLOYER_PRIVATE_KEY] : [],
      chainId: 8453,
    },
  },
  etherscan: {
    apiKey: {
      base_sepolia: process.env.BASESCAN_API_KEY || "",
      base_mainnet: process.env.BASESCAN_API_KEY || "",
    },
    customChains: [
      {
        network: "base_sepolia",
        chainId: 84532,
        urls: {
          apiURL: "https://api-sepolia.basescan.org/api",
          browserURL: "https://sepolia.basescan.org",
        },
      },
      {
        network: "base_mainnet",
        chainId: 8453,
        urls: {
          apiURL: "https://api.basescan.org/api",
          browserURL: "https://basescan.org",
        },
      },
    ],
  },
};
