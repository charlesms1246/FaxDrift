import { test } from "node:test";
import assert from "node:assert/strict";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import type { Hex } from "viem";
import { MoveKind, unpackCard, unpackWords, type Move } from "../../shared/src/codec.ts";
import { decodeStrokes } from "../../shared/src/strokes.ts";
import { open } from "../../shared/src/seal.ts";
import { botAllowance, BotRunner, scribble } from "../src/bots.ts";
import { Keeper } from "../src/keeper.ts";
import type { GameReader, PageView, RoomView, ChainView } from "../src/chain.ts";
import type { EncryptValue, Fhe } from "../src/fhe.ts";

const h = (n: bigint | number) => `0x${BigInt(n).toString(16).padStart(64, "0")}` as Hex;
const ZERO = h(0);
const human = "0x2222222222222222222222222222222222222222" as Hex;

function world(over: Partial<RoomView> = {}) {
  const room: RoomView = { creator: human, seats: 4, joined: 4, round: 0, deadline: 1000n, drawSecs: 90, readSecs: 45, botsAllowed: true, dictHash: ZERO, inviteKey: "0x0000000000000000000000000000000000000000", lossy: false, ...over };
  const chains = new Map<bigint, ChainView>();
  const pages = new Map<string, PageView>();
  const seats: Hex[] = [];
  const empty: PageView = { author: human, submitted: false, sealedHash: ZERO, words: ZERO, key: ZERO, card: ZERO, slotMask: ZERO };
  const game: GameReader = {
    roomCount: async () => 1n,
    chainCount: async () => BigInt(chains.size),
    room: async () => room,
    roomShape: async () => [false, room.seats],
    seatsOf: async () => seats,
    chainsOf: async () => [1n, 2n, 3n, 4n],
    chain: async (id) => chains.get(id) ?? chainView(),
    page: async (id, step) => pages.get(`${id}:${step}`) ?? empty,
    printable: async (id) => chains.get(id)!.complete,
    handlesOf: async (id) => [h(id)],
    codeOf: async () => [ZERO, ZERO, ZERO, ZERO],
  };
  return { room, chains, pages, seats, game, empty };
}

const chainView = (over: Partial<ChainView> = {}): ChainView => ({ roomId: 1n, poolId: 0n, length: 4, nextStep: 4, complete: true, printed: false, settled: false, dictHash: ZERO, ...over });

test("keeper advances only late, full rooms", async () => {
  const w = world();
  const calls: string[] = [];
  const keeper = new Keeper({ game: w.game, write: async (f) => void calls.push(f), publicDecrypt: async () => ({ cleartexts: "0x", proof: "0x" }), now: () => 999_000 });
  await keeper.tick();
  assert.equal(calls.length, 0);
  const late = new Keeper({ game: w.game, write: async (f) => void calls.push(f), publicDecrypt: async () => ({ cleartexts: "0x", proof: "0x" }), now: () => 2_000_000 });
  await late.tick();
  assert.deepEqual(calls, ["advance"]);
  w.room.joined = 3;
  await late.tick();
  assert.equal(calls.length, 1);
});

test("keeper prints, then finalizes several chains in one call, and skips settled ones", async () => {
  const w = world({ round: 4 });
  w.chains.set(1n, chainView());
  w.chains.set(2n, chainView({ printed: true }));
  w.chains.set(3n, chainView({ printed: true }));
  w.chains.set(4n, chainView({ settled: true, printed: true }));
  const calls: [string, readonly unknown[]][] = [];
  const keeper = new Keeper({ game: w.game, write: async (f, a) => void calls.push([f, a]), publicDecrypt: async (hs) => ({ cleartexts: hs[0]!, proof: "0x01" }) });
  await keeper.tick();
  assert.deepEqual(calls.map((c) => c[0]), ["printChain", "finalize"]);
  assert.deepEqual(calls[1]![1][0], [2n, 3n]);
  w.chains.set(1n, chainView({ printed: true }));
  calls.length = 0;
  await keeper.tick();
  assert.deepEqual(calls[0]![1][0], [1n]);
});

test("one failing chain does not stop the others", async () => {
  const w = world({ round: 4 });
  w.chains.set(1n, chainView({ printed: true }));
  w.chains.set(2n, chainView({ printed: true }));
  const done: unknown[] = [];
  const keeper = new Keeper({
    game: w.game, write: async (_, a) => void done.push(a[0]),
    publicDecrypt: async (hs) => { if (hs[0] === h(1)) throw new Error("relayer down"); return { cleartexts: "0x", proof: "0x" }; },
  });
  await keeper.tick();
  assert.deepEqual(done, [[2n]]);
});

function botSetup(w: ReturnType<typeof world>, clears: Map<Hex, bigint>, clock: { t: number }, floodSeats?: number) {
  const sent: Move[] = [];
  const encrypted: EncryptValue[][] = [];
  const fhe: Fhe = {
    encrypt: async (values) => { encrypted.push(values); return { handles: values.map((_, i) => h(i + 1)), inputProof: "0x01" }; },
    decrypt: async (hs) => hs.map((x) => clears.get(x) ?? 0n),
    publicDecrypt: async () => ({ cleartexts: "0x", proof: "0x" }),
  };
  const bots = [0, 1, 2].map(() => ({ account: privateKeyToAccount(generatePrivateKey()), fhe }));
  const runner = new BotRunner({
    game: w.game, bots, relayer: human, contract: human, chainId: 31337,
    submit: async (m) => void sent.push(m), drawing: async () => null, doodle: (word) => scribble(word), now: () => clock.t, floodSeats,
  });
  return { sent, encrypted, bots, runner };
}

