import type { Stroke } from "../../../shared/src/strokes.ts";

export type Address = `0x${string}`;
export type Award = "drift" | "save" | "prompt";
export const AWARDS: Award[] = ["drift", "save", "prompt"];

export interface RoomSettings {
  seats: number;
  drawSecs: number;
  readSecs: number;
  botsAllowed: boolean;
  dictHash: Address;
  /** Empty for a public room. */
  inviteSecret: string;
}

export interface Room {
  id: string;
  seats: number;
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
  | { kind: "draw"; words: number[]; slotMask: number }
  | { kind: "read"; card: number[]; strokes: Stroke[] }
);

export interface PrintedReading { player: string; words: number[] }
export interface PrintedDrawing {
  step: number;
  drawer: string;
  card: number[];
  strokes: Stroke[] | null;
  readings: PrintedReading[];
}
export interface PrintedChain {
  id: string;
  dictHash: Address;
  starter: string;
  /** Pages in the chain, prompt included. */
  length: number;
  promptCard: number[];
  promptWords: number[];
  drawings: PrintedDrawing[];
}

export interface Check { label: string; ok: boolean; detail: string }
export type Tally = Record<Award, Record<string, number>>;
export type Progress = (stage: string) => void;

export interface Session { sessionKey: Address; expiry: number }

/** Everything the screens know about the game. Backed by the chain, or by an in-memory fake. */
export interface Game {
  readonly mode: "practice" | "chain";
  player(): Address | null;
  connect(progress: Progress): Promise<Address>;
  session(): Session | null;
  revokeSession(): Promise<void>;

  createRoom(settings: RoomSettings, progress: Progress): Promise<string>;
  joinRoom(roomId: string, inviteSecret: string, progress: Progress): Promise<void>;
  room(roomId: string): Promise<Room>;
  /** The page waiting for this player, or null while others are still working. */
  roomTurn(roomId: string): Promise<Turn | null>;
  advance(roomId: string): Promise<void>;

  /** Looks at the player's held page first, so a reload never costs a turn. */
  takeTurn(poolId: string, progress: Progress): Promise<Turn>;
  skipTurn(turn: Turn, progress: Progress): Promise<void>;
  submitWords(turn: Turn, ids: number[], progress: Progress): Promise<void>;
  submitDrawing(turn: Turn, strokes: Stroke[], progress: Progress): Promise<void>;

  prints(): Promise<PrintedChain[]>;
  print(chainId: string): Promise<PrintedChain>;
  verify(chainId: string): Promise<Check[]>;
  score(player: Address): Promise<{ relay: number; rarity: number }>;

  vote(chainId: string, award: Award, step: number): Promise<void>;
  tally(chainId: string): Promise<Tally>;
  report(chainId: string, step: number, reason: string): Promise<void>;
  hiddenPages(): Promise<Set<string>>;
}
