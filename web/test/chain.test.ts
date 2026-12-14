import { bounceReason } from "../src/game/chain.ts";
import { bytesToHex, encodeAbiParameters, encodeEventTopics, keccak256, recoverTypedDataAddress, type Hex, type Log } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { describe, expect, it } from "vitest";
import { eip712Domain, MoveKind, moveMessage, moveTypes, packWords, unpackCard, type Move } from "../../shared/src/codec.ts";
import { seal } from "../../shared/src/seal.ts";
import { encodeStrokes } from "../../shared/src/strokes.ts";
import { gameAbi } from "../src/game/abi.ts";
import { ChainGame, type ChainDeps, type FheInput } from "../src/game/chain.ts";
import { doodle } from "../src/game/doodle.ts";
import type { RelayerApi } from "../src/game/relayer.ts";

const contract = "0x1111111111111111111111111111111111111111";
const owner = privateKeyToAccount(generatePrivateKey());
const h = (n: number) => `0x${n.toString(16).padStart(64, "0")}` as Hex;
const ZERO = h(0);
const page = (over: object = {}) => ({
  author: owner.address, submitted: false, sealedHash: ZERO, words: ZERO, key: ZERO, card: ZERO, slotMask: ZERO, ...over,
});
const cardOf = (ids: number[]) => ids.reduce((v, id, i) => v | (BigInt(id) << BigInt(12 * i)), 0n);
const quiet = () => {};

async function world() {
  const strokes = doodle(5);
  const { key, sealed } = await seal(encodeStrokes(strokes));
  const blob = bytesToHex(sealed);
  const clear: Record<string, bigint> = {
    [h(1)]: cardOf([1, 2, 3, 4, 5, 6, 7, 8]), [h(2)]: packWords([2, 5]), [h(3)]: 0b10110n,
    [h(4)]: cardOf([9, 2, 5, 10, 11, 12, 13, 14]), [h(5)]: key, [h(6)]: packWords([2]),
  };
  const pages = [
    page({ submitted: true, card: h(1), words: h(2) }),
    page({ submitted: true, card: h(4), key: h(5), slotMask: h(3), sealedHash: keccak256(sealed) }),
    page({ submitted: true, words: h(6) }),
  ];
  const sent: Move[] = [];
  const direct: Move[] = [];
  const written: string[] = [];
  const encrypted: FheInput[][] = [];
  const state = {
    blob, onChain: blob, settled: true, chainStep: 1, relayer: "0x2222222222222222222222222222222222222222" as Hex | null, user: "" as string, handles: [h(1), h(2), h(3), h(4), h(5), h(6)],
    points: [{ player: owner.address as string, relay: 2, rarity: 0 }],
    lies: false, roomId: 0n, lossy: false, code: [ZERO, ZERO, ZERO, ZERO] as Hex[], revoked: false, relayerRevokes: true,
  };
  const storage = new Map<string, string>();
  const api = {
    delegate: async () => h(99), revoke: async () => { state.revoked ||= state.relayerRevokes; return h(99); }, move: async (m: Move) => String(sent.push(m)),
    status: async () => ({ status: "applied", txHash: h(100) }), blob: async () => state.blob,
  } as unknown as RelayerApi;
  const deps: ChainDeps = {
    chainId: 31337, contract, api, pollMs: 0,
    storage: { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => void storage.set(k, v), removeItem: (k) => void storage.delete(k) },
    fhe: {
      encrypt: async (values, user) => { encrypted.push(values); state.user = user; return { handles: values.map((_, i) => h(200 + i)), inputProof: "0x12" }; },
      userDecrypt: async (handles) => handles.map((x) => clear[x]!),
      publicDecrypt: async (handles) => ({ values: handles.map((x) => clear[x]!), encoded: "0x", proof: "0x" }),
    },
    read: async (fn, args = []) => {
      if (fn === "delegationExpiry") return 0n;
      if (fn === "sessionRevoked") return state.revoked;
      if (fn === "holdOf") return { chainId: 0n, step: 0, expiry: 0 };
      if (fn === "chain") return { roomId: state.roomId, length: 3, printed: true, settled: state.settled, dictHash: h(7) };
      if (fn === "page") return pages[Number(args[1])];
      if (fn === "handlesOf") return state.handles;
      if (fn === "sideReadings") return [];
      if (fn === "room") return { lossy: state.lossy };
      if (fn === "codeOf") return state.code;
      throw new Error(`unexpected ${fn}`);
    },
    readAt: async () => { throw new Error("unexpected"); },
    chainTime: async () => 0,
    receiptLogs: async (): Promise<Log[]> => [...(state.lies ? [] : sent.slice(-1).map((m) => ({
      address: contract,
      topics: encodeEventTopics({ abi: gameAbi, eventName: "MoveResult" }),
      data: encodeAbiParameters(
        [{ type: "uint256" }, { type: "address" }, { type: "uint64" }, { type: "bool" }, { type: "bytes4" }],
        [0n, m.player, m.nonce, true, "0x00000000"],
      ),
    } as unknown as Log))), {
      address: contract,
      topics: encodeEventTopics({ abi: gameAbi, eventName: "TurnTaken", args: { chainId: 1n, player: owner.address } }),
      data: encodeAbiParameters([{ type: "uint8" }, { type: "uint64" }], [state.chainStep, BigInt(Math.floor(Date.now() / 1000) + 600)]),
    } as unknown as Log],
    verifyKms: async () => true,
    emittedPoints: async () => state.points,
    relayerAddress: async () => state.relayer,
    sealedFromChain: async () => state.onChain,
    connectWallet: async () => ({
      address: owner.address, signTypedData: (d) => owner.signTypedData(d as never), write: async (_to, _abi, fn, args) => { if (fn === "applyMove") direct.push(args[0] as Move); if (fn === "revoke") state.revoked = true; written.push(fn); return []; },
    }),
  };
  const game = new ChainGame(deps);
  await game.connect(quiet);
  return { clear, game, written, direct, sent, encrypted, state, strokes, pages, storage };
}

