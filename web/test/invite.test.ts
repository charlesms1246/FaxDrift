import { recoverTypedDataAddress, zeroAddress } from "viem";
import { generatePrivateKey } from "viem/accounts";
import { describe, expect, it } from "vitest";
import { eip712Domain, inviteTypes } from "../../shared/src/codec.ts";
import { inviteAddress, inviteSignature } from "../src/game/invite.ts";

const domain = eip712Domain(31337, "0x2222222222222222222222222222222222222222");
const player = "0x1111111111111111111111111111111111111111";

describe("invites", () => {
  it("signs for one player and one room without exposing the key", async () => {
    const secret = generatePrivateKey();
    const signature = await inviteSignature(secret, domain, 7n, player);
    expect(signature).not.toContain(secret.slice(2));
    const signer = await recoverTypedDataAddress({ domain, types: inviteTypes, primaryType: "Invite", message: { roomId: 7n, player }, signature });
    expect(signer).toBe(inviteAddress(secret));
    const other = await recoverTypedDataAddress({ domain, types: inviteTypes, primaryType: "Invite", message: { roomId: 8n, player }, signature });
    expect(other).not.toBe(signer);
  });
  it("treats no secret, or a mangled one, as an open room", async () => {
    expect(inviteAddress("")).toBe(zeroAddress);
    expect(await inviteSignature("nonsense", domain, 1n, player)).toBe("0x");
  });
});
