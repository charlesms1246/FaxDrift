/** Contract reads the keeper and bots rely on. */
import { parseAbi, type Hex, type PublicClient } from "viem";

export const gameAbi = parseAbi([
  "struct RoomView { address creator; uint8 seats; uint8 joined; uint8 round; uint64 deadline; uint32 drawSecs; uint32 readSecs; bool botsAllowed; bytes32 dictHash; address inviteKey; bool lossy; }",
  "struct ChainView { uint256 roomId; uint256 poolId; uint8 length; uint8 nextStep; bool complete; bool printed; bool settled; bytes32 dictHash; }",
  "struct PageView { address author; bool submitted; bytes32 sealedHash; bytes32 words; bytes32 key; bytes32 card; bytes32 slotMask; }",
  "function roomCount() view returns (uint256)",
  "function chainCount() view returns (uint256)",
  "function room(uint256 roomId) view returns (RoomView)",
  "function roomShape(uint256 roomId) view returns (bool teams, uint8 steps)",
  "function seatsOf(uint256 roomId) view returns (address[])",
  "function chainsOf(uint256 roomId) view returns (uint256[])",
  "function chain(uint256 chainId) view returns (ChainView)",
  "function page(uint256 chainId, uint8 step) view returns (PageView)",
  "function printable(uint256 chainId) view returns (bool)",
  "function codeOf(uint256 chainId, uint8 step) view returns (bytes32[4])",
  "function handlesOf(uint256 chainId) view returns (bytes32[])",
  "function seedPrompt(uint256 poolId, uint256 day, uint64 words)",
  "function advance(uint256 roomId)",
  "function printChain(uint256 chainId)",
  "function finalize(uint256[] chainIds, bytes[] cleartexts, bytes[] proofs)",
]);

export interface RoomView {
  creator: Hex; seats: number; joined: number; round: number; deadline: bigint;
  drawSecs: number; readSecs: number; botsAllowed: boolean; dictHash: Hex; inviteKey: Hex; lossy: boolean;
}
export interface ChainView {
  roomId: bigint; poolId: bigint; length: number; nextStep: number;
  complete: boolean; printed: boolean; settled: boolean; dictHash: Hex;
}
export interface PageView {
  author: Hex; submitted: boolean; sealedHash: Hex; words: Hex; key: Hex; card: Hex; slotMask: Hex;
}

export interface GameReader {
  roomCount(): Promise<bigint>;
  chainCount(): Promise<bigint>;
  room(id: bigint): Promise<RoomView>;
  /** Team relay rooms have two chains and fewer steps than seats. */
  roomShape(id: bigint): Promise<readonly [boolean, number]>;
  /** Encrypted drawing code of a Lossy Fax page; zero words if there is none. */
  codeOf(chainId: bigint, step: number): Promise<readonly Hex[]>;
  seatsOf(id: bigint): Promise<readonly Hex[]>;
  chainsOf(id: bigint): Promise<readonly bigint[]>;
  chain(id: bigint): Promise<ChainView>;
  page(chainId: bigint, step: number): Promise<PageView>;
  printable(id: bigint): Promise<boolean>;
  handlesOf(id: bigint): Promise<readonly Hex[]>;
}

export function gameReader(client: PublicClient, address: Hex): GameReader {
  const read = (functionName: string, args: readonly unknown[] = []) =>
    client.readContract({ address, abi: gameAbi, functionName, args } as never) as Promise<never>;
  return {
    roomCount: () => read("roomCount"),
    chainCount: () => read("chainCount"),
    room: (id) => read("room", [id]),
    roomShape: (id) => read("roomShape", [id]),
    codeOf: (id, step) => read("codeOf", [id, step]),
    seatsOf: (id) => read("seatsOf", [id]),
    chainsOf: (id) => read("chainsOf", [id]),
    chain: (id) => read("chain", [id]),
    page: (id, step) => read("page", [id, step]),
    printable: (id) => read("printable", [id]),
    handlesOf: (id) => read("handlesOf", [id]),
  };
}
