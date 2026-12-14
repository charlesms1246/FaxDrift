import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { createPublicClient, createWalletClient, defineChain, http, parseEther } from "viem";
import { nonceManager, privateKeyToAccount } from "viem/accounts";
import { env, envAddress, envKey } from "./env.ts";
import { createRelayerServer } from "./http.ts";
import { Budget } from "./limits.ts";
import { Relayer } from "./relayer.ts";
import { BlobStore, Reports } from "./store.ts";
import { Votes } from "./votes.ts";

const rpcUrl = env("RPC_URL");
const chainId = Number(env("CHAIN_ID", "11155111"));
const chain = defineChain({
  id: chainId, name: `chain-${chainId}`,
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: [rpcUrl] } },
});
const contract = envAddress("CONTRACT");
const dataDir = env("DATA_DIR", "data");
await mkdir(dataDir, { recursive: true });

const account = privateKeyToAccount(envKey("RELAYER_PRIVATE_KEY"), { nonceManager });
const publicClient = createPublicClient({ chain, transport: http(rpcUrl) });
const walletClient = createWalletClient({ chain, transport: http(rpcUrl), account });
const budget = new Budget(parseEther(env("DAILY_BUDGET_ETH", "0.1")));
const blobs = new BlobStore(join(dataDir, "blobs"));
const reports = new Reports(join(dataDir, "reports.jsonl"));
const votes = new Votes(join(dataDir, "votes.jsonl"));
await reports.load();
await votes.load();

const relayer = new Relayer({ contract, chainId, publicClient, walletClient, budget, blobs });
setInterval(() => void relayer.flush(), Number(env("BATCH_MS", "3000")));

const port = Number(env("PORT", "8787"));
createRelayerServer({
  relayer, blobs, reports, votes, budget, publicClient, walletClient, contract, chainId,
  publicRpcUrl: env("PUBLIC_RPC_URL", "https://ethereum-sepolia-rpc.publicnode.com"),
  allowedOrigins: env("ALLOWED_ORIGINS", "http://localhost:5173").split(","),
  trustProxy: env("TRUST_PROXY", "0") === "1",
}).listen(port, () => console.log(`relayer ${account.address} listening on ${port}`));