describe("chain game", () => {
  it("binds a drawing to its owner, seals it and signs with the play key", async () => {
    const { game, sent, encrypted, strokes } = await world();
    const turn = await game.takeTurn("0", quiet);
    expect(turn).toMatchObject({ kind: "draw", words: [2, 5], slotMask: 0b10110 });
    await game.submitDrawing(turn, strokes, quiet);

    const move = sent.at(-1)!;
    expect(move.kind).toBe(MoveKind.SubmitDrawing);
    const [who, , real] = encrypted.at(-1)!;
    expect(who).toEqual({ type: "eaddress", value: owner.address });
    const slots = unpackCard(real!.value as bigint);
    expect([slots[1], slots[2]]).toEqual([2, 5]);
    expect(move.sealedDrawing).not.toBe("0x");
    const signer = await recoverTypedDataAddress({
      domain: eip712Domain(31337, contract), types: moveTypes, primaryType: "Move",
      message: moveMessage(move), signature: move.sig,
    });
    expect(signer).toBe(move.sessionKey);
    expect(signer).not.toBe(owner.address);
  });

  it("assembles a print and passes its checks", async () => {
    const { game } = await world();
    const roll = await game.print("1");
    expect(roll.promptWords).toEqual([2, 5]);
    expect(roll.drawings[0]!.readings).toEqual([{ player: owner.address, words: [2] }]);
    expect(roll.drawings[0]!.strokes!.length).toBeGreaterThan(0);
    const checks = await game.verify("1");
    expect(checks.filter((c) => !c.ok)).toEqual([]);
  });

  it("flags scores that differ from the Points events", async () => {
    const { game, state } = await world();
    state.points = [{ player: owner.address, relay: 9, rarity: 0 }];
    const failed = (await game.verify("1")).filter((c) => !c.ok);
    expect(failed.map((c) => c.label)).toEqual(["Scores recomputed here match the Points events"]);
  });

  it("copes with a card and mask that were never revealed", async () => {
    const { game, state, pages } = await world();
    pages[2] = page();
    state.handles = [h(1), h(2), h(5)];
    const roll = await game.print("1");
    expect(roll.drawings[0]).toMatchObject({ card: [], readings: [] });
    expect(roll.drawings[0]!.strokes).not.toBeNull();
  });

  it("refuses drawing bytes that do not match the chain", async () => {
    const { game, state } = await world();
    const bad = `${state.blob.slice(0, -2)}${state.blob.endsWith("00") ? "01" : "00"}` as Hex;
    state.blob = bad;
    state.onChain = bad;
    expect((await game.print("1")).drawings[0]!.strokes).toBeNull();
    expect((await game.verify("1")).some((c) => !c.ok)).toBe(true);
  });

  it("falls back to the chain when the relayer's copy is wrong, and verifies from the chain", async () => {
    const { game, state } = await world();
    state.blob = "0x00";
    expect((await game.print("1")).drawings[0]!.strokes).not.toBeNull();
    expect((await game.verify("1")).every((c) => c.ok)).toBe(true);
  });

  it("sends from the player's own wallet when the relayer is down", async () => {
    const { game, state, sent, direct, strokes } = await world();
    const turn = await game.takeTurn("0", quiet);
    state.relayer = null;
    await game.submitDrawing(turn, strokes, quiet);
    expect(state.user).toBe(owner.address);
    expect(direct).toHaveLength(1);
    expect(direct[0]).toMatchObject({ player: owner.address, sessionKey: owner.address, sig: "0x" });
    expect(sent).toHaveLength(1);
  });
});

