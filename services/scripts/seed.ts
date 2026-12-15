/**
 * Puts drawings into the free-join pool so a visitor has something to guess, not only prompts and drawing
 * requests. Two throwaway players take turns through a running relayer, drawing the bundled doodles.
 *
 * usage: API_URL=.. CONTRACT=.. RPC_URL=.. [CHAIN_ID=..] [DRAWINGS=4] [FINISH=10,15]
 * FINISH plays the listed pool chains to the end, so they print and leave the pool. node --experimental-strip-types scripts/seed.ts
 */
import assert from "node:assert/strict";
import { createPublicClient, createWalletClient, defineChain, http, parseAbi, parseEventLogs, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { buildReal, delegateTypes, eip712Domain, MoveKind, moveMessage, moveTypes, packWords, unpackCard, unpackWords, type Move } from "../../shared/src/codec.ts";
import { seal } from "../../shared/src/seal.ts";
import { encodeStrokes } from "../../shared/src/strokes.ts";
import { moveAbi } from "../src/abi.ts";
import { gameReader } from "../src/chain.ts";
import { doodleFor, hasDoodle } from "../src/doodles.ts";
import { env, envAddress } from "../src/env.ts";
import { createFhe } from "../src/fhe.ts";

const POOL = 0n;
async function retried<T>(work: () => Promise<T>): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await work();
    } catch (e) {
      if (i === 4) throw e;
      await new Promise((r) => setTimeout(r, 6000));
    }
  }
}
const turnEvents = parseAbi(["event TurnTaken(uint256 indexed chainId, uint8 step, address indexed player, uint64 expiry)"]);
const api = env("API_URL");
const rpcUrl = env("RPC_URL");
const chainId = Number(env("CHAIN_ID", "11155111"));
const contract = envAddress("CONTRACT");
const wanted = Number(env("DRAWINGS", "4"));
const finishing = (process.env.FINISH ?? "").split(",").filter(Boolean).map(BigInt);
const chain = defineChain({ id: chainId, name: `chain-${chainId}`, nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [rpcUrl] } } });
const publicClient = createPublicClient({ chain, transport: http(rpcUrl) });
const game = gameReader(publicClient, contract);
const domain = eip712Domain(chainId, contract);

async function post(path: string, body: unknown) {
  const res = await fetch(api + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body, (_, v) => (typeof v === "bigint" ? v.toString() : v)) });
  const json = (await res.json()) as Record<string, string>;
  assert.equal(res.status, 200, `${path}: ${JSON.stringify(json)}`);
  return json;
}

async function player() {
  const account = privateKeyToAccount(generatePrivateKey());
  const session = privateKeyToAccount(generatePrivateKey());
  const fhe = createFhe({ publicClient, walletClient: createWalletClient({ chain, transport: http(rpcUrl), account }), contract, rpcUrl, local: chainId === 31337 });
  const expiry = BigInt(Number((await publicClient.getBlock()).timestamp) + 86_400);
  const delegation = { domain, types: delegateTypes, primaryType: "Delegate", message: { player: account.address, sessionKey: session.address, expiry } } as const;
  const { txHash } = await post("/v1/delegate", { player: account.address, sessionKey: session.address, expiry, playerSig: await account.signTypedData(delegation), sessionKeySig: await session.signTypedData(delegation) });
  await publicClient.waitForTransactionReceipt({ hash: txHash as Hex });
  let nonce = 0n;
  const play = async (kind: number, target: bigint, step: number, parts: Partial<Move> = {}) => {
    const move = {
      player: account.address, sessionKey: session.address, nonce: ++nonce,
      deadline: BigInt(Number((await publicClient.getBlock()).timestamp) + 3600),
      kind, target, step, data: "0x" as Hex, handles: [] as Hex[], inputProof: "0x" as Hex, sealedDrawing: "0x" as Hex, ...parts,
    };
    const sig = await session.signTypedData({ domain, types: moveTypes, primaryType: "Move", message: moveMessage(move) });
    const { id } = await post("/v1/moves", { move: { ...move, sig } });
    for (let i = 0; i < 360; i++) {
      // A dropped connection says nothing about the move, so ask again.
      const s = (await fetch(`${api}/v1/moves/${id}`).then((r) => r.json()).catch(() => ({ status: "unknown" }))) as { status: string; error?: string; txHash?: Hex };
      if (s.status === "applied") return s.txHash!;
      assert.notEqual(s.status, "failed", s.error);
      await new Promise((r) => setTimeout(r, 500));
    }
    throw new Error("the move was never applied");
  };
  return { account, fhe, play };
}

