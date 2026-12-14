import { parseAbi } from "viem";

const MOVE = "(address player, address sessionKey, uint64 nonce, uint64 deadline, uint8 kind, uint256 target, uint32 step, bytes data, bytes32[] handles, bytes inputProof, bytes sealedDrawing, bytes sig)";

export const gameAbi = parseAbi([
  `function submitBatch(${MOVE}[] moves)`,
  `function applyMove(${MOVE} m)`,
  "event PageSubmitted(uint256 indexed chainId, uint8 step, address indexed player, uint8 kind)",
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
  "struct PlayerHold { uint64 chainId; uint8 step; uint40 expiry; }",
  "function holdOf(address player) view returns (PlayerHold)",
  "function handlesOf(uint256 chainId) view returns (bytes32[])",
  "function score(address player) view returns (uint256)",
  "function rarityScore(address player) view returns (uint256)",
  "function delegationExpiry(address player, address sessionKey) view returns (uint64)",
  "function advance(uint256 roomId)",
  "event RoomCreated(uint256 indexed roomId, address indexed creator)",
  "event ChainScored(uint256 indexed chainId)",
  "event Points(uint256 indexed chainId, address indexed player, uint32 relay, uint32 rarity)",
  "event TurnTaken(uint256 indexed chainId, uint8 step, address indexed player, uint64 expiry)",
]);

export const kmsAbi = parseAbi([
  "function verifyDecryptionEIP712KMSSignatures(bytes32[] handlesList, bytes decryptedResult, bytes decryptionProof) returns (bool)",
]);
