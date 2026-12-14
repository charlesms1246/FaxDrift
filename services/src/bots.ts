/**
 * Rule-based bots. A bot is an ordinary player: it signs moves with its own key and they travel
 * through the relayer like anyone else's. It can only read what the contract allows its seat to read.
 */
import { hexToBytes, keccak256, type Hex, type LocalAccount, zeroAddress } from "viem";
import { buildReal, eip712Domain, MoveKind, moveMessage, moveTypes, packWords, unpackCard, unpackWords, type Move } from "../../shared/src/codec.ts";
import { decodeStrokes, encodeStrokes, type Stroke } from "../../shared/src/strokes.ts";
import { open, seal } from "../../shared/src/seal.ts";
import { buildDictionary, type Dictionary } from "../../shared/src/dictionary.ts";
import type { Guesser } from "./vision.ts";
import type { GameReader } from "./chain.ts";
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
  /** A vision model that reads drawings; without it, or if it fails, bots guess at random. */
  guess?: Guesser;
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
  /** Bot seats still allowed to be taken during the current tick. */
  private spare = Infinity;

  constructor(deps: BotDeps) {
    this.deps = deps;
  }

  async tick(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      const count = await this.deps.game.roomCount();
      this.spare = await this.spareSeats(count);
      for (let id = 1n; id <= count; id++) {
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
      const room = await game.room(id);
      if (room.round >= (await game.roomShape(id))[1]) continue;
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

  private async room(id: bigint) {
    const { game, bots } = this.deps;
    const room = await game.room(id);
    const [teams, steps] = await game.roomShape(id);
    if (room.round >= steps) return;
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

  private async turn(bot: Bot, chainId: bigint, step: number) {
    const { game, relayer } = this.deps;
    const owner = { type: "eaddress", value: bot.account.address } as const;

    if (step === 0) {
      const own = await game.page(chainId, 0);
      const [card] = await bot.fhe.decrypt([own.card]);
      const words = packWords(pick(unpackCard(card!), 2));
      const input = await bot.fhe.encrypt([owner, { type: "euint64", value: words }], relayer);
      return this.send(bot, MoveKind.SubmitWords, chainId, step, input);
    }

    const prev = await game.page(chainId, step - 1);
    if (step % 2 === 1) {
      const own = await game.page(chainId, step);
      let words: number[] = [];
      let mask = 0n;
      if (prev.submitted) {
        const [w, m] = await bot.fhe.decrypt([prev.words, own.slotMask]);
        words = unpackWords(w!);
        mask = m!;
      }
      const { key, sealed } = await seal(encodeStrokes(words.length ? words.flatMap((w) => this.deps.doodle(w)) : scribble(Number(chainId) * 31 + step)));
      // With no mask (blank page before) the contract ignores the real words.
      const real = mask === 0n ? 0n : buildReal(Number(mask), words);
      const input = await bot.fhe.encrypt([owner, { type: "euint128", value: key }, { type: "euint128", value: real }], relayer);
      const sealedDrawing = `0x${Buffer.from(sealed).toString("hex")}` as Hex;
      return this.send(bot, MoveKind.SubmitDrawing, chainId, step, { ...input, sealedDrawing });
    }

    let words: number[] = [];
    if (prev.submitted) {
      const [card] = await bot.fhe.decrypt([prev.card]);
      // Fetch the drawing as a player would, and refuse bytes that do not match the chain.
      const sealed = await this.deps.drawing(prev.sealedHash);
      if (sealed && keccak256(sealed) !== prev.sealedHash) throw new Error("drawing does not match its hash");
      const ids = unpackCard(card!);
      words = sealed ? await this.look(bot, chainId, prev.key, sealed, ids) : [];
      if (!words.length) words = pick(ids, 1 + Math.floor(Math.random() * 3));
    }
    const input = await bot.fhe.encrypt([owner, { type: "euint64", value: packWords(words) }], relayer);
    return this.send(bot, MoveKind.SubmitWords, chainId, step, input);
  }

  private async look(bot: Bot, chainId: bigint, keyHandle: Hex, sealed: Hex, ids: number[]): Promise<number[]> {
    if (!this.deps.guess) return [];
    try {
      const { words, hash } = dictionary();
      // Custom room dictionaries are not stored here, so their ids have no words to offer a model.
      if ((await this.deps.game.chain(chainId)).dictHash !== hash) return [];
      const [key] = await bot.fhe.decrypt([keyHandle]);
      const strokes = decodeStrokes(await open(key!, hexToBytes(sealed)));
      return (await this.deps.guess(strokes, ids.map((id) => words[id]!))).map((i) => ids[i]!);
    } catch (e) {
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
