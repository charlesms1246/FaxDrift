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
  const encrypted: FheInput[][] = [];
  const state = { blob, settled: true, chainStep: 1 };
  const storage = new Map<string, string>();
  const api = {
    delegate: async () => h(99), revoke: async () => h(99), move: async (m: Move) => String(sent.push(m)),
    status: async () => ({ status: "applied", txHash: h(100) }), blob: async () => state.blob,
  } as unknown as RelayerApi;
  const deps: ChainDeps = {
    chainId: 31337, contract, api, pollMs: 0,
    storage: { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => void storage.set(k, v), removeItem: (k) => void storage.delete(k) },
    fhe: {
      encrypt: async (values) => { encrypted.push(values); return { handles: values.map((_, i) => h(200 + i)), inputProof: "0x12" }; },
      userDecrypt: async (handles) => handles.map((x) => clear[x]!),
      publicDecrypt: async (handles) => ({ values: handles.map((x) => clear[x]!), encoded: "0x", proof: "0x" }),
    },
    read: async (fn, args = []) => {
      if (fn === "delegationExpiry") return 0n;
      if (fn === "chain") return { length: 3, printed: true, settled: state.settled, dictHash: h(7) };
      if (fn === "page") return pages[Number(args[1])];
      if (fn === "handlesOf") return [h(1), h(2), h(3), h(4), h(5), h(6)];
      if (fn === "sideReadings") return [];
      throw new Error(`unexpected ${fn}`);
    },
    receiptLogs: async (): Promise<Log[]> => [{
      address: contract,
      topics: encodeEventTopics({ abi: gameAbi, eventName: "TurnTaken", args: { chainId: 1n, player: owner.address } }),
      data: encodeAbiParameters([{ type: "uint8" }, { type: "uint64" }], [state.chainStep, BigInt(Math.floor(Date.now() / 1000) + 600)]),
    } as unknown as Log],
    verifyKms: async () => true,
    connectWallet: async () => ({
      address: owner.address, signTypedData: (d) => owner.signTypedData(d as never), advance: async () => {},
    }),
  };
  const game = new ChainGame(deps);
  await game.connect(quiet);
  return { game, sent, encrypted, state, strokes, pages, storage };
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

  it("refuses drawing bytes that do not match the chain", async () => {
    const { game, state } = await world();
    state.blob = `${state.blob.slice(0, -2)}${state.blob.endsWith("00") ? "01" : "00"}` as Hex;
    expect((await game.print("1")).drawings[0]!.strokes).toBeNull();
    expect((await game.verify("1")).some((c) => !c.ok)).toBe(true);
  });
});
