/**
 * Load test on a LOCAL chain only: 12 session-key players fill one room and all submit at once, every
 * round, through the real relayer and keeper, until the chains are printed and scored.
 * Usage: CONTRACT=0x.. node --experimental-strip-types scripts/load.ts
 * BLOCK_MS (default 12000, Sepolia's pace; 0 mines at once), PLAYERS (default 12), SERVICES_DIR (which
 * copy of the services to run, to compare two versions).
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createPublicClient, createWalletClient, defineChain, encodeAbiParameters, http, parseAbi, parseEventLogs, zeroAddress, type Hex } from "viem";
import { generatePrivateKey, mnemonicToAccount, privateKeyToAccount } from "viem/accounts";
import { buildReal, delegateTypes, eip712Domain, MoveKind, moveMessage, moveTypes, packWords, unpackCard, unpackWords, type Move } from "../../shared/src/codec.ts";
import { encodeStrokes, type Stroke } from "../../shared/src/strokes.ts";
import { seal } from "../../shared/src/seal.ts";
import { buildDictionary } from "../../shared/src/dictionary.ts";
import { gameReader } from "../src/chain.ts";
import { createFhe } from "../src/fhe.ts";

const rpcUrl = process.env.RPC_URL ?? "http://127.0.0.1:8545";
// The keys below are the public test mnemonic: never point this at a public network.
assert.match(rpcUrl, /^http:\/\/(127\.0\.0\.1|localhost):\d+$/, "local chains only");
const contract = process.env.CONTRACT as Hex;
assert.ok(contract, "set CONTRACT");
const players = Number(process.env.PLAYERS ?? 12);
const blockMs = Number(process.env.BLOCK_MS ?? 12_000);
const port = 8791;
const api = `http://127.0.0.1:${port}`;
const chainId = 31337;
const chain = defineChain({ id: chainId, name: "local", nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [rpcUrl] } } });
const publicClient = createPublicClient({ chain, transport: http(rpcUrl), pollingInterval: 500 });
assert.equal(await publicClient.getChainId(), chainId, "local chains only");
const node = (method: string, params: unknown[]) => publicClient.request({ method, params } as never);

const funded = (i: number) => mnemonicToAccount("test test test test test test test test test test test junk", { addressIndex: i });
const key = (i: number) => `0x${Buffer.from(funded(i).getHdKey().privateKey!).toString("hex")}`;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(label: string, fn: () => Promise<T | undefined | false>, ms = 600_000): Promise<T> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn().catch(() => undefined);
    if (v) return v;
    await sleep(500);
  }
  throw new Error(`timed out: ${label}`);
}
const json = (body: unknown) => JSON.stringify(body, (_, v) => (typeof v === "bigint" ? v.toString() : v));
async function post(path: string, body: unknown) {
  const res = await fetch(api + path, { method: "POST", headers: { "content-type": "application/json" }, body: json(body) });
  const out = await res.json();
  assert.equal(res.status, 200, `${path}: ${JSON.stringify(out)}`);
  return out as Record<string, string>;
}

await node("evm_setIntervalMining", [0]);
await node("evm_setAutomine", [true]);
await node("evm_setBlockGasLimit", ["0x3938700"]); // 60M, as on Sepolia

const servicesDir = process.env.SERVICES_DIR ?? new URL("..", import.meta.url).pathname;
const service = spawn("node", ["--experimental-strip-types", "src/main.ts"], {
  cwd: servicesDir,
  stdio: ["ignore", "inherit", "inherit"],
  env: {
    ...process.env, RPC_URL: rpcUrl, CHAIN_ID: String(chainId), CONTRACT: contract, PORT: String(port),
    DATA_DIR: await mkdtemp(join(tmpdir(), "fd-load-")), RELAYER_PRIVATE_KEY: key(11), KEEPER_PRIVATE_KEY: key(12),
    BOT_PRIVATE_KEYS: "", STAKED_ROOMS: "", DAILY_BUDGET_ETH: "1000", KEEPER_DAILY_BUDGET_ETH: "1000",
  },
});
process.on("exit", () => service.kill());

const config = await until("relayer up", async () => (await fetch(`${api}/v1/config`)).json() as Promise<{ relayer: Hex }>, 30_000);
const game = gameReader(publicClient, contract);
const domain = eip712Domain(chainId, contract);
const now = Number((await publicClient.getBlock()).timestamp);

// Blocks come at the public chain's pace from the start: it also lets sends queue by nonce, as a mempool does.
if (blockMs) {
  await node("evm_setAutomine", [false]);
  await node("evm_setIntervalMining", [blockMs]);
}

const seats = await Promise.all(Array.from({ length: players }, async () => {
  const account = privateKeyToAccount(generatePrivateKey());
  const session = privateKeyToAccount(generatePrivateKey());
  const wallet = createWalletClient({ chain, transport: http(rpcUrl), account });
  const fhe = createFhe({ publicClient, walletClient: wallet, contract, rpcUrl, local: true });
  const expiry = BigInt(now + 86_400);
  const message = { player: account.address, sessionKey: session.address, expiry };
  const typed = { domain, types: delegateTypes, primaryType: "Delegate", message } as const;
  const { txHash } = await post("/v1/delegate", { ...message, playerSig: await account.signTypedData(typed), sessionKeySig: await session.signTypedData(typed) });
  await publicClient.waitForTransactionReceipt({ hash: txHash as Hex });
  return { account, session, fhe, nonce: 0n };
}));
type Player = (typeof seats)[number];
console.log(`${players} players delegated`);

const failures: string[] = [];
/** Sends one move as the web app does and resolves once the relayer reports it applied or failed. */
async function play(p: Player, kind: number, target: bigint, step: number, parts: Partial<Move> = {}) {
  const move = {
    player: p.account.address, sessionKey: p.session.address, nonce: ++p.nonce,
    deadline: BigInt(Math.floor(Date.now() / 1000) + 86_400),
    kind, target, step, data: "0x" as Hex, handles: [] as Hex[], inputProof: "0x" as Hex, sealedDrawing: "0x" as Hex, ...parts,
  };
  const sig = await p.session.signTypedData({ domain, types: moveTypes, primaryType: "Move", message: moveMessage(move) });
  const { id } = await post("/v1/moves", { move: { ...move, sig } });
  const status = await until(`move ${kind}`, async () => {
    const s = (await (await fetch(`${api}/v1/moves/${id}`)).json()) as { status: string; error?: string };
    return (s.status === "applied" || s.status === "failed") && s;
  });
  if (status.status !== "applied") failures.push(`kind ${kind} step ${step}: ${status.error}`);
}

