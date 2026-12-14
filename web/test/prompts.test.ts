import { recoverTypedDataAddress, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { describe, expect, it } from "vitest";
import { eip712Domain, packWords, promptTypes } from "../../shared/src/codec.ts";
import type { ChainDeps, Wallet } from "../src/game/chain.ts";
import { LiveChain } from "../src/game/live.ts";
import { matchWords } from "../src/game/search.ts";

const contract = "0x2222222222222222222222222222222222222222";
const me = "0x1111111111111111111111111111111111111111";
const domain = eip712Domain(31337, contract);

describe("community prompts", () => {
  it("signs the vote with the play key over the packed words", async () => {
    const key = generatePrivateKey();
    let sent: { voter: Hex; sessionKey: Hex; day: number; words: number[]; sig: Hex } | undefined;
    const deps = { api: { votePrompt: async (b: typeof sent) => { sent = b; } } } as unknown as ChainDeps;
    const live = new LiveChain(deps, () => ({ address: me }) as unknown as Wallet, () => domain, async () => key);
    await live.votePrompt(20_000, [7, 3]);
    const { voter, sessionKey, day, sig } = sent!;
    expect(sessionKey).toBe(privateKeyToAccount(key).address);
    const signer = await recoverTypedDataAddress({
      domain, types: promptTypes, primaryType: "PromptVote", message: { voter, sessionKey, day, words: packWords([7, 3]) }, signature: sig,
    });
    expect(signer).toBe(sessionKey);
  });

  it("drops rows the relayer made up", async () => {
    const rows = [{ words: [1], votes: 2 }, { words: [9999], votes: 1 }, { words: "x", votes: 1 }, { words: [], votes: 1 }];
    const deps = { api: { prompts: async () => ({ day: 5, rows }) } } as unknown as ChainDeps;
    const live = new LiveChain(deps, () => ({ address: me }) as unknown as Wallet, () => domain);
    expect(await live.prompts()).toEqual({ day: 5, rows: [{ words: [1], votes: 2 }] });
  });

  it("offers each word once and not those already picked", () => {
    const words = ["cat", "car", "cat", "dog", "cart"];
    expect(matchWords(words, "ca", [1])).toEqual([0, 4]);
    expect(matchWords(words, " ", [])).toEqual([]);
  });
});
