import { encodeEventTopics, zeroAddress, type Hex, type Log } from "viem";
import { describe, expect, it } from "vitest";
import { tokenAbi } from "../src/game/abi.ts";
import { parseAmount } from "../src/game/amount.ts";
import type { ChainDeps, Wallet } from "../src/game/chain.ts";
import { communitySecret, normalizeCode } from "../src/game/community.ts";
import { inviteAddress } from "../src/game/invite.ts";
import { LiveChain } from "../src/game/live.ts";
import { FEATURES } from "../src/config.ts";

const me = "0x1111111111111111111111111111111111111111";
const friend = "0x4444444444444444444444444444444444444444";
const token = "0x3333333333333333333333333333333333333333";
const h = (c: string) => `0x${c.repeat(64)}` as Hex;

function live(over: { moved?: bigint; rooms?: Hex[] } = {}) {
  const written: unknown[][] = [];
  const encryptedFor: (string | undefined)[] = [];
  const deps = {
    contract: "0x2222222222222222222222222222222222222222",
    read: async (fn: string, args: bigint[] = []) => {
      if (fn === "reward") return [token, 1n, 1n];
      if (fn === "roomCount") return BigInt(over.rooms?.length ?? 0);
      if (fn === "roomShape") return [false, 4];
      return { creator: friend, seats: 4, joined: 4, round: 4, inviteKey: over.rooms![Number(args[0]) - 1] };
    },
    readAt: async () => h("b"),
    fhe: {
      encrypt: async (_v: unknown, _u: string, to?: string) => { encryptedFor.push(to); return { handles: [h("c")], inputProof: "0x01" }; },
      userDecrypt: async () => [over.moved ?? 1n],
    },
  } as unknown as ChainDeps;
  const wallet = {
    address: me,
    write: async (...call: unknown[]) => {
      written.push(call);
      return [{ address: token, data: "0x", topics: encodeEventTopics({ abi: tokenAbi, eventName: "ConfidentialTransfer", args: { from: me, to: friend, amount: h("d") } }) }] as unknown as Log[];
    },
  } as unknown as Wallet;
  return { chain: new LiveChain(deps, () => wallet, () => ({ name: "", version: "", chainId: 1, verifyingContract: token })), written, encryptedFor };
}

describe("tips", () => {
  it("encrypts for the token and sends from the wallet", async () => {
    const { chain, written, encryptedFor } = live();
    await chain.tip(friend, 5n, () => {});
    expect(encryptedFor).toEqual([token]);
    expect(written).toHaveLength(1);
  });
  it("says so when nothing moved", async () => {
    await expect(live({ moved: 0n }).chain.tip(friend, 5n, () => {})).rejects.toThrow("balance is too low");
  });
  it("refuses a tip to yourself before touching the wallet", async () => {
    const { chain, written } = live();
    await expect(chain.tip(me, 5n, () => {})).rejects.toThrow("someone else");
    expect(written).toEqual([]);
  });
  it("parses amounts exactly", () => {
    expect(parseAmount("1.5")).toBe(1_500_000n);
    expect(parseAmount("0.000001")).toBe(1n);
    for (const bad of ["", "0", "-1", "1e3", "1.0000001", "abc"]) expect(parseAmount(bad)).toBeNull();
  });
});

describe("community rooms", () => {
  it("treats spellings of one code alike and rejects weak ones", () => {
    expect(normalizeCode("  Friday Club ")).toBe("friday-club");
    expect(normalizeCode("abc")).toBeNull();
    expect(normalizeCode("<script>")).toBeNull();
  });
  it("lists only the rooms under the code, newest first", async () => {
    const mine = inviteAddress(communitySecret("friday-club"));
    const { chain } = live({ rooms: [mine, zeroAddress, mine] });
    const rooms = await chain.communityRooms(communitySecret("friday-club"));
    expect(rooms.map((r) => r.id)).toEqual(["3", "1"]);
  });
});

describe("unbuilt features", () => {
  it("stay locked", () => {
    for (const f of ["oddOneOut", "lossyFax", "communityPrompts", "badges", "seasonPrizes", "notifications", "modelBots", "drawingProof", "discord", "notion"] as const) {
      expect(FEATURES[f]).toBe(false);
    }
  });
});
