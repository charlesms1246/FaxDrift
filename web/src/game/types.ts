import type { Stroke } from "../../../shared/src/strokes.ts";

export type Address = `0x${string}`;
export type Award = "drift" | "save" | "prompt";
export const AWARDS: Award[] = ["drift", "save", "prompt"];

export interface RoomSettings {
  seats: number;
  drawSecs: number;
  readSecs: number;
  botsAllowed: boolean;
  /** Two teams race the same hidden prompt; needs 4, 8 or 12 seats. */
  teams?: boolean;
  /** Drawings travel as 1,024-bit codes and arrive blurred. */
  lossy?: boolean;
  dictHash: Address;
  /** Empty for a public room. */
  inviteSecret: string;
}

export interface Room {
  id: string;
  creator: string;
  seats: number;
  teams: boolean;
  lossy: boolean;
  /** Pages per chain, prompt included; the room is finished when round reaches it. */
  steps: number;
  /** Relay totals of the even and the odd seats, once a team room has finished. */
  teamScores: [number, number] | null;
  taken: string[];
  mySeat: number | null;
  round: number;
  started: boolean;
  finished: boolean;
  deadline: number;
  dictHash: Address;
  chainIds: string[];
}

interface TurnBase { chainId: string; step: number; deadline: number; dictHash: Address }
export type Turn = TurnBase & (
  | { kind: "prompt"; card: number[] }
  | { kind: "draw"; words: number[]; slotMask: number; lossy?: boolean }
  /** A Lossy Fax page arrives as a code; strokes is then empty. */
  | { kind: "read"; card: number[]; strokes: Stroke[]; code?: bigint[] }
);

export interface PrintedReading { player: string; words: number[] }
export interface PrintedDrawing {
  step: number;
  drawer: string;
  card: number[];
  /** Slot mask the received words had to go in; absent if none was dealt or revealed. */
  mask?: number;
  strokes: Stroke[] | null;
  /** The revealed code of a Lossy Fax page. */
  code?: bigint[];
  readings: PrintedReading[];
}
export interface PrintedChain {
  id: string;
  dictHash: Address;
  starter: string;
  /** The contract wrote the prompt: a team relay, or a day's community prompt. */
  byGame?: boolean;
  /** A pool prompt the contract wrote. It was public, so relay never scores on this chain. */
  house?: boolean;
  /** Pages in the chain, prompt included. */
  length: number;
  promptCard: number[];
  promptWords: number[];
  drawings: PrintedDrawing[];
}

/** What a gallery card shows of a printed roll. */
export interface Cover {
  id: string;
  dictHash: Address;
  prompt: number[];
  ending: number[];
  strokes: Stroke[] | null;
  code?: bigint[];
}

export interface Check { label: string; ok: boolean; detail: string }
export type Tally = Record<Award, Record<string, number>>;
export type Progress = (stage: string) => void;

export interface Session { sessionKey: Address; expiry: number }

export interface RoomStatus { active: boolean; staked: boolean; fee: bigint; paymentPending: boolean }
export interface StakedTable {
  stake: bigint;
  open: boolean;
  seated: boolean;
  pending: boolean;
  owed: bigint;
  createdAt: number;
}
export interface Standing { player: string; relay: number; rarity: number; total: number; turns: number }
export interface Board { season: number | "all"; current: number; rows: Standing[] }
export interface PlayerStats { allTime: Standing; season: Standing; streak: number }
export interface CommunityRoom { id: string; creator: string; seats: number; joined: number; finished: boolean }
export interface PromptRow { words: number[]; votes: number }

/** Features that need the chain and the relayer; absent on the practice line. */
export interface Live {
  roomStatus(roomId: string): Promise<RoomStatus>;
  payRoom(roomId: string, progress: Progress): Promise<void>;

  createStakedRoom(settings: RoomSettings, stake: bigint, progress: Progress): Promise<string>;
  stakedTable(roomId: string): Promise<StakedTable>;
  stake(roomId: string, inviteSecret: string, progress: Progress): Promise<void>;
  settleStake(roomId: string, progress: Progress): Promise<void>;
  claimStake(roomId: string, progress: Progress): Promise<void>;
  cancelStake(roomId: string, progress: Progress): Promise<void>;

  balance(progress: Progress): Promise<bigint>;
  faucet(progress: Progress): Promise<void>;
  /** Everything earned so far, in token units; public. */
  rewardEarned(): Promise<bigint>;
  /** What has actually reached the player; only they can read it. */
  rewardPaid(progress: Progress): Promise<bigint>;
  claimReward(progress: Progress): Promise<void>;

  /** Sends tokens from the player's own wallet; only the two parties can read the amount. */
  tip(to: Address, units: bigint, progress: Progress): Promise<void>;
  /** Rooms hosted under a community code among the most recent ones, newest first. */
  communityRooms(secret: string): Promise<CommunityRoom[]>;

  /** Standing votes for tomorrow's community prompt. */
  prompts(): Promise<{ day: number; rows: PromptRow[] }>;
  votePrompt(day: number, words: number[]): Promise<void>;

  /** Whether this server has a hosted model, and whether the room's host let bots use it. */
  modelBots(roomId: string): Promise<{ allowed: boolean; available: boolean }>;
  /** Only the room's creator is accepted. Drawings in that room are sent to the model before the print. */
  allowModelBots(roomId: string): Promise<void>;

  leaderboard(season: "current" | "all"): Promise<Board>;
  playerStats(player: Address): Promise<PlayerStats>;

}

/** Everything the screens know about the game. Backed by the chain, or by an in-memory fake. */
export interface Game {
  readonly mode: "practice" | "chain";
  readonly live: Live | null;
  player(): Address | null;
  connect(progress: Progress): Promise<Address>;
  session(): Session | null;
  /** After a declined signature, the player asked to be prompted once more. */
  askAgain?(): void;
  revokeSession(): Promise<void>;

  createRoom(settings: RoomSettings, progress: Progress): Promise<string>;
  joinRoom(roomId: string, inviteSecret: string, progress: Progress): Promise<void>;
  room(roomId: string): Promise<Room>;
  /** The page waiting for this player, or null while others are still working. */
  /** `known` spares reading the room again when the caller has just done so. */
  roomTurn(roomId: string, known?: Room): Promise<Turn | null>;
  advance(roomId: string): Promise<void>;

  /** Looks at the player's held page first, so a reload never costs a turn. */
  takeTurn(poolId: string, progress: Progress): Promise<Turn>;
  skipTurn(turn: Turn, progress: Progress): Promise<void>;
  submitWords(turn: Turn, ids: number[], progress: Progress): Promise<void>;
  submitDrawing(turn: Turn, strokes: Stroke[], progress: Progress): Promise<void>;

  /** The newest printed rolls, newest first; `partial` hears about them as they open. */
  covers(partial?: (covers: Cover[]) => void): Promise<Cover[]>;
  print(chainId: string): Promise<PrintedChain>;
  verify(chainId: string): Promise<Check[]>;
  score(player: Address): Promise<{ relay: number; rarity: number }>;

  vote(chainId: string, award: Award, step: number): Promise<void>;
  tally(chainId: string): Promise<Tally>;
  report(chainId: string, step: number, reason: string): Promise<void>;
  hiddenPages(): Promise<Set<string>>;
}
