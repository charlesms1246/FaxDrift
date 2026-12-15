import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { createPublicClient, createWalletClient, defineChain, http, parseEther, type Hex, type WalletClient } from "viem";
import { nonceManager, privateKeyToAccount } from "viem/accounts";
import { BotRunner } from "./bots.ts";
import { gameAbi, gameReader } from "./chain.ts";
import { doodleFor, hasDoodle } from "./doodles.ts";
import { env, envAddress, envKey } from "./env.ts";
import { createFhe } from "./fhe.ts";
import { Keeper } from "./keeper.ts";
import { createRelayerServer } from "./http.ts";
import { every } from "./loop.ts";
import { paymentLogs, Payments, stakedAbi, type Table } from "./payments.ts";
import { Budget, DailyCap } from "./limits.ts";
import { Relayer } from "./relayer.ts";
import { Reveals } from "./reveals.ts";
import { Indexer, Stats } from "./stats.ts";
import { BlobStore, Reports } from "./store.ts";
import { Votes } from "./votes.ts";
import { ModelRooms } from "./model-rooms.ts";
import { openRouterGuesser } from "./vision.ts";
import { PromptSeeder, PromptVotes } from "./prompts.ts";

const DAILY_POOL = 1n;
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
// The keeper has its own, so spam aimed at the relayer cannot stop rounds and payouts.
const keeperBudget = new Budget(parseEther(env("KEEPER_DAILY_BUDGET_ETH", "0.1")));
const blobs = new BlobStore(join(dataDir, "blobs"));
const reports = new Reports(join(dataDir, "reports.jsonl"));
const votes = new Votes(join(dataDir, "votes.jsonl"));
await reports.load();
await votes.load();
const prompts = new PromptVotes(join(dataDir, "prompts.jsonl"));
await prompts.load();
const modelRooms = new ModelRooms(join(dataDir, "model-rooms.txt"));
await modelRooms.load();
const modelKey = process.env.OPENROUTER_API_KEY;

const relayer = new Relayer({ contract, chainId, publicClient, walletClient, budget, blobs });
every(Number(env("BATCH_MS", "3000")), "relayer", () => relayer.flush());

const local = chainId === 31337;
const game = gameReader(publicClient, contract);
const fheFor = (client: WalletClient) => createFhe({ publicClient, walletClient: client, contract, rpcUrl, local });
const tickMs = Number(env("TICK_MS", "5000"));

let reveals: Reveals | undefined;

// The keeper and the bots are optional so the relayer can also run on its own.
if (process.env.KEEPER_PRIVATE_KEY) {
  const keeperAccount = privateKeyToAccount(envKey("KEEPER_PRIVATE_KEY"), { nonceManager });
  const keeperWallet = createWalletClient({ chain, transport: http(rpcUrl), account: keeperAccount });
  const keeperFhe = fheFor(keeperWallet);
  const send = async (call: object, label: string) => {
      const gas = await publicClient.estimateContractGas(call as never);
      const { maxFeePerGas } = await publicClient.estimateFeesPerGas();
      if (!keeperBudget.allows(gas * maxFeePerGas)) throw new Error("daily gas budget reached");
      const hash = await keeperWallet.writeContract({ ...(call), gas, chain } as never);
      const receipt = await publicClient.waitForTransactionReceipt({ hash, timeout: 180_000 });
      keeperBudget.record(receipt.gasUsed * receipt.effectiveGasPrice);
      if (receipt.status !== "success") throw new Error(`${label} reverted`);
  };
  const cache = new Reveals(join(dataDir, "reveals"), (handles) => keeperFhe.publicDecrypt(handles));
  reveals = cache;
  const keeper = new Keeper({
    game,
    publicDecrypt: (handles) => cache.get(handles),
    write: (functionName, args) => send({ address: contract, abi: gameAbi, functionName, args, account: keeperAccount }, functionName),
  });
  every(tickMs, "keeper", () => keeper.tick());

  // The keeper is the contract's curator: it seeds tomorrow's daily roll with the top-voted prompt.
  const seeder = new PromptSeeder(prompts, (day, words) =>
    send({ address: contract, abi: gameAbi, functionName: "seedPrompt", args: [DAILY_POOL, day, words], account: keeperAccount }, "seedPrompt"));
  every(60_000, "prompts", () => seeder.tick());

  if (process.env.STAKED_ROOMS && process.env.DEPLOY_BLOCK !== undefined) {
    const staked = envAddress("STAKED_ROOMS");
    const read = (functionName: string, args: readonly unknown[]) =>
      publicClient.readContract({ address: staked, abi: stakedAbi, functionName, args } as never) as Promise<unknown>;
    const payments = new Payments({
      logs: paymentLogs(publicClient, [contract, staked], BigInt(env("DEPLOY_BLOCK")), local ? 0n : 2n),
      table: async (roomId) => {
        const [status, seats, seated, createdAt, filledAt] = (await read("tables", [roomId])) as number[];
        return { status, seats, seated, createdAt, filledAt } as Table;
      },
      owed: (roomId, player) => read("owed", [roomId, player]) as Promise<bigint>,
      seatsOf: (roomId) => game.seatsOf(roomId),
      publicDecrypt: (handles) => keeperFhe.publicDecrypt(handles),
      write: (target, functionName, args) =>
        send({ address: target === "game" ? contract : staked, abi: stakedAbi, functionName, args, account: keeperAccount }, functionName),
    });
    every(tickMs, "payments", () => payments.tick());
  }
  console.log(`keeper ${keeperAccount.address} running`);
}

