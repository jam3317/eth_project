// Load Hardhat's types and the toolbox (ethers v6, test tools, gas reporter)
import { HardhatUserConfig } from "hardhat/config";
import "@nomicfoundation/hardhat-toolbox";

const config: HardhatUserConfig = {
  solidity: {
    version: "0.8.28", // same compiler version as our teammate
    settings: {
      optimizer: { enabled: true, runs: 200 }, // make contracts cheaper to run
      evmVersion: "cancun",
    },
  },
};

export default config;