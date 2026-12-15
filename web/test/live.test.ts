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

function world(activates: boolean, keeperWins = false, keeperArrives?: () => boolean) {
  const calls: string[] = [];
  let paid = zero, active = false, operator = false;
  const deps = {
    keeperWaitMs: keeperArrives ? 100 : 0, pollMs: 0,
    chainId: 31337, contract: game,
    read: async (fn: string) => {
      if (fn === "reward") return [token, 1n, 1n];
      // The keeper resolves the payment after the first look at it.
      if (keeperArrives && paid !== zero && keeperArrives()) { paid = zero; active = activates; }
      return [active, false, 5n, paid];
    },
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
  it("leaves the wallet alone when the keeper activates while it waits", async () => {
    let asked = 0;
    const { live, calls } = world(true, false, () => ++asked > 1);
    await live.payRoom("1", () => {});
    expect(calls).toEqual(["setOperator", "payRoom"]);
  });
  it("says so when no tokens moved", async () => {
    const { live } = world(false);
    await expect(live.payRoom("1", () => {})).rejects.toThrow("No tokens moved");
  });
});
