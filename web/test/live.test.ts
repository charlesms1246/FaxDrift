import { describe, expect, it } from "vitest";
import { hitStreak } from "../src/game/streak.ts";
import { LiveChain } from "../src/game/live.ts";
import type { ChainDeps, Wallet } from "../src/game/chain.ts";
import type { PrintedChain } from "../src/game/types.ts";

const me = "0x1111111111111111111111111111111111111111";
const game = "0x2222222222222222222222222222222222222222";
const token = "0x3333333333333333333333333333333333333333";
const zero = `0x${"0".repeat(64)}`;
const handle = `0x${"a".repeat(64)}`;

describe("streak", () => {
  const drawing = (words: number[]) => ({ step: 1, drawer: me, card: [1, 2, 3], strokes: null, readings: [{ player: me, words }] });
  it("stops at the first miss", () => {
    const chain = { promptWords: [2], drawings: [drawing([2]), drawing([3]), drawing([2])] } as unknown as PrintedChain;
    expect(hitStreak(chain)).toBe(1);
  });
});

function world(activates: boolean, keeperWins = false) {
  const calls: string[] = [];
  let paid = zero, active = false, operator = false;
  const deps = {
    chainId: 31337, contract: game,
    read: async (fn: string) => (fn === "reward" ? [token, 1n, 1n] : [active, false, 5n, paid]),
    readAt: async () => operator,
    fhe: { publicDecrypt: async () => ({ values: [1n], encoded: "0x01", proof: "0x02" }) },
  } as unknown as ChainDeps;
  const wallet = {
    address: me,
    write: async (_to: string, _abi: unknown, fn: string) => {
      calls.push(fn);
      if (fn === "setOperator") operator = true;
      if (fn === "payRoom") paid = handle;
      if (fn === "activateRoom") {
        paid = zero; active = activates;
        if (keeperWins) throw new Error("NothingPending");
      }
      return [];
    },
  } as unknown as Wallet;
  return { live: new LiveChain(deps, () => wallet, () => ({ name: "", version: "", chainId: 1, verifyingContract: game })), calls };
}

describe("paid rooms", () => {
  it("approves, pays, then activates with the proof", async () => {
    const { live, calls } = world(true);
    await live.payRoom("1", () => {});
    expect(calls).toEqual(["setOperator", "payRoom", "activateRoom"]);
  });
  it("succeeds when the keeper activated first", async () => {
    const { live } = world(true, true);
    await expect(live.payRoom("1", () => {})).resolves.toBeUndefined();
  });
  it("says so when no tokens moved", async () => {
    const { live } = world(false);
    await expect(live.payRoom("1", () => {})).rejects.toThrow("No tokens moved");
  });
});
