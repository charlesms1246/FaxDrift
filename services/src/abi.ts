import { parseAbi } from "viem";

const MOVE = "(address player, address sessionKey, uint64 nonce, uint64 deadline, uint8 kind, uint256 target, uint32 step, bytes data, bytes32[] handles, bytes inputProof, bytes sealedDrawing, bytes sig)";

export const moveAbi = parseAbi([
  `function submitBatch(${MOVE}[] moves)`,
  `function applyMove(${MOVE} m)`,
  "function delegate(address player, address sessionKey, uint64 expiry, bytes playerSig, bytes sessionKeySig)",
  "function revoke(address player, address sessionKey, bytes playerSig)",
  "event MoveResult(uint256 index, address player, uint64 nonce, bool ok, bytes4 errorSelector)",
  "function delegationExpiry(address player, address sessionKey) view returns (uint64)",
]);