/** Close to the largest drawing a player can send, the worst case for gas. */
function busyDrawing(seed: number): Stroke[] {
  let x = seed + 1;
  const random = () => (x = (x * 48_271) % 2_147_483_647) % 512;
  return Array.from({ length: 14 }, (_, i) => ({
    color: i % 8, size: (i % 2) as 0 | 1, erase: false,
    points: Array.from({ length: 15 }, () => [random(), random()] as [number, number]),
  }));
}

const rows: { round: string; prepare: number; chain: number; total: number }[] = [];
async function timed(round: string, prepare: (p: Player, i: number) => Promise<() => Promise<void>>) {
  const t0 = Date.now();
  // Everyone gets ready first, then all of them press send in the same instant.
  const send = await Promise.all(seats.map(prepare));
  const t1 = Date.now();
  await Promise.all(send.map((go) => go()));
  const t2 = Date.now();
  rows.push({ round, prepare: (t1 - t0) / 1000, chain: (t2 - t1) / 1000, total: (t2 - t0) / 1000 });
  console.log(round, "prepare", (t1 - t0) / 1000, "s, submit to applied", (t2 - t1) / 1000, "s");
}

const startBlock = await publicClient.getBlockNumber();
const began = Date.now();
const roomsBefore = await game.roomCount();
await play(seats[0]!, MoveKind.CreateRoom, 0n, 0, {
  data: encodeAbiParameters(
    [{ type: "uint8" }, { type: "uint32" }, { type: "uint32" }, { type: "bytes32" }, { type: "address" }, { type: "bool" }, { type: "bool" }],
    [players, 3600, 3600, buildDictionary().hash, zeroAddress, false, false],
  ),
});
const roomId = roomsBefore + 1n;
await timed("join", async (p) => () => play(p, MoveKind.JoinRoom, roomId, 0, { data: "0x" }));
assert.equal((await game.room(roomId)).joined, players, `room not full: ${failures.join("; ")}`);