describe("a prompt written by the contract", () => {
  it("scores no relay in a pool, but still does in a team room", async () => {
    for (const [roomId, house] of [[0n, true], [4n, false]] as const) {
      const { game, state, pages } = await world();
      state.roomId = roomId;
      pages[0] = page({ submitted: true, author: contract, card: h(1), words: h(2) });
      expect(await game.print("1")).toMatchObject({ byGame: true, house });
    }
  });
});

describe("a Lossy Fax room", () => {
  it("submits the drawing as four encrypted words and nothing sealed", async () => {
    const { game, sent, encrypted, strokes, state } = await world();
    Object.assign(state, { roomId: 4n, lossy: true });
    const turn = await game.takeTurn("0", quiet);
    await game.submitDrawing(turn, strokes, quiet);
    expect(sent.at(-1)).toMatchObject({ kind: MoveKind.SubmitCode, sealedDrawing: "0x" });
    expect(encrypted.at(-1)!.map((v) => v.type)).toEqual(["eaddress", "euint256", "euint256", "euint256", "euint256", "euint128"]);
  });

  it("reads and prints the code, although the page has no sealed drawing", async () => {
    const { game, state, pages, clear } = await world();
    const code = [h(20), h(21), h(22), h(23)];
    code.forEach((handle, i) => { clear[handle] = BigInt(i + 1); });
    Object.assign(state, { roomId: 4n, lossy: true, code, chainStep: 2 });
    pages[1] = page({ submitted: true, card: h(4), slotMask: h(3) });
    expect(await game.takeTurn("0", quiet)).toMatchObject({ kind: "read", strokes: [], code: [1n, 2n, 3n, 4n] });
    expect((await game.print("1")).drawings[0]).toMatchObject({ strokes: null, code: [1n, 2n, 3n, 4n] });
  });
});

describe("an untrustworthy relayer", () => {
  it("cannot pass off a move that never happened", async () => {
    const { game, state } = await world();
    state.lies = true;
    await expect(game.joinRoom("1", "", quiet)).rejects.toThrow("not on-chain");
  });

  it("does not get a wallet transaction when it really revoked", async () => {
    const { game, written } = await world();
    await game.revokeSession();
    expect(written).toEqual([]);
  });

  it("is bypassed when it only claims to have revoked", async () => {
    const { game, state, written } = await world();
    state.relayerRevokes = false;
    await game.revokeSession();
    expect(written).toEqual(["revoke"]);
    expect(game.session()).toBeNull();
  });
});

describe("bounce reasons", () => {
  it("names a raw selector and passes unknown text through", () => {
    expect(bounceReason("0x203d82d8")).toContain("too late");
    expect(bounceReason("could not send, try again")).toBe("could not send, try again");
  });
});
