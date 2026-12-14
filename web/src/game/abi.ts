import { parseAbi } from "viem";

export const gameAbi = parseAbi([
  "struct RoomView { address creator; uint8 seats; uint8 joined; uint8 round; uint64 deadline; uint32 drawSecs; uint32 readSecs; bool botsAllowed; bytes32 dictHash; bytes32 inviteHash; }",
  "struct ChainView { uint256 roomId; uint256 poolId; uint8 length; uint8 nextStep; bool complete; bool printed; bool settled; bytes32 dictHash; }",
  "struct PageView { address author; bool submitted; bytes32 sealedHash; bytes32 words; bytes32 key; bytes32 card; bytes32 slotMask; }",
  "function chainCount() view returns (uint256)",
  "function room(uint256 roomId) view returns (RoomView)",
  "function seatsOf(uint256 roomId) view returns (address[])",
  "function chainsOf(uint256 roomId) view returns (uint256[])",
  "function chain(uint256 chainId) view returns (ChainView)",
  "function page(uint256 chainId, uint8 step) view returns (PageView)",
  "function sideReadings(uint256 chainId, uint8 step) view returns (PageView[])",
  "function holdExpiry(uint256 chainId, uint8 step, address player) view returns (uint64)",
  "function handlesOf(uint256 chainId) view returns (bytes32[])",
  "function score(address player) view returns (uint256)",
  "function rarityScore(address player) view returns (uint256)",
  "function delegationExpiry(address player, address sessionKey) view returns (uint64)",
  "function advance(uint256 roomId)",
  "event RoomCreated(uint256 indexed roomId, address indexed creator)",
  "event TurnTaken(uint256 indexed chainId, uint8 step, address indexed player, uint64 expiry)",
]);

export const kmsAbi = parseAbi([
  "function verifyDecryptionEIP712KMSSignatures(bytes32[] handlesList, bytes decryptedResult, bytes decryptionProof) returns (bool)",
]);
