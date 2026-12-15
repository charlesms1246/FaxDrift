import { ZamaSDK, cleartext } from "@zama-fhe/sdk";
import { hardhat, sepolia as fheSepolia } from "@zama-fhe/sdk/chains";
import { createConfig } from "@zama-fhe/sdk/viem";
import { web } from "@zama-fhe/sdk/web";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import {
  createPublicClient, createWalletClient, custom, getAddress, http, isAddress, parseEventLogs,
  type EIP1193Provider, type Hex, type Log, type PublicClient, type WalletClient,
} from "viem";
import { foundry, sepolia } from "viem/chains";
import { gameAbi, kmsAbi } from "./abi.ts";
import { ChainGame, type ChainDeps, type Fhe, type Wallet } from "./chain.ts";
import { relayerApi } from "./relayer.ts";
import { localFheChain } from "../../../shared/src/localchain.ts";
import { sealedInCalldata } from "./calldata.ts";

const LOG_RANGE = 9_000n;
const LOG_CHUNKS = 40;
const LOG_PARALLEL = 5;

/** Test networks only. */
const NETWORKS = {
  [sepolia.id]: { viem: sepolia, fhe: fheSepolia, transport: () => web() },
  [foundry.id]: { viem: foundry, fhe: hardhat, transport: () => cleartext() },
} as const;

const toBig = (v: unknown) => {
  if (typeof v === "bigint" || typeof v === "number" || typeof v === "boolean") return BigInt(v);
  throw new Error("Unexpected decrypted value");
};

export interface ChainOptions {
  relayerUrl: string;
  /** Contract address; overrides what the relayer claims and is required to play while it is down. */
  contract?: string;
  deployBlock?: bigint;
  rpcUrl?: string;
}

