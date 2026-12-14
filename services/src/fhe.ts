/** Thin wrapper over the FHE SDK for server-side accounts (keeper and bots). */
import { ZamaSDK } from "@zama-fhe/sdk";
import { hardhat, sepolia } from "@zama-fhe/sdk/chains";
import { cleartext } from "@zama-fhe/sdk/cleartext";
import { node } from "@zama-fhe/sdk/node";
import { createConfig } from "@zama-fhe/sdk/viem";
import type { Hex, PublicClient, WalletClient } from "viem";
import { localFheChain } from "../../shared/src/localchain.ts";
import { withTimeout } from "./loop.ts";

export type EncryptValue =
  | { type: "eaddress"; value: Hex }
  | { type: "euint64" | "euint128" | "euint256"; value: bigint };

export interface Fhe {
  encrypt(values: EncryptValue[], userAddress: Hex): Promise<{ handles: Hex[]; inputProof: Hex }>;
  decrypt(handles: Hex[]): Promise<bigint[]>;
  publicDecrypt(handles: Hex[]): Promise<{ cleartexts: Hex; proof: Hex }>;
}

export function createFhe(opts: { publicClient: PublicClient; walletClient: WalletClient; contract: Hex; rpcUrl: string; local: boolean }): Fhe {
  let ready: Promise<ZamaSDK> | undefined;
  const connect = async () => {
    const preset = { ...(opts.local ? hardhat : sepolia), network: opts.rpcUrl };
    const chain = opts.local ? await localFheChain(opts.publicClient, preset) : preset;
    return new ZamaSDK(createConfig({
      chains: [chain],
      publicClient: opts.publicClient,
      walletClient: opts.walletClient,
      relayers: { [chain.id]: opts.local ? cleartext() : node() },
    } as never));
  };
  // Retry on the next call if setting up fails.
  const sdk = () => (ready ??= connect().catch((e) => { ready = undefined; throw e; }));
  const client: Fhe = {
    async encrypt(values, userAddress) {
      const r = await (await sdk()).encrypt({ values, contractAddress: opts.contract, userAddress });
      return { handles: [...r.encryptedValues] as Hex[], inputProof: r.inputProof };
    },
    async decrypt(handles) {
      const zama = await sdk();
      await zama.permits.grantPermit([opts.contract]);
      const out = await zama.decryption.decryptValues(handles.map((encryptedValue) => ({ encryptedValue, contractAddress: opts.contract })));
      return handles.map((h) => BigInt(out[h] as bigint));
    },
    async publicDecrypt(handles) {
      const r = await (await sdk()).decryption.decryptPublicValues(handles);
      return { cleartexts: r.abiEncodedClearValues, proof: r.decryptionProof };
    },
  };
  // The SDK talks to remote services that can leave a request unanswered.
  const limit = <T>(label: string, work: Promise<T>) =>
    withTimeout(90_000, label, work).catch((e) => {
      ready = undefined;
      throw e;
    });
  return {
    encrypt: (values, userAddress) => limit("encrypt", client.encrypt(values, userAddress)),
    decrypt: (handles) => limit("decrypt", client.decrypt(handles)),
    publicDecrypt: (handles) => limit("public decrypt", client.publicDecrypt(handles)),
  };
}