test("bots take free seats only after a person has waited", async () => {
  const w = world({ joined: 1 });
  w.seats.push(human);
  const clock = { t: 0 };
  const { sent, runner } = botSetup(w, new Map(), clock);
  await runner.tick();
  assert.equal(sent.length, 0);
  clock.t = 31_000;
  await runner.tick();
  await runner.tick();
  assert.deepEqual(sent.map((m) => m.kind), [MoveKind.JoinRoom]);
});

test("bots never join private or bot-free rooms, or rooms with no person", async () => {
  for (const over of [{ inviteKey: human }, { botsAllowed: false }, { joined: 0 }]) {
    const w = world({ joined: 1, ...over });
    if (w.room.joined) w.seats.push(human);
    const clock = { t: 0 };
    const { sent, runner } = botSetup(w, new Map(), clock);
    await runner.tick();
    clock.t = 60_000;
    await runner.tick();
    assert.equal(sent.length, 0);
  }
});

test("bots write from their prompt card, then draw exactly what they received", async () => {
  const card = 8n * (1n << 84n) + 7n * (1n << 72n) + 6n * (1n << 60n) + 5n * (1n << 48n) + 4n * (1n << 36n) + 3n * (1n << 24n) + 2n * (1n << 12n) + 1n;
  const clears = new Map<Hex, bigint>([[h(100), card]]);
  const w = world();
  for (let c = 1; c <= 4; c++) w.pages.set(`${c}:0`, { ...w.empty, card: h(100) });
  const clock = { t: 0 };
  const s = botSetup(w, clears, clock);
  w.seats.push(human, ...s.bots.map((b) => b.account.address));
  await s.runner.tick();
  await s.runner.tick();
  assert.equal(s.sent.length, 3);
  for (const values of s.encrypted) {
    const words = unpackWords(values[1]!.value as bigint);
    assert.equal(words.length, 2);
    assert.ok(words.every((id) => unpackCard(card).includes(id)));
  }

  // Round 1: draw. The previous page holds two words; the mask opens slots 0, 1 and 3.
  w.room.round = 1;
  clears.set(h(200), (2n << 36n) | (9n << 12n) | 8n);
  clears.set(h(201), 0b1011n);
  for (let c = 1; c <= 4; c++) {
    w.pages.set(`${c}:0`, { ...w.empty, submitted: true, words: h(200) });
    w.pages.set(`${c}:1`, { ...w.empty, slotMask: h(201) });
  }
  s.sent.length = 0;
  s.encrypted.length = 0;
  await s.runner.tick();
  assert.equal(s.sent.length, 3);
  const [, key, real] = s.encrypted[0]!;
  const slots = unpackCard(real!.value as bigint);
  assert.deepEqual([slots[0], slots[1]], [8, 9]);
  const bytes = await open(key!.value as bigint, Buffer.from(s.sent[0]!.sealedDrawing.slice(2), "hex"));
  assert.ok(decodeStrokes(bytes).length > 0);
});

test("after the launch flood, bots hold one seat per five people", async () => {
  assert.deepEqual([botAllowance(0, 0), botAllowance(4, 0), botAllowance(5, 0), botAllowance(50, 0), botAllowance(3, 12)], [0, 0, 1, 10, 12]);
  const w = world({ joined: 1 });
  w.seats.push(human);
  const clock = { t: 0 };
  const { sent, runner } = botSetup(w, new Map(), clock, 0);
  await runner.tick();
  clock.t = 60_000;
  await runner.tick();
  assert.equal(sent.length, 0);
});

test("a finalize that does not fit is split", async () => {
  const w = world({ round: 4 });
  for (let i = 1n; i <= 4n; i++) w.chains.set(i, chainView({ printed: true }));
  const done: bigint[][] = [];
  const keeper = new Keeper({
    game: w.game, publicDecrypt: async () => ({ cleartexts: "0x", proof: "0x" }),
    write: async (_, a) => {
      const ids = a[0] as bigint[];
      if (ids.length > 2 || ids.includes(3n)) throw new Error("too big");
      done.push(ids);
    },
  });
  await keeper.tick();
  assert.deepEqual(done, [[1n, 2n], [4n]]);
});

test("in a team room only the two bots whose turn it is act, on their own team's chain", async () => {
  const w = world({ seats: 4, joined: 4, round: 2 });
  w.game.roomShape = async () => [true, 3];
  w.game.chainsOf = async () => [1n, 2n];
  const clock = { t: 0 };
  const s = botSetup(w, new Map(), clock);
  w.seats.push(s.bots[0]!.account.address, human, s.bots[1]!.account.address, s.bots[2]!.account.address);
  await s.runner.tick();
  assert.deepEqual(s.sent.map((m) => [m.player, m.target, m.step]), [
    [s.bots[1]!.account.address, 1n, 2],
    [s.bots[2]!.account.address, 2n, 2],
  ]);
});

test("in a lossy room a bot sends an encrypted code instead of sealed strokes", async () => {
  const w = world({ lossy: true, round: 1 });
  const s = botSetup(w, new Map(), { t: 0 });
  w.seats.push(human, ...s.bots.map((b) => b.account.address));
  await s.runner.tick();
  assert.ok(s.sent.length > 0);
  for (const m of s.sent) assert.deepEqual([m.kind, m.sealedDrawing], [MoveKind.SubmitCode, "0x"]);
});
