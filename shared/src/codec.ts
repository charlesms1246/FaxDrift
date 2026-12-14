import { encodePacked, keccak256, type Hex } from "viem";

export const MoveKind = {
  CreateRoom: 1, JoinRoom: 2, TakeTurn: 3, SkipTurn: 4, SubmitWords: 5, SubmitDrawing: 6, CreateTeamRoom: 7, SubmitCode: 8,
} as const;

export interface Move {
  player: Hex; sessionKey: Hex; nonce: bigint; deadline: bigint; kind: number;
  target: bigint; step: number; data: Hex; handles: Hex[]; inputProof: Hex; sealedDrawing: Hex; sig: Hex;
}

export const moveTypes = {
  Move: [
    { name: "player", type: "address" }, { name: "sessionKey", type: "address" },
    { name: "nonce", type: "uint64" }, { name: "deadline", type: "uint64" },
    { name: "kind", type: "uint8" }, { name: "target", type: "uint256" }, { name: "step", type: "uint32" },
    { name: "dataHash", type: "bytes32" }, { name: "handlesHash", type: "bytes32" },
    { name: "proofHash", type: "bytes32" }, { name: "sealedHash", type: "bytes32" },
  ],
} as const;

export const delegateTypes = {
  Delegate: [
    { name: "player", type: "address" }, { name: "sessionKey", type: "address" }, { name: "expiry", type: "uint64" },
  ],
} as const;

export const revokeTypes = {
  Revoke: [{ name: "player", type: "address" }, { name: "sessionKey", type: "address" }],
} as const;

export const eip712Domain = (chainId: number, verifyingContract: Hex) =>
  ({ name: "FaxDrift", version: "1", chainId, verifyingContract }) as const;

/** The signed form of a move: variable-length fields are replaced by their hashes. */
export function moveMessage(m: Omit<Move, "sig">) {
  return {
    player: m.player, sessionKey: m.sessionKey, nonce: m.nonce, deadline: m.deadline,
    kind: m.kind, target: m.target, step: m.step,
    dataHash: keccak256(m.data),
    handlesHash: keccak256(encodePacked(["bytes32[]"], [m.handles])),
    proofHash: keccak256(m.inputProof),
    sealedHash: keccak256(m.sealedDrawing),
  };
}

const MASK12 = 0xfffn;
const isId = (id: number) => Number.isInteger(id) && id >= 0 && id < 4096;

export function packWords(ids: number[]): bigint {
  if (ids.length > 3 || !ids.every(isId)) throw new Error("pick up to 3 words");
  return ids.reduce((v, id, i) => v | (BigInt(id) << BigInt(12 * i)), BigInt(ids.length) << 36n);
}

export function unpackWords(v: bigint): number[] {
  const count = Number((v >> 36n) & 3n);
  return Array.from({ length: count }, (_, i) => Number((v >> BigInt(12 * i)) & MASK12));
}

export function unpackCard(card: bigint): number[] {
  return Array.from({ length: 8 }, (_, i) => Number((card >> BigInt(12 * i)) & MASK12));
}

/**
 * The drawer's real words, placed at the three slots set in the mask (ascending), as one value.
 * Short lists are padded with random ids so a card never betrays how many words were received.
 */
export function buildReal(slotMask: number, ids: number[]): bigint {
  const slots = [0, 1, 2, 3, 4, 5, 6, 7].filter((i) => (slotMask >> i) & 1);
  if (slots.length !== 3) throw new Error("bad slot mask");
  if (ids.length > 3 || !ids.every(isId)) throw new Error("bad word ids");
  const padding = crypto.getRandomValues(new Uint16Array(3));
  return slots.reduce((v, slot, i) => v | (BigInt(ids[i] ?? padding[i]! & 0xfff) << BigInt(12 * slot)), 0n);
}

export const Award = { drift: 0, save: 1, prompt: 2 } as const;

/** Signed with a room's invite key; it names the joiner, so a copy is useless to anyone else. */
export const inviteTypes = {
  Invite: [{ name: "roomId", type: "uint256" }, { name: "player", type: "address" }],
} as const;

/** A vote for tomorrow's community prompt; `words` is packed like a word page. */
export const promptTypes = {
  PromptVote: [
    { name: "voter", type: "address" }, { name: "sessionKey", type: "address" },
    { name: "day", type: "uint32" }, { name: "words", type: "uint64" },
  ],
} as const;

/** A host's consent for bots in one room to show drawings to a hosted model. */
export const modelBotsTypes = {
  ModelBots: [{ name: "player", type: "address" }, { name: "sessionKey", type: "address" }, { name: "roomId", type: "uint256" }],
} as const;

export const voteTypes = {
  Vote: [
    { name: "voter", type: "address" }, { name: "sessionKey", type: "address" },
    { name: "chainId", type: "uint256" }, { name: "award", type: "uint8" }, { name: "step", type: "uint32" },
  ],
} as const;
