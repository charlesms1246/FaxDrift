/** Thin wrapper over the FHE SDK for server-side accounts (keeper and bots). */
import { ZamaSDK } from "@zama-fhe/sdk";
import { hardhat, sepolia } from "@zama-fhe/sdk/chains";
import { cleartext } from "@zama-fhe/sdk/cleartext";
import { node } from "@zama-fhe/sdk/node";
import { createConfig } from "@zama-fhe/sdk/viem";
import type { Hex, PublicClient, WalletClient } from "viem";

export type EncryptValue =
  | { type: "eaddress"; value: Hex }
  | { type: "euint64" | "euint128"; value: bigint };

export interface Fhe {
  encrypt(values: EncryptValue[], userAddress: Hex): Promise<{ handles: Hex[]; inputProof: Hex }>;
  decrypt(handles: Hex[]): Promise<bigint[]>;
  publicDecrypt(handles: Hex[]): Promise<{ cleartexts: Hex; proof: Hex }>;
}

export function createFhe(opts: { publicClient: PublicClient; walletClient: WalletClient; contract: Hex; rpcUrl: string; local: boolean }): Fhe {
  const chain = { ...(opts.local ? hardhat : sepolia), network: opts.rpcUrl };
  const config = createConfig({
    chains: [chain],
    publicClient: opts.publicClient,
    walletClient: opts.walletClient,
    relayers: { [chain.id]: opts.local ? cleartext() : node() },
  } as never);
  const sdk = new ZamaSDK(config);
  return {
    async encrypt(values, userAddress) {
      const r = await sdk.encrypt({ values, contractAddress: opts.contract, userAddress });
      return { handles: [...r.encryptedValues] as Hex[], inputProof: r.inputProof };
    },
    async decrypt(handles) {
      await sdk.permits.grantPermit([opts.contract]);
      const out = await sdk.decryption.decryptValues(handles.map((encryptedValue) => ({ encryptedValue, contractAddress: opts.contract })));
      return handles.map((h) => BigInt(out[h] as bigint));
    },
    async publicDecrypt(handles) {
      const r = await sdk.decryption.decryptPublicValues(handles);
      return { cleartexts: r.abiEncodedClearValues, proof: r.decryptionProof };
    },
  };
}
