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
    hardhat: { accounts: { count: 32 } }, // a full Odd One Out drawing needs 27 players
    localhost: { url: process.env.LOCAL_RPC_URL ?? "http://127.0.0.1:8545" },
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