/** Pool chains that already hold a drawing: anyone who has not touched them can guess it. */
async function drawings() {
  let n = 0;
  for (let id = 1n, count = await game.chainCount(); id <= count; id++) {
    const c = await game.chain(id);
    if (c.roomId === 0n && c.poolId === POOL && c.nextStep >= 2 && !c.complete) n++;
  }
  return n;
}

const unfinished = async () => (await Promise.all(finishing.map((id) => game.chain(id)))).some((c) => !c.complete);
const goal = async () => (finishing.length ? !(await unfinished()) : (await drawings()) >= wanted);
// Players stay while useful: a chain is never dealt to one of them twice, so their turns spread across chains.
const players = [await player(), await player()];
for (let i = 0; i < 60 && !(await goal()); i++) {
  const p = players[i % players.length]!;
    const hash = await p.play(MoveKind.TakeTurn, POOL, 0);
    const receipt = await publicClient.waitForTransactionReceipt({ hash });
    const taken = parseEventLogs({ abi: turnEvents, logs: receipt.logs, strict: true });
    const turn = taken.find((l) => l.args.player.toLowerCase() === p.account.address.toLowerCase())!.args;
    const owner = { type: "eaddress", value: p.account.address } as const;
    const page = await game.page(turn.chainId, turn.step);
    const prev = turn.step ? await game.page(turn.chainId, turn.step - 1) : undefined;
    const relayer = ((await (await fetch(`${api}/v1/config`)).json()) as { relayer: Hex }).relayer;
    // Reading a drawing would move its chain towards printing, after which nobody can guess it.
    if (finishing.length && !finishing.includes(turn.chainId)) {
      // This player has had every listed chain open to them; a fresh one takes the seat.
      await p.play(MoveKind.SkipTurn, turn.chainId, turn.step);
      players[i % players.length] = await player();
    } else if (!finishing.length && turn.step > 0 && turn.step % 2 === 0) {
      await p.play(MoveKind.SkipTurn, turn.chainId, turn.step);
    } else if (turn.step % 2 === 1) {
      const [w, mask] = await retried(() => p.fhe.decrypt([prev!.words, page.slotMask]));
      const words = unpackWords(w!);
      // A scribble makes a poor card to guess, so leave such a prompt to a person.
      if (!finishing.length && !words.every(hasDoodle)) {
        await p.play(MoveKind.SkipTurn, turn.chainId, turn.step);
        continue;
      }
      const { key, sealed } = await seal(encodeStrokes(words.flatMap((id) => doodleFor(id))));
      const input = await p.fhe.encrypt([owner, { type: "euint128", value: key }, { type: "euint128", value: buildReal(Number(mask), words) }], relayer);
      await p.play(MoveKind.SubmitDrawing, turn.chainId, turn.step, { ...input, sealedDrawing: `0x${Buffer.from(sealed).toString("hex")}` });
    } else {
      const [card] = await retried(() => p.fhe.decrypt([turn.step ? prev!.card : page.card]));
      const ids = unpackCard(card!);
      const word = ids.find(hasDoodle) ?? ids[0]!;
      await p.play(MoveKind.SubmitWords, turn.chainId, turn.step, await p.fhe.encrypt([owner, { type: "euint64", value: packWords([word]) }], relayer));
    }
    console.log("chain", turn.chainId.toString(), "step", turn.step, "done");
}
console.log("drawings waiting to be guessed:", await drawings());

// The FHE library keeps handles open, which would leave the script running.
process.exit(0);
