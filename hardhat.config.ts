// Load Hardhat's types and the toolbox (ethers v6, test tools, gas reporter)
import { HardhatUserConfig, vars } from "hardhat/config";
import "@nomicfoundation/hardhat-toolbox";

// Secrets for Sepolia are kept in Hardhat's private store, not in this repo:
//   npx hardhat vars set SEPOLIA_RPC_URL
//   npx hardhat vars set SEPOLIA_PRIVATE_KEY
//   npx hardhat vars set ETHERSCAN_API_KEY
// If they are not set, the sepolia network is simply not available.
const hasSepolia = vars.has("SEPOLIA_RPC_URL") && vars.has("SEPOLIA_PRIVATE_KEY");

const config: HardhatUserConfig = {
  solidity: {
    version: "0.8.28", // same compiler version as our teammate
    settings: {
      optimizer: { enabled: true, runs: 200 }, // make contracts cheaper to run
      evmVersion: "cancun",
    },
  },
  networks: hasSepolia
    ? {
        sepolia: {
          url: vars.get("SEPOLIA_RPC_URL"),
          accounts: [vars.get("SEPOLIA_PRIVATE_KEY")],
          chainId: 11155111,
        },
      }
    : {},
  etherscan: {
    apiKey: vars.get("ETHERSCAN_API_KEY", ""),
  },
  sourcify: { enabled: false },
  gasReporter: {
    enabled: process.env.REPORT_GAS === "true",
    currency: "USD",
  },
};

export default config;
