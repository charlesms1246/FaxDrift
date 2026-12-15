/**
 * Plays one hosted room against a local FHE test chain: a scripted person with no ETH and three bots,
 * through the real relayer, keeper and contract. Only the person's moves are given as input.
 * Usage: CONTRACT=0x.. RPC_URL=http://127.0.0.1:8545 node --experimental-strip-types scripts/e2e.ts
 * With LIVE=1 it plays on Sepolia: keys come from the environment (node --env-file=...) and gas is spent.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createPublicClient, createWalletClient, defineChain, encodeAbiParameters, http, keccak256, parseEventLogs, parseAbi, type Hex, zeroAddress } from "viem";
import { generatePrivateKey, mnemonicToAccount, privateKeyToAccount } from "viem/accounts";
import { buildReal, delegateTypes, eip712Domain, MoveKind, moveMessage, moveTypes, packWords, unpackCard, unpackWords, type Move } from "../../shared/src/codec.ts";
import { decodeStrokes, encodeStrokes } from "../../shared/src/strokes.ts";
import { decodeCode, encodeDrawing } from "../../shared/src/lossy.ts";
import { open, seal } from "../../shared/src/seal.ts";
import { buildDictionary } from "../../shared/src/dictionary.ts";
import { gameAbi, gameReader } from "../src/chain.ts";
import { createFhe } from "../src/fhe.ts";
import { scribble } from "../src/bots.ts";

const live = process.env.LIVE === "1";
const rpcUrl = process.env.RPC_URL ?? (live ? "https://ethereum-sepolia-rpc.publicnode.com" : "http://127.0.0.1:8545");
const contract = process.env.CONTRACT as Hex;
assert.ok(contract, "set CONTRACT");
const chainId = live ? 11155111 : 31337;
const chain = defineChain({ id: chainId, name: live ? "sepolia" : "local", nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [rpcUrl] } } });
const publicClient = createPublicClient({ chain, transport: http(rpcUrl), pollingInterval: live ? 4000 : 200 });
const port = 8790;
const api = process.env.API_URL ?? `http://127.0.0.1:${port}`;

// Public test-mnemonic accounts, pre-funded on local nodes only.
const funded = (i: number) => mnemonicToAccount("test test test test test test test test test test test junk", { addressIndex: i });
const key = (i: number) => `0x${Buffer.from(funded(i).getHdKey().privateKey!).toString("hex")}`;

const player = privateKeyToAccount(generatePrivateKey());
const session = privateKeyToAccount(generatePrivateKey());
const botKeys = live ? process.env.BOT_PRIVATE_KEYS!.split(",") : [generatePrivateKey(), generatePrivateKey(), generatePrivateKey()];
const relayerKey = live ? process.env.RELAYER_PRIVATE_KEY! : key(11);
const keeperKey = live ? process.env.KEEPER_PRIVATE_KEY! : key(12);
const patience = live ? 6 : 1;

// With API_URL the game is played through an already running relayer, keeper and bots.
const remote = process.env.API_URL;
const service = remote ? undefined : spawn("node", ["--experimental-strip-types", "src/main.ts"], {
  cwd: new URL("..", import.meta.url).pathname,
  stdio: ["ignore", "inherit", "inherit"],
  env: {
    ...process.env, RPC_URL: rpcUrl, CHAIN_ID: String(chainId), CONTRACT: contract, PORT: String(port),
    DATA_DIR: await mkdtemp(join(tmpdir(), "fd-e2e-")), RELAYER_PRIVATE_KEY: relayerKey, KEEPER_PRIVATE_KEY: keeperKey,
    BOT_PRIVATE_KEYS: botKeys.join(","), BOT_JOIN_MS: "0", TICK_MS: live ? "6000" : "1000", BATCH_MS: live ? "3000" : "700", DAILY_BUDGET_ETH: live ? "0.1" : "100",
  },
});
process.on("exit", () => service?.kill());

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(label: string, fn: () => Promise<T | undefined | false>, ms = 90_000): Promise<T> {
  const end = Date.now() + ms * patience;
  while (Date.now() < end) {
    const v = await fn().catch(() => undefined);
    if (v) return v;
    await sleep(500);
  }
  throw new Error(`timed out: ${label}`);
}
async function post(path: string, body: unknown) {
  const res = await fetch(api + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body, (_, v) => (typeof v === "bigint" ? v.toString() : v)) });
  const json = await res.json();
  assert.equal(res.status, 200, `${path}: ${JSON.stringify(json)}`);
  return json as Record<string, string>;
}

const config = await until("relayer up", async () => (await fetch(`${api}/v1/config`)).json() as Promise<{ relayer: Hex }>);
const game = gameReader(publicClient, contract);
const playerWallet = createWalletClient({ chain, transport: http(rpcUrl), account: player });
const fhe = createFhe({ publicClient, walletClient: playerWallet, contract, rpcUrl, local: !live });
const domain = eip712Domain(chainId, contract);

const expiry = BigInt(Number((await publicClient.getBlock()).timestamp) + 86_400);
const delegation = { domain, types: delegateTypes, primaryType: "Delegate", message: { player: player.address, sessionKey: session.address, expiry } } as const;
const { txHash } = await post("/v1/delegate", { player: player.address, sessionKey: session.address, expiry, playerSig: await player.signTypedData(delegation), sessionKeySig: await session.signTypedData(delegation) });
await publicClient.waitForTransactionReceipt({ hash: txHash as Hex });

let nonce = 0n;
async function play(kind: number, target: bigint, step: number, parts: Partial<Move> = {}) {
  const move = {
    player: player.address, sessionKey: session.address, nonce: ++nonce,
    deadline: BigInt(Number((await publicClient.getBlock()).timestamp) + 3600),
    kind, target, step, data: "0x" as Hex, handles: [] as Hex[], inputProof: "0x" as Hex, sealedDrawing: "0x" as Hex, ...parts,
  };
  const sig = await session.signTypedData({ domain, types: moveTypes, primaryType: "Move", message: moveMessage(move) });
  const { id } = await post("/v1/moves", { move: { ...move, sig } });
  const status = await until(`move ${kind}`, async () => {
    const s = (await (await fetch(`${api}/v1/moves/${id}`)).json()) as { status: string; error?: string };
    return (s.status === "applied" || s.status === "failed") && s;
  });
  assert.equal(status.status, "applied", status.error);
}

// With LOSSY=1 the room is Lossy Fax: drawings travel as encrypted 1,024-bit codes.
const lossy = process.env.LOSSY === "1";
const zero = `0x${"00".repeat(32)}` as Hex;
const startBlock = await publicClient.getBlockNumber();
const roomsBefore = await game.roomCount();
await play(MoveKind.CreateRoom, 0n, 0, {
  data: encodeAbiParameters(
    [{ type: "uint8" }, { type: "uint32" }, { type: "uint32" }, { type: "bytes32" }, { type: "address" }, { type: "bool" }, { type: "bool" }],
    [4, 3600, 3600, buildDictionary().hash, zeroAddress, true, lossy],
  ),
});
const roomId = roomsBefore + 1n;
await play(MoveKind.JoinRoom, roomId, 0, { data: "0x" });
await until("bots fill the room", async () => (await game.room(roomId)).joined === 4);
console.log("room", roomId, "full");

const chains = await game.chainsOf(roomId);
const owner = { type: "eaddress", value: player.address } as const;
const words = buildDictionary().words;
const seat = (await game.seatsOf(roomId)).findIndex((s) => s.toLowerCase() === player.address.toLowerCase());
for (let step = 0; step < 4; step++) {
  await until(`round ${step}`, async () => (await game.room(roomId)).round === step, 240_000);
  const chainIdOfTurn = chains[(seat - step + 4) % 4]!;
  if (step === 0) {
    const [card] = await fhe.decrypt([(await game.page(chainIdOfTurn, 0)).card]);
    const picks = unpackCard(card!).slice(0, 1);
    console.log("person writes:", picks.map((i) => words[i]).join(", "));
    await play(MoveKind.SubmitWords, chainIdOfTurn, 0, await fhe.encrypt([owner, { type: "euint64", value: packWords(picks) }], config.relayer));
  } else if (step % 2 === 1) {
    const prev = await game.page(chainIdOfTurn, step - 1);
    const own = await game.page(chainIdOfTurn, step);
    const [w, mask] = await fhe.decrypt([prev.words, own.slotMask]);
    console.log("person draws:", unpackWords(w!).map((i) => words[i]).join(", "));
    const real = { type: "euint128" as const, value: buildReal(Number(mask), unpackWords(w!)) };
    if (lossy) {
      const code = encodeDrawing(scribble(step)).map((value) => ({ type: "euint256" as const, value }));
      await play(MoveKind.SubmitCode, chainIdOfTurn, step, await fhe.encrypt([owner, ...code, real], config.relayer));
      continue;
    }
    const { key: aes, sealed } = await seal(encodeStrokes(scribble(step)));
    const input = await fhe.encrypt([owner, { type: "euint128", value: aes }, real], config.relayer);
    await play(MoveKind.SubmitDrawing, chainIdOfTurn, step, { ...input, sealedDrawing: `0x${Buffer.from(sealed).toString("hex")}` });
  } else {
    const prev = await game.page(chainIdOfTurn, step - 1);
    let card: bigint;
    if (lossy) {
      const [c, ...code] = await fhe.decrypt([prev.card, ...(await game.codeOf(chainIdOfTurn, step - 1))]);
      card = c!;
      const ink = decodeCode(code).filter((v) => v > 0.5).length;
      console.log("person sees a rebuilt picture with", ink, "ink pixels; card:", unpackCard(card).map((i) => words[i]).join(", "));
    } else {
      const [aes, c] = await fhe.decrypt([prev.key, prev.card]);
      card = c!;
      const { sealed } = (await (await fetch(`${api}/v1/blobs/${prev.sealedHash}`)).json()) as { sealed: Hex };
      assert.equal(keccak256(sealed), prev.sealedHash);
      const strokes = decodeStrokes(await open(aes!, Buffer.from(sealed.slice(2), "hex")));
      console.log("person sees", strokes.length, "strokes; card:", unpackCard(card).map((i) => words[i]).join(", "));
    }
    await play(MoveKind.SubmitWords, chainIdOfTurn, step, await fhe.encrypt([owner, { type: "euint64", value: packWords(unpackCard(card).slice(0, 1)) }], config.relayer));
  }
}
await until("all chains settled", async () => (await Promise.all(chains.map((c) => game.chain(c)))).every((c) => c.settled), 180_000);
const logs = await publicClient.getLogs({ address: contract, fromBlock: startBlock });
const points = parseEventLogs({ abi: parseAbi(["event Points(uint256 indexed chainId, address indexed player, uint32 relay, uint32 rarity)"]), logs });
if (live) {
  // Gas per transaction, for the gas table.
  const all = parseEventLogs({ abi: parseAbi([
    "event MoveResult(uint256 index, address player, uint64 nonce, bool ok, bytes4 errorSelector)",
    "event ChainPrinted(uint256 indexed chainId)", "event ChainScored(uint256 indexed chainId)",
    "event PageSubmitted(uint256 indexed chainId, uint8 step, address indexed player, uint8 kind)",
  ]), logs });
  for (const hash of new Set(all.map((l) => l.transactionHash))) {
    const r = await publicClient.getTransactionReceipt({ hash });
    const names = all.filter((l) => l.transactionHash === hash).map((l) => (l.eventName === "PageSubmitted" ? `kind${l.args.kind}` : l.eventName));
    const count = [...new Set(names)].map((n) => `${n}x${names.filter((x) => x === n).length}`).join(" ");
    console.log("GAS", hash, r.gasUsed, count);
  }
}
console.log("OK: room settled;", chains.length, "chains scored;", points.filter((p) => chains.includes(p.args.chainId)).length, "point rows");
await publicClient.readContract({ address: contract, abi: gameAbi, functionName: "roomCount" });
process.exit(0);
