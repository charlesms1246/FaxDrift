import "@fhevm/hardhat-plugin";
import "@nomicfoundation/hardhat-chai-matchers";
import "@nomicfoundation/hardhat-ethers";
import "@nomicfoundation/hardhat-verify";
import { HardhatUserConfig } from "hardhat/config";
import { deployEnv } from "./scripts/env";

const env = deployEnv();

const config: HardhatUserConfig = {
  solidity: {
    version: "0.8.28",
    settings: { evmVersion: "cancun", viaIR: true, optimizer: { enabled: true, runs: 200 } },
  },
  networks: {
    sepolia: {
      url: env.SEPOLIA_RPC_URL ?? "https://ethereum-sepolia-rpc.publicnode.com",
      chainId: 11155111,
      accounts: env.DEPLOYER_PRIVATE_KEY ? [env.DEPLOYER_PRIVATE_KEY] : [],
    },
  },
  etherscan: { apiKey: env.ETHERSCAN_API_KEY ?? "", enabled: Boolean(env.ETHERSCAN_API_KEY) },
  sourcify: { enabled: true },
  mocha: { timeout: 600_000 },
};

export default config;
