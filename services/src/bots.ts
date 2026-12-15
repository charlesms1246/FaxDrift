/**
 * Rule-based bots. A bot is an ordinary player: it signs moves with its own key and they travel
 * through the relayer like anyone else's. It can only read what the contract allows its seat to read.
 */
import { hexToBytes, keccak256, type Hex, type LocalAccount, zeroAddress } from "viem";
import { buildReal, eip712Domain, MoveKind, moveMessage, moveTypes, packWords, unpackCard, unpackWords, type Move } from "../../shared/src/codec.ts";
import { decodeStrokes, encodeStrokes, type Stroke } from "../../shared/src/strokes.ts";
import { open, seal } from "../../shared/src/seal.ts";
import { buildDictionary, type Dictionary } from "../../shared/src/dictionary.ts";
import { png, renderPng, type Guesser } from "./vision.ts";
import { decodeCode, encodeDrawing, LOSSY_SIZE } from "../../shared/src/lossy.ts";
import type { ChainView, GameReader, PageView, RoomView } from "./chain.ts";
import type { Fhe } from "./fhe.ts";

const ZERO = `0x${"00".repeat(32)}`;

let built: Dictionary | undefined;
const dictionary = () => (built ??= buildDictionary());

export interface Bot { account: LocalAccount; fhe: Fhe }

export interface BotDeps {
  game: GameReader;
  bots: Bot[];
  relayer: Hex;
  contract: Hex;
  chainId: number;
  submit(move: Move): Promise<unknown>;
  /** Stores sealed bytes so bots and players can fetch them by hash. */
  drawing(sealedHash: Hex): Promise<Hex | null>;
  doodle(word: number): Stroke[];
  /** Words the bots can really draw; they choose these when a card offers one. */
  drawable?(word: number): boolean;
  /** A vision model that reads drawings; without it, or if it fails, bots guess at random. */
  guess?: Guesser;
  /** Whether this room's host agreed to that model. Pool pages have no host and never reach it. */
  modelAllowed?(roomId: bigint): boolean;
  /** How long a public room waits for humans before a bot takes a free seat. */
  joinAfterMs?: number;
  /**
   * Seats bots may hold in unfinished rooms regardless of how many people are playing (the launch
   * flood). Beyond that, one bot seat per five people. Unset means no limit.
   */
  floodSeats?: number;
  now?: () => number;
}

/** Deterministic fallback art so a bot can always draw something. */
export function scribble(seed: number): Stroke[] {
  let s = (seed % 2147483646) + 1;
  const rand = (lo: number, hi: number) => lo + ((s = (s * 48271) % 2147483647) % (hi - lo));
  return Array.from({ length: 4 }, () => {
    const cx = rand(120, 392), cy = rand(120, 392), r = rand(30, 100);
    const sides = rand(3, 9);
    const points = Array.from({ length: sides + 1 }, (_, i) => {
      const a = (i % sides) * ((2 * Math.PI) / sides);
      return [Math.round(cx + r * Math.cos(a)), Math.round(cy + r * Math.sin(a))] as [number, number];
    });
    return { color: 0, size: 0 as const, erase: false, points };
  });
}

export function botAllowance(activePeople: number, floodSeats: number): number {
  return Math.max(floodSeats, Math.floor(activePeople / 5));
}

const pick = <T>(list: T[], n: number): T[] => {
  const pool = [...list];
  const out: T[] = [];
  while (out.length < n && pool.length) out.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0]!);
  return out;
};

export class BotRunner {
  private deps: BotDeps;
  private busy = false;
  private waiting = new Map<bigint, number>();
  private sent = new Map<string, number>();
  /** When each still-unfilled room was first noticed. */
  private unfilled = new Map<bigint, number>();
  /** Finished rooms never change again, so they are not read again. */
  private finished = new Set<bigint>();
  /** Room shape is fixed at creation. */
  private shapes = new Map<bigint, readonly [boolean, number]>();
  /** Rooms read this tick, so counting seats and playing share one read each. */
  private views = new Map<bigint, RoomView>();
  /** Bot seats still allowed to be taken during the current tick. */
  private spare = Infinity;

  constructor(deps: BotDeps) {
    this.deps = deps;
  }

