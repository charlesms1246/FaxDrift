import type { Hex } from "viem";
import { revokeTypes } from "../../../shared/src/codec.ts";
import { gameAbi } from "./abi.ts";
import type { ChainDeps, Wallet } from "./chain.ts";
import type { Address, Progress } from "./types.ts";

type Domain = { name: string; version: string; chainId: number; verifyingContract: Hex };

const revokeMessage = (domain: Domain, player: Address, sessionKey: Address) => ({
  domain, types: revokeTypes, primaryType: "Revoke" as const, message: { player, sessionKey },
});

async function viaRelayer(deps: ChainDeps, player: Address, sessionKey: Address, playerSig: Hex) {
  await deps.receiptLogs(await deps.api.revoke({ player, sessionKey, playerSig }));
}

/**
 * Revokes a play key and does not return until the chain says so. The relayer is only a shortcut: if it
 * fails or merely claims success, the wallet sends the revocation itself.
 */
export async function revokeKey(deps: ChainDeps, wallet: Wallet, domain: Domain, sessionKey: Address, progress: Progress) {
  const revoked = async () => (await deps.read("sessionRevoked", [wallet.address, sessionKey])) === true;
  progress("Sign in your wallet");
  const playerSig = await wallet.signTypedData(revokeMessage(domain, wallet.address, sessionKey));
  progress("Revoking the key");
  await viaRelayer(deps, wallet.address, sessionKey, playerSig).catch(() => {});
  if (await revoked()) return;
  progress("The relayer did not revoke it: confirm in your wallet, you pay the gas");
  await wallet.write(deps.contract, gameAbi, "revoke", [wallet.address, sessionKey, "0x"]);
  if (!(await revoked())) throw new Error("The key is still active. Try again");
}

/** Retires a replaced key that the chain still accepts. Best effort: it expires soon anyway. */
export async function retireKey(deps: ChainDeps, wallet: Wallet, domain: Domain, sessionKey: Address, progress: Progress) {
  progress("Sign to retire your old play key");
  try {
    await viaRelayer(deps, wallet.address, sessionKey, await wallet.signTypedData(revokeMessage(domain, wallet.address, sessionKey)));
  } catch {
    // declined or unreachable: the new key already works
  }
}
