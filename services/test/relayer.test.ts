import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { encodeAbiParameters, encodeEventTopics } from "viem";
import { eip712Domain, moveMessage, moveTypes, type Move } from "../../shared/src/codec.ts";
import { moveAbi } from "../src/abi.ts";
import { createRelayerServer } from "../src/http.ts";
import { Budget, RateLimit } from "../src/limits.ts";
import { BadRequest, move as parseMove } from "../src/parse.ts";
import { Relayer } from "../src/relayer.ts";
import { BlobStore, Reports } from "../src/store.ts";
import { Votes } from "../src/votes.ts";
import { PromptVotes } from "../src/prompts.ts";
import { ModelRooms } from "../src/model-rooms.ts";
import { Stats } from "../src/stats.ts";

const contract = "0x1111111111111111111111111111111111111111";
const chainId = 31337;
const session = privateKeyToAccount(generatePrivateKey());
const player = privateKeyToAccount(generatePrivateKey()).address;
const account = privateKeyToAccount(generatePrivateKey());
const future = () => BigInt(Math.floor(Date.now() / 1000) + 300);

async function signed(over: Partial<Move> = {}): Promise<Move> {
  const m = {
    player, sessionKey: session.address, nonce: 1n, deadline: future(), kind: 2, target: 1n, step: 0,
    data: "0x" as const, handles: [], inputProof: "0x" as const, sealedDrawing: "0x" as const, ...over,
  };
  const sig = await session.signTypedData({
    domain: eip712Domain(chainId, contract), types: moveTypes, primaryType: "Move", message: moveMessage(m),
  });
  return { ...m, sig };
}

const sent: bigint[][] = [];
let rejectNonce = -1n;
let gasPerMove = 80_000n;
const publicClient = {
  simulateContract: async ({ args }: { args: [Move] }) => {
    if (args[0].nonce === rejectNonce) throw Object.assign(new Error("boom"), {});
  },
  estimateContractGas: async ({ args }: { args: [Move[]] }) => gasPerMove * BigInt(args[0].length),
  estimateFeesPerGas: async () => ({ maxFeePerGas: 10n }),
  waitForTransactionReceipt: async () => ({
    status: "success", gasUsed: 900_000n, effectiveGasPrice: 10n,
    logs: sent.at(-1)!.map((nonce, i) => ({
      address: contract,
      topics: encodeEventTopics({ abi: moveAbi, eventName: "MoveResult" }),
      data: encodeAbiParameters(
        [{ type: "uint256" }, { type: "address" }, { type: "uint64" }, { type: "bool" }, { type: "bytes4" }],
        [BigInt(i), player, nonce, nonce !== 99n, "0x00000000"],
      ),
    })),
  }),
  readContract: async () => future(),
};
const walletClient = {
  account,
  writeContract: async ({ args }: { args: [Move[]] }) => {
    sent.push(args[0].map((m) => m.nonce));
    return `0x${"ab".repeat(32)}`;
  },
};

