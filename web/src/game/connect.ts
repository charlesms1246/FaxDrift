import { ZamaSDK, cleartext } from "@zama-fhe/sdk";
import { hardhat, sepolia as fheSepolia } from "@zama-fhe/sdk/chains";
import { createConfig } from "@zama-fhe/sdk/viem";
import { web } from "@zama-fhe/sdk/web";
import {
  createPublicClient, createWalletClient, custom, getAddress, http, isAddress,
  type EIP1193Provider, type Hex, type PublicClient, type WalletClient,
} from "viem";
import { foundry, sepolia } from "viem/chains";
import { gameAbi, kmsAbi } from "./abi.ts";
import { ChainGame, type ChainDeps, type Fhe, type Wallet } from "./chain.ts";
import { relayerApi } from "./relayer.ts";

/** Test networks only. */
const NETWORKS = {
  [sepolia.id]: { viem: sepolia, fhe: fheSepolia, transport: () => web() },
  [foundry.id]: { viem: foundry, fhe: hardhat, transport: () => cleartext() },
} as const;

const toBig = (v: unknown) => {
  if (typeof v === "bigint" || typeof v === "number" || typeof v === "boolean") return BigInt(v);
  throw new Error("Unexpected decrypted value");
};

/** Reads the relayer's config and wires the chain-backed game. `pinned` overrides what the relayer claims. */
export async function connectChain(relayerUrl: string, pinned?: string): Promise<ChainGame> {
  const api = relayerApi(relayerUrl);
  const config = await api.config();
  const network = NETWORKS[Number(config.chainId) as keyof typeof NETWORKS];
  const { contract: claimed, relayer, rpcUrl } = config as Record<string, string>;
  if (!network || !claimed || !isAddress(claimed) || !relayer || !isAddress(relayer) || !/^https?:\/\//.test(rpcUrl ?? "")) {
    throw new Error("The relayer configuration is not usable");
  }
  if (pinned && getAddress(pinned) !== getAddress(claimed)) throw new Error("The relayer points at an unexpected contract");
  const contract = getAddress(claimed);
  const publicClient = createPublicClient({ chain: network.viem, transport: http(rpcUrl) }) as PublicClient;

  const sdkFor = (walletClient: WalletClient, ethereum?: EIP1193Provider) => {
    const options = {
      publicClient, walletClient, ...(ethereum ? { ethereum } : {}),
      chains: [network.fhe], relayers: { [network.fhe.id]: network.transport() },
    };
    return new ZamaSDK(createConfig(options as unknown as Parameters<typeof createConfig>[0]));
  };
  // Without a wallet the SDK can still do public decryption, which is all the Verify page needs.
  let sdk = sdkFor(createWalletClient({ chain: network.viem, transport: http(rpcUrl) }));

  const fhe: Fhe = {
    async encrypt(values) {
      const out = await sdk.encrypt({ values, contractAddress: contract, userAddress: getAddress(relayer) });
      return { handles: [...out.encryptedValues] as Hex[], inputProof: out.inputProof };
    },
    async userDecrypt(handles) {
      if (!(await sdk.permits.hasPermit([contract]))) await sdk.permits.grantPermit([contract]);
      const out = await sdk.decryption.decryptValues(handles.map((h) => ({ encryptedValue: h, contractAddress: contract })));
      return handles.map((h) => toBig(out[h]));
    },
    async publicDecrypt(handles) {
      const out = await sdk.decryption.decryptPublicValues(handles);
      return { values: handles.map((h) => toBig(out.clearValues[h])), encoded: out.abiEncodedClearValues, proof: out.decryptionProof };
    },
  };

  const connectWallet = async (): Promise<Wallet> => {
    const ethereum = (window as { ethereum?: EIP1193Provider }).ethereum;
    if (!ethereum) throw new Error("No wallet found in this browser");
    const [account] = await ethereum.request({ method: "eth_requestAccounts" });
    if (!account) throw new Error("No account was shared");
    const client = createWalletClient({ account, chain: network.viem, transport: custom(ethereum) });
    if ((await client.getChainId()) !== network.viem.id) await client.switchChain({ id: network.viem.id });
    sdk.dispose();
    sdk = sdkFor(client, ethereum);
    return {
      address: getAddress(account),
      signTypedData: (data) => client.signTypedData({ account, ...data } as never),
      advance: async (roomId) => {
        const hash = await client.writeContract({ address: contract, abi: gameAbi, functionName: "advance", args: [roomId] });
        await publicClient.waitForTransactionReceipt({ hash });
      },
    };
  };

  const deps: ChainDeps = {
    chainId: network.viem.id, contract, api, fhe, connectWallet, storage: localStorage,
    read: (functionName, args = []) => publicClient.readContract({ address: contract, abi: gameAbi, functionName, args } as never),
    receiptLogs: async (hash) => {
      const receipt = await publicClient.waitForTransactionReceipt({ hash });
      if (receipt.status !== "success") throw new Error("The transaction failed");
      return receipt.logs;
    },
    verifyKms: async (handles, encoded, proof) => {
      try {
        const { result } = await publicClient.simulateContract({
          address: network.fhe.kmsContractAddress as Hex, abi: kmsAbi,
          functionName: "verifyDecryptionEIP712KMSSignatures", args: [handles, encoded, proof],
        });
        return result;
      } catch {
        return false;
      }
    },
  };
  return new ChainGame(deps);
}
