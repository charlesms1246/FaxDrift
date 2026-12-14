import { recoverTypedDataAddress, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { describe, expect, it } from "vitest";
import { eip712Domain, modelBotsTypes } from "../../shared/src/codec.ts";
import type { ChainDeps, Wallet } from "../src/game/chain.ts";
import { LiveChain } from "../src/game/live.ts";

const me = "0x1111111111111111111111111111111111111111";
const domain = eip712Domain(31337, "0x2222222222222222222222222222222222222222");
const wallet = () => ({ address: me }) as unknown as Wallet;

describe("hosted model opt-in", () => {
  it("signs the room with the play key", async () => {
    const key = generatePrivateKey();
    let sent: { roomId: string; player: Hex; sessionKey: Hex; sig: Hex } | undefined;
    const deps = { api: { allowModelBots: async (b: typeof sent) => { sent = b; } } } as unknown as ChainDeps;
    await new LiveChain(deps, wallet, () => domain, async () => key).allowModelBots("9");
    const { roomId, player, sessionKey, sig } = sent!;
    expect([roomId, player, sessionKey]).toEqual(["9", me, privateKeyToAccount(key).address]);
    const signer = await recoverTypedDataAddress({
      domain, types: modelBotsTypes, primaryType: "ModelBots", message: { player, sessionKey, roomId: 9n }, signature: sig,
    });
    expect(signer).toBe(sessionKey);
  });

  it("treats anything but true as off", async () => {
    const deps = { api: { modelRoom: async () => ({ allowed: "yes", available: 1 }) } } as unknown as ChainDeps;
    expect(await new LiveChain(deps, wallet, () => domain).modelBots("1")).toEqual({ allowed: false, available: false });
  });
});