export async function connectChain({ relayerUrl, contract: pinned, deployBlock = 0n, rpcUrl: ownRpc }: ChainOptions): Promise<ChainGame> {
  const api = relayerApi(relayerUrl);
  // With the relayer down, a pinned contract on Sepolia is enough to read and to play from the wallet.
  // Nothing renders until this settles, so a slow relayer gets a short wait when the address is pinned.
  const asked = api.config();
  const fallback = () => ({ chainId: sepolia.id, contract: pinned });
  const late = pinned ? new Promise<ReturnType<typeof fallback>>((resolve) => setTimeout(() => resolve(fallback()), 2500)) : null;
  const config = (await (late ? Promise.race([asked, late]) : asked).catch(fallback)) as Record<string, string>;
  const network = NETWORKS[Number(config.chainId) as keyof typeof NETWORKS];
  const claimed = config.contract;
  const rpcUrl = ownRpc || config.rpcUrl || network?.viem.rpcUrls.default.http[0];
  if (!network || !claimed || !isAddress(claimed) || !/^https?:\/\//.test(rpcUrl ?? "")) {
    throw new Error("The relayer configuration is not usable");
  }
  if (pinned && getAddress(pinned) !== getAddress(claimed)) throw new Error("The relayer points at an unexpected contract");
  const contract = getAddress(claimed);
  // Reads made in the same tick travel as one call where the chain has Multicall3; a local node does not.
  const publicClient = createPublicClient({
    chain: network.viem, transport: http(rpcUrl),
    ...(network.viem.id === sepolia.id ? { batch: { multicall: true } } : {}),
  }) as PublicClient;

  // The built-in preset for a local chain carries the wrong gateway-side addresses.
  const fheChain = network.viem.id === foundry.id ? await localFheChain(publicClient as never, { ...hardhat, network: rpcUrl! }) : network.fhe;

  const relayerAddress = async () => {
    const now = await api.config().catch(() => null);
    return typeof now?.relayer === "string" && isAddress(now.relayer) ? getAddress(now.relayer) : null;
  };

  /** Public RPCs limit log ranges, so walk back from the head, a few windows at a time, until `pick` finds something. */
  async function searchBack<T>(pick: (logs: Log[]) => T | null): Promise<T | null> {
    let to = await publicClient.getBlockNumber();
    for (let asked = 0; asked < LOG_CHUNKS && to >= deployBlock;) {
      const windows: { from: bigint; to: bigint }[] = [];
      while (windows.length < LOG_PARALLEL && asked < LOG_CHUNKS && to >= deployBlock) {
        const from = to - deployBlock > LOG_RANGE ? to - LOG_RANGE : deployBlock;
        windows.push({ from, to });
        asked++;
        to = from - 1n;
      }
      const logs = await Promise.all(windows.map((w) => publicClient.getLogs({ address: contract, fromBlock: w.from, toBlock: w.to })));
      // Newest window first, as a one-by-one walk would find it.
      for (const found of logs.map(pick)) if (found !== null) return found;
    }
    return null;
  }

  const sdkFor = (walletClient: WalletClient, ethereum?: EIP1193Provider) => {
    const options = {
      publicClient, walletClient, ...(ethereum ? { ethereum } : {}),
      chains: [fheChain], relayers: { [fheChain.id]: network.transport() },
    };
    return new ZamaSDK(createConfig(options as unknown as Parameters<typeof createConfig>[0]));
  };
  // Without a wallet the SDK can still do public decryption, which is all the Verify page needs.
  let sdk = sdkFor(createWalletClient({ chain: network.viem, transport: http(rpcUrl) }));

  const permitted = async (from: Hex): Promise<Hex[]> => {
    const reward = await publicClient.readContract({ address: contract, abi: gameAbi, functionName: "reward" }).catch(() => null);
    const token = Array.isArray(reward) ? String(reward[0]) : "";
    const known = isAddress(token) && !/^0x0{40}$/.test(token) ? [contract, token] : [contract];
    return [...new Set([from, ...known].map((a) => getAddress(a)))];
  };

  let granting: Promise<void> | null = null;
  let declined = false;
  /**
   * One signature covers the game and its token, and the SDK keeps it across reloads. Screens poll, so
   * a declined signature is remembered until the player asks again, not put back in front of them.
   */
  const permit = async (from: Hex) => {
    if (await sdk.permits.hasPermit([from])) return;
    if (declined) throw new Error("Your page stays sealed until you sign. Press Try again");
    granting ??= permitted(from)
      .then((contracts) => sdk.permits.grantPermit(contracts))
      .catch((error: unknown) => { declined = true; throw error; })
      .finally(() => { granting = null; });
    await granting;
  };

  const fhe: Fhe = {
    askAgain() { declined = false; },
    async encrypt(values, user, to = contract) {
      const out = await sdk.encrypt({ values, contractAddress: to, userAddress: user });
      return { handles: [...out.encryptedValues] as Hex[], inputProof: out.inputProof };
    },
    async userDecrypt(handles, from = contract) {
      await permit(from);
      const out = await sdk.decryption.decryptValues(handles.map((h) => ({ encryptedValue: h, contractAddress: from })));
      return handles.map((h) => toBig(out[h]));
    },
    async publicDecrypt(handles) {
      const out = await sdk.decryption.decryptPublicValues(handles);
      return { values: handles.map((h) => toBig(out.clearValues[h])), encoded: out.abiEncodedClearValues, proof: out.decryptionProof };
    },
  };

  fhe.keptDecrypt = async (handles) => {
    try {
      const { cleartexts, proof } = await api.reveals(handles);
      if (cleartexts.length !== 2 + 64 * handles.length) return null;
      // The relayer is not trusted: its answer counts only with the KMS's signature over these very handles.
      if (!(await deps.verifyKms(handles, cleartexts, proof))) return null;
      const values = handles.map((_, i) => BigInt(`0x${cleartexts.slice(2 + 64 * i, 66 + 64 * i)}`));
      return { values, encoded: cleartexts, proof };
    } catch {
      return null;
    }
  };

  const injected = async () => {
    const ethereum = (window as { ethereum?: EIP1193Provider }).ethereum;
    if (!ethereum) throw new Error("No wallet found in this browser");
    const [account] = await ethereum.request({ method: "eth_requestAccounts" });
    if (!account) throw new Error("No account was shared");
    const client = createWalletClient({ account, chain: network.viem, transport: custom(ethereum) });
    if ((await client.getChainId()) !== network.viem.id) await client.switchChain({ id: network.viem.id });
    return { client: client as WalletClient, address: getAddress(account), ethereum };
  };

  /** Development on a local chain only: a throwaway key per tab, so no real wallet is ever touched. */
  const burner = async () => {
    const stored = sessionStorage.getItem("faxdrift:burner") as Hex | null;
    const key = stored ?? generatePrivateKey();
    sessionStorage.setItem("faxdrift:burner", key);
    const account = privateKeyToAccount(key);
    await publicClient.request({ method: "hardhat_setBalance", params: [account.address, "0xde0b6b3a7640000"] } as never);
    const client = createWalletClient({ account, chain: network.viem, transport: http(rpcUrl) });
    return { client: client as WalletClient, address: account.address, ethereum: undefined };
  };

  const connectWallet = async (): Promise<Wallet> => {
    const { client, address, ethereum } = import.meta.env.DEV && network.viem.id === foundry.id ? await burner() : await injected();
    const account = client.account!;
    sdk.dispose();
    sdk = sdkFor(client, ethereum);
    return {
      address,
      signTypedData: (data) => client.signTypedData({ account, ...data } as never),
      write: async (to, abi, functionName, args) => {
        const hash = await client.writeContract({ account, chain: network.viem, address: to, abi, functionName, args });
        const receipt = await publicClient.waitForTransactionReceipt({ hash });
        if (receipt.status !== "success") throw new Error("The transaction failed");
        return receipt.logs;
      },
    };
  };

  const silentAccount = async () => {
    if (import.meta.env.DEV && network.viem.id === foundry.id) {
      const key = sessionStorage.getItem("faxdrift:burner") as Hex | null;
      return key ? privateKeyToAccount(key).address : null;
    }
    const ethereum = (window as { ethereum?: EIP1193Provider }).ethereum;
    if (!ethereum) return null;
    const [account] = await ethereum.request({ method: "eth_accounts" });
    // Switching networks would prompt, so a wallet on another one waits for Connect.
    const chain = await ethereum.request({ method: "eth_chainId" });
    return account && Number(chain) === network.viem.id ? getAddress(account) : null;
  };

  const deps: ChainDeps = {
    silentAccount,
    chainId: network.viem.id, contract, api, fhe, connectWallet, storage: localStorage,
    read: (functionName, args = []) => publicClient.readContract({ address: contract, abi: gameAbi, functionName, args } as never),
    chainTime: async () => Number((await publicClient.getBlock()).timestamp),
    readAt: (address, abi, functionName, args = []) => publicClient.readContract({ address, abi, functionName, args }),
    receiptLogs: async (hash) => {
      const receipt = await publicClient.waitForTransactionReceipt({ hash });
      if (receipt.status !== "success") throw new Error("The transaction failed");
      return receipt.logs;
    },
    relayerAddress,
    emittedPoints: (chainId) => searchBack((logs) => {
      const events = parseEventLogs({ abi: gameAbi, logs, eventName: ["ChainScored", "Points"] })
        .filter((e) => e.args.chainId === chainId);
      if (!events.some((e) => e.eventName === "ChainScored")) return null;
      return events.flatMap((e) => (e.eventName === "Points"
        ? [{ player: e.args.player as string, relay: e.args.relay, rarity: e.args.rarity }] : []));
    }),
    sealedFromChain: async (chainId, step, sealedHash) => {
      const hash = await searchBack((logs) =>
        parseEventLogs({ abi: gameAbi, logs, eventName: "PageSubmitted" })
          .find((e) => e.args.chainId === chainId && e.args.step === step)?.transactionHash ?? null);
      if (!hash) throw new Error("The drawing's transaction was not found");
      const { input } = await publicClient.getTransaction({ hash });
      return sealedInCalldata(input, sealedHash);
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