const chains = await game.chainsOf(roomId);
const order = (await game.seatsOf(roomId)).map((a) => a.toLowerCase());
for (let step = 0; step < players; step++) {
  await until(`round ${step}`, async () => (await game.room(roomId)).round === step);
  const kind = step === 0 ? "prompt" : step % 2 ? "draw" : "read";
  await timed(`${step} ${kind}`, async (p) => {
    const seat = order.indexOf(p.account.address.toLowerCase());
    const id = chains[(((seat - step) % players) + players) % players]!;
    const owner = { type: "eaddress", value: p.account.address } as const;
    if (step % 2 === 1) {
      const [prev, own] = await Promise.all([game.page(id, step - 1), game.page(id, step)]);
      const [words, mask] = await p.fhe.decrypt([prev.words, own.slotMask]);
      const { key: aes, sealed } = await seal(encodeStrokes(busyDrawing(step * 100 + seat)));
      const input = await p.fhe.encrypt([owner, { type: "euint128", value: aes }, { type: "euint128", value: buildReal(Number(mask), unpackWords(words!)) }], config.relayer);
      return () => play(p, MoveKind.SubmitDrawing, id, step, { ...input, sealedDrawing: `0x${Buffer.from(sealed).toString("hex")}` });
    }
    const source = step === 0 ? await game.page(id, 0) : await game.page(id, step - 1);
    const [card] = await p.fhe.decrypt([source.card]);
    const input = await p.fhe.encrypt([owner, { type: "euint64", value: packWords(unpackCard(card!).slice(0, 1)) }], config.relayer);
    return () => play(p, MoveKind.SubmitWords, id, step, input);
  });
}
const printing = Date.now();
await until("all chains settled", async () => (await Promise.all(chains.map((c) => game.chain(c)))).every((c) => c.settled), 900_000);
const settled = Date.now();

const events = parseEventLogs({
  abi: parseAbi(["event MoveResult(uint256 index, address player, uint64 nonce, bool ok, bytes4 errorSelector)"]),
  logs: await publicClient.getLogs({ address: contract, fromBlock: startBlock }),
});
const batches = new Map<Hex, { size: number; bad: number }>();
for (const e of events) {
  const b = batches.get(e.transactionHash) ?? { size: 0, bad: 0 };
  batches.set(e.transactionHash, { size: b.size + 1, bad: b.bad + (e.args.ok ? 0 : 1) });
}
const sizes: Record<number, number> = {};
let largest = 0n;
for (const [hash, b] of batches) {
  sizes[b.size] = (sizes[b.size] ?? 0) + 1;
  const { gasUsed } = await publicClient.getTransactionReceipt({ hash });
  if (gasUsed > largest) largest = gasUsed;
}

console.table(rows);
console.log("batches", batches.size, "by size", JSON.stringify(sizes), "largest gas", Number(largest));
console.log("moves failed inside a batch (retried)", [...batches.values()].reduce((n, b) => n + b.bad, 0));
console.log("moves failed for good", failures.length, failures.slice(0, 5));
console.log("print and finalize", (settled - printing) / 1000, "s; whole game", (settled - began) / 1000, "s");
if (blockMs) {
  await node("evm_setIntervalMining", [0]);
  await node("evm_setAutomine", [true]);
}
process.exit(failures.length ? 1 : 0);
