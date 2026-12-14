import { zeroAddress, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { inviteTypes } from "../../../shared/src/codec.ts";
import type { Address } from "./types.ts";

type Domain = { name: string; version: string; chainId: number; verifyingContract: Hex };

/*
 * An invite secret is a private key that travels in the link's fragment. The room stores its address,
 * and each joiner sends a signature naming themselves, so the key itself never reaches the chain.
 */
const isKey = (secret: string) => /^0x[0-9a-fA-F]{64}$/.test(secret);

/** The address a room stores for this secret; zero for an open room. */
export const inviteAddress = (secret: string): Address =>
  isKey(secret) ? privateKeyToAccount(secret as Hex).address : zeroAddress;

export function inviteSignature(secret: string, domain: Domain, roomId: bigint, player: Address): Promise<Hex> {
  if (!isKey(secret)) return Promise.resolve("0x");
  return privateKeyToAccount(secret as Hex).signTypedData({
    domain, types: inviteTypes, primaryType: "Invite", message: { roomId, player },
  });
}