const botKeys = (process.env.BOT_PRIVATE_KEYS ?? "").split(",").filter(Boolean);
if (botKeys.length) {
  if (!botKeys.every((k) => /^0x[0-9a-fA-F]{64}$/.test(k))) throw new Error("BOT_PRIVATE_KEYS is malformed");
  const bots = botKeys.map((key) => {
    const botAccount = privateKeyToAccount(key as Hex);
    return { account: botAccount, fhe: fheFor(createWalletClient({ chain, transport: http(rpcUrl), account: botAccount })) };
  });
  // However many rooms strangers open, bots stop spending after this many moves a day.
  const botMoves = new DailyCap(Number(env("BOT_DAILY_MOVES", "1500")));
  // Optional, and only in rooms whose host agreed: bots read drawings with a hosted model. The free tier is small, so calls are capped.
  const modelCalls = new DailyCap(Number(env("MODEL_DAILY_CALLS", "200")));
  const ask = modelKey ? openRouterGuesser(modelKey, env("OPENROUTER_MODEL", "nvidia/nemotron-3.5-super-vl:free")) : undefined;
  const runner = new BotRunner({
    guess: ask && (async (picture, card) => (modelCalls.take("model") ? ask(picture, card) : [])),
    modelAllowed: (roomId) => modelRooms.has(roomId),
    game, bots, contract, chainId,
    relayer: account.address,
    submit: async (move) => {
      if (!botMoves.take("bots")) throw new Error("bot move limit reached");
      return relayer.enqueue(move);
    },
    drawing: (hash) => blobs.get(hash),
    doodle: (word) => doodleFor(word),
    drawable: hasDoodle,
    floodSeats: Number(env("BOT_FLOOD_SEATS", "60")),
    joinAfterMs: Number(env("BOT_JOIN_MS", "30000")),
  });
  every(tickMs, "runner", () => runner.tick());
  console.log(`${bots.length} bots: ${bots.map((b) => b.account.address).join(", ")}`);
}

const stats = new Stats();
if (process.env.DEPLOY_BLOCK !== undefined) {
  const indexer = new Indexer(publicClient, contract, stats, BigInt(env("DEPLOY_BLOCK")), local ? 0n : 2n);
  every(tickMs, "indexer", () => indexer.tick());
}

const port = Number(env("PORT", "8787"));
createRelayerServer({
  relayer, reveals, blobs, reports, votes, prompts, modelRooms, modelAvailable: Boolean(modelKey && botKeys.length), stats, budget, publicClient, walletClient, contract, chainId,
  publicRpcUrl: env("PUBLIC_RPC_URL", "https://ethereum-sepolia-rpc.publicnode.com"),
  allowedOrigins: env("ALLOWED_ORIGINS", "http://localhost:5173").split(","),
  trustProxy: env("TRUST_PROXY", "0") === "1",
}).listen(port, () => console.log(`relayer ${account.address} listening on ${port}`));
