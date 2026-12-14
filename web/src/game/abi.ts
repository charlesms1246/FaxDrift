import { parseAbi } from "viem";

const MOVE = "(address player, address sessionKey, uint64 nonce, uint64 deadline, uint8 kind, uint256 target, uint32 step, bytes data, bytes32[] handles, bytes inputProof, bytes sealedDrawing, bytes sig)";

export const gameAbi = parseAbi([
  `function submitBatch(${MOVE}[] moves)`,
  `function applyMove(${MOVE} m)`,
  "event PageSubmitted(uint256 indexed chainId, uint8 step, address indexed player, uint8 kind)",
  "struct RoomView { address creator; uint8 seats; uint8 joined; uint8 round; uint64 deadline; uint32 drawSecs; uint32 readSecs; bool botsAllowed; bytes32 dictHash; address inviteKey; bool lossy; }",
  "struct ChainView { uint256 roomId; uint256 poolId; uint8 length; uint8 nextStep; bool complete; bool printed; bool settled; bytes32 dictHash; }",
  "struct PageView { address author; bool submitted; bytes32 sealedHash; bytes32 words; bytes32 key; bytes32 card; bytes32 slotMask; }",
  "function chainCount() view returns (uint256)",
  "function roomCount() view returns (uint256)",
  "function room(uint256 roomId) view returns (RoomView)",
  "function seatsOf(uint256 roomId) view returns (address[])",
  "function chainsOf(uint256 roomId) view returns (uint256[])",
  "function chain(uint256 chainId) view returns (ChainView)",
  "function page(uint256 chainId, uint8 step) view returns (PageView)",
  "function sideReadings(uint256 chainId, uint8 step) view returns (PageView[])",
  "struct PlayerHold { uint64 chainId; uint8 step; uint40 expiry; }",
  "function holdOf(address player) view returns (PlayerHold)",
  "function codeOf(uint256 chainId, uint8 step) view returns (bytes32[4])",
  "function handlesOf(uint256 chainId) view returns (bytes32[])",
  "function score(address player) view returns (uint256)",
  "function rarityScore(address player) view returns (uint256)",
  "function delegationExpiry(address player, address sessionKey) view returns (uint64)",
  "function advance(uint256 roomId)",
  "function revoke(address player, address sessionKey, bytes playerSig)",
  "function sessionRevoked(address player, address sessionKey) view returns (bool)",
  "event MoveResult(uint256 index, address player, uint64 nonce, bool ok, bytes4 errorSelector)",
  "function roomShape(uint256 roomId) view returns (bool teams, uint8 steps)",
  "function roomRelay(uint256 roomId, address player) view returns (uint256)",
  "function reward() view returns (address token, uint64 ratePerPoint, uint64 dailyBudget, uint64 playerDailyCap)",
  "function stakedRooms() view returns (address)",
  "function roomStatus(uint256 roomId) view returns (bool active, bool staked, uint64 fee, bytes32 paid)",
  "function rewardEarned(address player) view returns (uint256)",
  "function rewardPaid(address player) view returns (bytes32)",
  "function payRoom(uint256 roomId)",
  "function activateRoom(uint256 roomId, bytes cleartext, bytes proof)",
  "function claimReward(address player)",
  "event RoomCreated(uint256 indexed roomId, address indexed creator)",
  "event ChainScored(uint256 indexed chainId)",
  "event Points(uint256 indexed chainId, address indexed player, uint32 relay, uint32 rarity)",
  "event TurnTaken(uint256 indexed chainId, uint8 step, address indexed player, uint64 expiry)",
]);

export const kmsAbi = parseAbi([
  "function verifyDecryptionEIP712KMSSignatures(bytes32[] handlesList, bytes decryptedResult, bytes decryptionProof) returns (bool)",
]);

export const stakedAbi = parseAbi([
  "function create(bytes roomData, uint64 stake) returns (uint256)",
  "function enter(uint256 roomId, bytes inviteSig)",
  "function confirm(uint256 roomId, address player, bytes cleartext, bytes proof)",
  "function cancel(uint256 roomId)",
  "function settle(uint256 roomId)",
  "function claim(uint256 roomId, address player)",
  "function tables(uint256 roomId) view returns (uint8 status, uint8 seats, uint8 seated, uint40 createdAt, uint40 filledAt, uint64 stake)",
  "function pendingStake(uint256 roomId, address player) view returns (bytes32)",
  "function seated(uint256 roomId, address player) view returns (bool)",
  "function owed(uint256 roomId, address player) view returns (uint256)",
  "event StakedRoomCreated(uint256 indexed roomId, address indexed host, uint64 stake)",
]);

export const tokenAbi = parseAbi([
  "function confidentialBalanceOf(address account) view returns (bytes32)",
  "function isOperator(address holder, address spender) view returns (bool)",
  "function setOperator(address operator, uint48 until)",
  "function confidentialTransfer(address to, bytes32 encryptedAmount, bytes inputProof) returns (bytes32)",
  "event ConfidentialTransfer(address indexed from, address indexed to, bytes32 indexed amount)",
  "function mint(address to, uint64 amount)",
  "function underlying() view returns (address)",
  "function wrap(address to, uint256 amount)",
]);

export const usdtAbi = parseAbi([
  "function mint(address to, uint256 amount)",
  "function approve(address spender, uint256 amount) returns (bool)",
]);