let dir: string, server: Server, base: string, relayer: Relayer;
before(async () => {
  dir = await mkdtemp(join(tmpdir(), "fd-"));
  const budget = new Budget(10n ** 18n);
  const blobs = new BlobStore(join(dir, "blobs"));
  relayer = new Relayer({ contract, chainId, publicClient: publicClient as never, walletClient: walletClient as never, budget, blobs });
  server = createRelayerServer({
    prompts: new PromptVotes("/dev/null"),
    modelRooms: new ModelRooms("/dev/null"),
    modelAvailable: true,
    relayer, blobs, budget, stats: new Stats(), reports: new Reports(join(dir, "r.jsonl")), votes: new Votes(join(dir, "v.jsonl")),
    publicClient: publicClient as never, walletClient: walletClient as never, contract, chainId,
    publicRpcUrl: "http://rpc.invalid", allowedOrigins: ["http://app.test"], trustProxy: false,
  });
  await new Promise<void>((r) => server.listen(0, r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => server.close());

const post = (path: string, body: unknown) =>
  fetch(base + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

test("forged, tampered and expired moves never enter the queue", async () => {
  const good = await signed();
  await assert.rejects(relayer.enqueue({ ...good, target: 2n }), BadRequest);
  await assert.rejects(relayer.enqueue({ ...good, sessionKey: player }), BadRequest);
  await assert.rejects(relayer.enqueue(await signed({ deadline: 1n })), BadRequest);
});

test("a batch of 12 goes out as one transaction and each move gets its own result", async () => {
  const ids = await Promise.all([1n, 2n, 3n, 4n, 5n, 6n, 7n, 8n, 9n, 10n, 11n, 99n].map(async (nonce) => relayer.enqueue(await signed({ nonce }))));
  await assert.rejects(relayer.enqueue(await signed({ nonce: 1n })), /already queued/);
  await relayer.flush();
  await relayer.idle();
  assert.equal(sent.length, 1);
  assert.equal(sent[0]!.length, 12);
  assert.equal(relayer.status(ids[0]!)!.status, "applied");
  // A move rejected inside a batch gets exactly one more try.
  assert.equal(relayer.status(ids[11]!)!.status, "queued");
  await relayer.flush();
  await relayer.idle();
  assert.equal(relayer.status(ids[11]!)!.status, "failed");
});

test("drawing moves are capped per batch by their compute cost", async () => {
  sent.length = 0;
  for (let n = 0n; n < 9n; n++) await relayer.enqueue(await signed({ nonce: 100n + n, kind: 6 }));
  await relayer.flush();
  await relayer.idle();
  await relayer.flush();
  await relayer.idle();
  assert.deepEqual(sent.map((s) => s.length), [6, 3]);
});

test("a batch over the transaction gas cap is split and nothing is lost", async () => {
  sent.length = 0;
  gasPerMove = 7_000_000n;
  const ids = await Promise.all([200n, 201n, 202n].map(async (nonce) => relayer.enqueue(await signed({ nonce }))));
  await relayer.flush();
  await relayer.idle();
  await relayer.flush();
  await relayer.idle();
  gasPerMove = 80_000n;
  assert.deepEqual(sent.map((s) => s.length), [2, 1]);
  assert.ok(ids.every((id) => relayer.status(id)!.status === "applied"));
});

test("a simulation that errors unexpectedly fails the batch without sending", async () => {
  sent.length = 0;
  rejectNonce = 500n;
  const id = await relayer.enqueue(await signed({ nonce: 500n }));
  await relayer.flush();
  await relayer.idle();
  assert.equal(relayer.status(id)!.status, "failed");
  assert.equal(sent.length, 0);
});

test("a batch is filled by compute cost across kinds", async () => {
  sent.length = 0;
  // six drawings and one word page are 18.55M units; a second page would pass 19M
  for (let n = 0n; n < 8n; n++) await relayer.enqueue(await signed({ nonce: 300n + n, kind: n < 6n ? 6 : 5 }));
  await relayer.flush();
  await relayer.flush();
  await relayer.idle();
  assert.deepEqual(sent.map((s) => s.length), [7, 1]);
});

test("the next batch goes out while earlier ones are unmined, up to the limit", async () => {
  const held: (() => void)[] = [];
  let sends = 0;
  const slow = new Relayer({
    contract, chainId, budget: new Budget(10n ** 18n), blobs: new BlobStore(join(dir, "blobs2")), maxMoves: 1, maxInFlight: 2,
    walletClient: { account, writeContract: async () => { sends++; return `0x${"cd".repeat(32)}`; } } as never,
    publicClient: {
      ...publicClient,
      waitForTransactionReceipt: () => new Promise((resolve) => held.push(() => resolve({
        status: "reverted", gasUsed: 1n, effectiveGasPrice: 1n, logs: [],
      }))),
    } as never,
  });
  const ids = [];
  for (const nonce of [400n, 401n, 402n]) ids.push(await slow.enqueue(await signed({ nonce })));
  for (let i = 0; i < 3; i++) await slow.flush();
  assert.equal(sends, 2);
  assert.equal(slow.status(ids[0]!)!.status, "sent");
  // a reverted batch is tried once more, and only once
  held.splice(0).forEach((mine) => mine());
  await slow.idle();
  assert.equal(slow.status(ids[0]!)!.status, "queued");
  for (let i = 0; i < 6; i++) {
    await slow.flush();
    held.splice(0).forEach((mine) => mine());
    await slow.idle();
  }
  assert.ok(ids.every((id) => slow.status(id)!.status === "failed"));
  assert.equal(sends, 6);
});

test("HTTP surface rejects junk and serves only known routes", async () => {
  assert.equal((await post("/v1/moves", { move: { player: "nope" } })).status, 400);
  assert.equal((await post("/v1/moves", "x".repeat(40_000))).status, 400);
  assert.equal((await fetch(base + "/v1/blobs/..%2F..%2Fetc%2Fpasswd")).status, 404);
  assert.equal((await fetch(base + "/v1/nothing")).status, 404);
  const cfg = await fetch(base + "/v1/config", { headers: { origin: "http://evil.test" } });
  assert.equal(cfg.headers.get("access-control-allow-origin"), null);
});

test("a page hides only after three distinct reporters", () => {
  const r = new Reports(join(dir, "r2.jsonl"));
  return (async () => {
    await r.add("1:1", "a", "x");
    await r.add("1:1", "a", "x");
    await r.add("1:1", "b", "x");
    assert.deepEqual(r.hidden(), []);
    await r.add("1:1", "c", "x");
    assert.deepEqual(r.hidden(), ["1:1"]);
  })();
});

test("parsers and limits", async () => {
  const m = await signed();
  const wire = JSON.parse(JSON.stringify(m, (_, v) => (typeof v === "bigint" ? v.toString() : v)));
  assert.deepEqual(parseMove(wire), m);
  assert.throws(() => parseMove({ ...wire, nonce: "-1" }), BadRequest);
  assert.throws(() => parseMove({ ...wire, handles: ["0x12"] }), BadRequest);
  const limit = new RateLimit(2, 1);
  assert.deepEqual([limit.take("a", 0), limit.take("a", 0), limit.take("a", 0), limit.take("a", 1000)], [true, true, false, true]);
  const budget = new Budget(100n);
  budget.record(90n);
  assert.equal(budget.allows(20n), false);
});

test("over HTTP a key cannot play as its own player, and the relayer cannot be named as player", async () => {
  const self = await signed({ player: session.address });
  const res = await fetch(`${base}/v1/moves`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ move: self }, (_, v) => (typeof v === "bigint" ? v.toString() : v)),
  });
  assert.equal(res.status, 400);
  await assert.rejects(relayer.enqueue(await signed({ player: account.address })), BadRequest);
});