  async tick(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      this.views.clear();
      const count = await this.deps.game.roomCount();
      this.spare = await this.spareSeats(count);
      for (let id = 1n; id <= count; id++) {
        if (this.finished.has(id)) continue;
        try {
          await this.room(id);
        } catch (e) {
          console.error(`bots: room ${id} failed:`, (e as { shortMessage?: string }).shortMessage ?? e);
        }
      }
    } finally {
      this.busy = false;
    }
  }

  private async spareSeats(rooms: bigint): Promise<number> {
    const { game, floodSeats } = this.deps;
    if (floodSeats === undefined) return Infinity;
    const botSet = this.botAddresses();
    const people = new Set<string>();
    let botSeats = 0;
    for (let id = 1n; id <= rooms; id++) {
      if (this.finished.has(id)) continue;
      const room = await this.view(id);
      if (room.round >= (await this.shape(id))[1]) {
        this.finished.add(id);
        continue;
      }
      // A room nobody filled within a day is abandoned and stops using up bot seats.
      if (room.round === 0) {
        const since = this.unfilled.get(id) ?? this.now();
        this.unfilled.set(id, since);
        if (this.now() - since > 86_400_000) continue;
      }
      for (const seat of await game.seatsOf(id)) {
        if (botSet.has(seat.toLowerCase())) botSeats++;
        else people.add(seat.toLowerCase());
      }
    }
    return botAllowance(people.size, floodSeats) - botSeats;
  }

  private botAddresses() {
    return new Set(this.deps.bots.map((b) => b.account.address.toLowerCase()));
  }

  private now() {
    return this.deps.now?.() ?? Date.now();
  }

  /** Avoid repeating a move while an earlier copy is still on its way. */
  private once(key: string): boolean {
    const at = this.sent.get(key);
    if (at !== undefined && this.now() - at < 60_000) return false;
    this.sent.set(key, this.now());
    if (this.sent.size > 5000) this.sent.delete(this.sent.keys().next().value!);
    return true;
  }

  private async view(id: bigint) {
    let room = this.views.get(id);
    if (!room) this.views.set(id, (room = await this.deps.game.room(id)));
    return room;
  }

  private async shape(id: bigint) {
    let shape = this.shapes.get(id);
    if (!shape) this.shapes.set(id, (shape = await this.deps.game.roomShape(id)));
    return shape;
  }

  private async room(id: bigint) {
    const { game, bots } = this.deps;
    const room = await this.view(id);
    const [teams, steps] = await this.shape(id);
    if (room.round >= steps) {
      this.finished.add(id);
      return;
    }
    const seats = (await game.seatsOf(id)).map((a) => a.toLowerCase());
    if (room.joined < room.seats) return this.fill(id, room.botsAllowed && room.inviteKey === zeroAddress, seats);
    const chains = await game.chainsOf(id);
    const n = room.seats;
    for (const bot of bots) {
      const seat = seats.indexOf(bot.account.address.toLowerCase());
      if (seat < 0) continue;
      // Classic: chain c, step s belongs to seat (c + s) % n. Teams: seat 2(s - 1) + t plays team t's step s.
      if (teams && Math.floor(seat / 2) !== room.round - 1) continue;
      const chainId = chains[teams ? seat % 2 : (((seat - room.round) % n) + n) % n]!;
      const page = await game.page(chainId, room.round);
      if (page.submitted || !this.once(`${bot.account.address}:${chainId}:${room.round}`)) continue;
      await this.turn(bot, chainId, room.round);
    }
  }

  private async fill(id: bigint, open: boolean, seats: string[]) {
    // Only join rooms where a person is already waiting.
    const botSet = this.botAddresses();
    if (this.spare <= 0 || !open || !seats.some((s) => !botSet.has(s))) return;
    const since = this.waiting.get(id) ?? this.now();
    this.waiting.set(id, since);
    if (this.now() - since < (this.deps.joinAfterMs ?? 30_000)) return;
    const bot = this.deps.bots.find((b) => !seats.includes(b.account.address.toLowerCase()));
    if (bot && this.once(`join:${id}:${seats.length}`)) {
      this.spare--;
      await this.send(bot, MoveKind.JoinRoom, id, 0, { data: "0x" });
    }
  }

  private choose(ids: number[]): number[] {
    const known = ids.filter((id) => this.deps.drawable?.(id));
    return pick(known.length ? known : ids, 1);
  }

  private async turn(bot: Bot, chainId: bigint, step: number) {
    const { game, relayer } = this.deps;
    const owner = { type: "eaddress", value: bot.account.address } as const;

    if (step === 0) {
      const own = await game.page(chainId, 0);
      const [card] = await bot.fhe.decrypt([own.card]);
      const words = packWords(this.choose(unpackCard(card!)));
      const input = await bot.fhe.encrypt([owner, { type: "euint64", value: words }], relayer);
      return this.send(bot, MoveKind.SubmitWords, chainId, step, input);
    }

    const prev = await game.page(chainId, step - 1);
    const chain = await game.chain(chainId);
    const lossy = chain.roomId !== 0n && (await this.view(chain.roomId)).lossy;
    if (step % 2 === 1) {
      const own = await game.page(chainId, step);
      let words: number[] = [];
      let mask = 0n;
      if (prev.submitted) {
        const [w, m] = await bot.fhe.decrypt([prev.words, own.slotMask]);
        words = unpackWords(w!);
        mask = m!;
      }
      const strokes = words.length ? words.flatMap((w) => this.deps.doodle(w)) : scribble(Number(chainId) * 31 + step);
      // With no mask (blank page before) the contract ignores the real words.
      const real = mask === 0n ? 0n : buildReal(Number(mask), words);
      if (lossy) {
        const code = encodeDrawing(strokes).map((value) => ({ type: "euint256" as const, value }));
        const input = await bot.fhe.encrypt([owner, ...code, { type: "euint128", value: real }], relayer);
        return this.send(bot, MoveKind.SubmitCode, chainId, step, input);
      }
      const { key, sealed } = await seal(encodeStrokes(strokes));
      const input = await bot.fhe.encrypt([owner, { type: "euint128", value: key }, { type: "euint128", value: real }], relayer);
      const sealedDrawing = `0x${Buffer.from(sealed).toString("hex")}` as Hex;
      return this.send(bot, MoveKind.SubmitDrawing, chainId, step, { ...input, sealedDrawing });
    }

    let words: number[] = [];
    if (prev.submitted) {
      const [card] = await bot.fhe.decrypt([prev.card]);
      const ids = unpackCard(card!);
      words = await this.look(bot, chain, ids, lossy ? () => this.rebuilt(bot, chainId, step - 1) : () => this.opened(bot, prev));
      if (!words.length) words = this.choose(ids);
      words = words.slice(0, 1);
    }
    const input = await bot.fhe.encrypt([owner, { type: "euint64", value: packWords(words) }], relayer);
    return this.send(bot, MoveKind.SubmitWords, chainId, step, input);
  }

  /** Fetches the drawing as a player would, and refuses bytes that do not match the chain. */
  private async opened(bot: Bot, page: PageView): Promise<Uint8Array | null> {
    const sealed = await this.deps.drawing(page.sealedHash);
    if (!sealed) return null;
    if (keccak256(sealed) !== page.sealedHash) throw new Error("drawing does not match its hash");
    if (!this.deps.guess) return null;
    const [key] = await bot.fhe.decrypt([page.key]);
    return renderPng(decodeStrokes(await open(key!, hexToBytes(sealed))));
  }

  /** A Lossy Fax page: decrypt its code and rebuild the picture. */
  private async rebuilt(bot: Bot, chainId: bigint, step: number): Promise<Uint8Array | null> {
    const handles = [...(await this.deps.game.codeOf(chainId, step))];
    if (!this.deps.guess || handles.every((h) => h === ZERO)) return null;
    const grey = decodeCode(await bot.fhe.decrypt(handles));
    return png(Uint8Array.from(grey, (v) => Math.round(255 * (1 - v))), LOSSY_SIZE);
  }

  /** Asks the model about a drawing, only in rooms whose host allowed it. Empty means guess at random. */
  private async look(bot: Bot, chain: ChainView, ids: number[], picture: () => Promise<Uint8Array | null>): Promise<number[]> {
    const allowed = chain.roomId !== 0n && this.deps.modelAllowed?.(chain.roomId);
    try {
      const { words, hash } = dictionary();
      const seen = await picture();
      // Custom room dictionaries are not stored here, so their ids have no words to offer a model.
      if (!seen || !allowed || !this.deps.guess || chain.dictHash !== hash) return [];
      const picked = (await this.deps.guess(seen, ids.map((id) => words[id]!))).map((i) => ids[i]!);
      console.log(`bots: model picked ${picked.length} words in room ${chain.roomId}`);
      return picked;
    } catch (e) {
      // A drawing that does not match the chain must still stop the move.
      if ((e as Error).message === "drawing does not match its hash") throw e;
      console.error("bots: model guess failed:", (e as Error).message);
      return [];
    }
  }

  private async send(bot: Bot, kind: number, target: bigint, step: number, parts: Partial<Move>) {
    const move = {
      player: bot.account.address, sessionKey: bot.account.address,
      nonce: crypto.getRandomValues(new BigUint64Array(1))[0]!,
      deadline: BigInt(Math.floor(this.now() / 1000) + 600),
      kind, target, step,
      data: "0x" as Hex, handles: [] as Hex[], inputProof: "0x" as Hex, sealedDrawing: "0x" as Hex,
      ...parts,
    };
    const sig = await bot.account.signTypedData({
      domain: eip712Domain(this.deps.chainId, this.deps.contract),
      types: moveTypes, primaryType: "Move", message: moveMessage(move),
    });
    await this.deps.submit({ ...move, sig });
  }
}
