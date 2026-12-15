import { buildReal, unpackCard } from "../../../shared/src/codec.ts";
import { buildDictionary } from "../../../shared/src/dictionary.ts";
import { scoreChain } from "../../../shared/src/score.ts";
import { decodeStrokes, encodeStrokes, type Stroke } from "../../../shared/src/strokes.ts";
import { doodle } from "./doodle.ts";
import { lossyCodec } from "./lossy.ts";
import type { Address, Award, Check, Game, PrintedChain, Room, RoomSettings, Tally, Turn } from "./types.ts";

const HOLD_MS = 10 * 60_000;
const ME: Address = "0x00000000000000000000000000000000000fa001";
const BOT = (i: number): Address => `0x0000000000000000000000000000000000b07${i.toString(16).padStart(3, "0")}`;

const rand = (n: number) => crypto.getRandomValues(new Uint32Array(1))[0]! % n;
const randomCard = () => Array.from({ length: 8 }, () => rand(4096));
const shuffle = <T>(a: T[]) => {
  for (let i = a.length - 1; i > 0; i--) { const j = rand(i + 1); [a[i], a[j]] = [a[j]!, a[i]!]; }
  return a;
};
const randomMask = () => shuffle([0, 1, 2, 3, 4, 5, 6, 7]).slice(0, 3).reduce((m, i) => m | (1 << i), 0);

interface Chain extends PrintedChain {
  /** step of the next page to be written */
  step: number;
  lossy?: boolean;
  words: number[];
  touched: Set<string>;
  pool: string | null;
  mask: number;
  printed: boolean;
  hold: { player: string; until: number } | null;
}
interface FakeRoom { settings: RoomSettings; taken: string[]; round: number; deadline: number; chains: Chain[] }

export class FakeGame implements Game {
  readonly mode = "practice" as const;
  readonly live = null;
  private me: Address | null = null;
  /** Free join cards handed out, so a drawing to guess and a word to draw take turns. */
  private dealt = 0;
  /** Loaded with the first Lossy Fax room. */
  private codec: Awaited<ReturnType<typeof lossyCodec>> | null = null;
  private rooms: FakeRoom[] = [];
  private chains: Chain[] = [];
  private votes = new Map<string, number>();
  private hidden = new Set<string>();

  constructor(private readonly delayMs = 700) {
    const dictHash = buildDictionary().hash;
    for (let i = 0; i < 2; i++) this.playOut(this.newChain(dictHash, 5, BOT(1), null));
  }

  player() { return this.me; }
  async connect() { await this.wait(); return (this.me = ME); }
  session() { return this.me ? { sessionKey: BOT(0), expiry: Math.floor(Date.now() / 1000) + 86400 * 30 } : null; }
  async revokeSession() { await this.wait(); this.me = null; }

  async createRoom(settings: RoomSettings, progress: (s: string) => void) {
    this.need();
    if (settings.seats < 4 || settings.seats > 12) throw new Error("A room has 4 to 12 seats");
    progress("Dialling the room");
    if (settings.lossy) this.codec = await lossyCodec();
    await this.wait();
    this.rooms.push({ settings: { ...settings }, taken: [], round: 0, deadline: 0, chains: [] });
    return String(this.rooms.length - 1);
  }

  async joinRoom(roomId: string, inviteSecret: string, progress: (s: string) => void) {
    const me = this.need();
    const room = this.fakeRoom(roomId);
    if (room.taken.includes(me)) return;
    if (room.settings.inviteSecret !== inviteSecret) throw new Error("That invite is not valid");
    if (room.taken.length >= room.settings.seats) throw new Error("The room is full");
    progress("Taking a seat");
    await this.wait();
    room.taken.push(me);
    if (room.settings.botsAllowed) while (room.taken.length < room.settings.seats) room.taken.push(BOT(room.taken.length));
    if (room.taken.length === room.settings.seats) {
      room.chains = room.taken.map((p) => this.newChain(room.settings.dictHash, room.settings.seats, p, null));
      for (const c of room.chains) c.lossy = room.settings.lossy;
      this.openRound(room);
    }
  }

  async room(roomId: string): Promise<Room> {
    const r = this.fakeRoom(roomId);
    const seat = this.me ? r.taken.indexOf(this.me) : -1;
    return {
      id: roomId, creator: ME, teams: false, lossy: !!r.settings.lossy, steps: r.settings.seats, teamScores: null, seats: r.settings.seats, taken: [...r.taken], mySeat: seat < 0 ? null : seat,
      round: r.round, started: r.chains.length > 0, finished: r.chains.length > 0 && r.round >= r.settings.seats,
      deadline: r.deadline, dictHash: r.settings.dictHash, chainIds: r.chains.map((c) => c.id),
    };
  }

  async roomTurn(roomId: string): Promise<Turn | null> {
    const me = this.need();
    const room = this.fakeRoom(roomId);
    const seat = room.taken.indexOf(me);
    const n = room.settings.seats;
    if (seat < 0 || !room.chains.length || room.round >= n) return null;
    const chain = room.chains[(seat - room.round + n) % n]!;
    if (chain.step !== room.round) return null;
    return this.turnFor(chain, room.deadline);
  }

  async advance(roomId: string) {
    const room = this.fakeRoom(roomId);
    if (!room.chains.length || room.round >= room.settings.seats || Date.now() <= room.deadline) return;
    for (const c of room.chains) if (c.step === room.round) this.blank(c);
    this.closeRound(room);
  }

  async takeTurn(poolId: string, progress: (s: string) => void): Promise<Turn> {
    const me = this.need();
    progress("Waiting for the line");
    await this.wait();
    const now = Date.now();
    let chain = this.chains.find((c) => c.pool === poolId && c.hold?.player === me && c.hold.until > now);
    if (!chain) {
      const free = poolId === "0";
      const guess = this.dealt % 2 === 0;
      chain = this.chains.find((c) =>
        c.pool === poolId && c.step < c.length && !c.touched.has(me) && !(c.hold && c.hold.until > now)
        && (!free || (c.step % 2 === 0) === guess));
      // Free join never runs out: bots play a chain up to the page that is wanted.
      chain ??= free ? this.pending(guess ? 2 : 1) : this.newChain(buildDictionary().hash, 5, me, poolId);
      if (free) this.dealt++;
      chain.hold = { player: me, until: now + HOLD_MS };
      chain.touched.add(me);
    }
    return this.turnFor(chain, chain.hold!.until);
  }

  async skipTurn(turn: Turn) {
    this.chain(turn.chainId).hold = null;
  }

  async submitWords(turn: Turn, ids: number[], progress: (s: string) => void) {
    const chain = this.owned(turn);
    if (ids.length !== 1) throw new Error("Pick one word");
    progress("Encrypting your picks");
    await this.wait();
    this.writeWords(chain, this.need(), ids);
    this.settle(chain);
  }

  async submitDrawing(turn: Turn, strokes: Stroke[], progress: (s: string) => void) {
    const chain = this.owned(turn);
    progress("Sealing the drawing");
    const bytes = encodeStrokes(strokes);
    await this.wait();
    this.writeDrawing(chain, this.need(), decodeStrokes(bytes));
    this.settle(chain);
  }

  async covers() {
    return this.chains.filter((c) => c.printed).map((c) => this.snapshot(c)).reverse().map((c) => {
      const first = c.drawings.find((d) => d.strokes || d.code);
      return { id: c.id, dictHash: c.dictHash, prompt: c.promptWords, ending: c.drawings.flatMap((d) => d.readings.slice(0, 1)).at(-1)?.words ?? [], strokes: first?.strokes ?? null, code: first?.code };
    });
  }
  async print(chainId: string) {
    const chain = this.chain(chainId);
    if (!chain.printed) throw new Error("This roll has not printed yet");
    return this.snapshot(chain);
  }

  async verify(chainId: string): Promise<Check[]> {
    await this.print(chainId);
    return [{ label: "Practice roll", ok: false, detail: "Practice rolls live only in this tab. There is nothing on-chain to verify." }];
  }

  async score(player: Address) {
    const total = { relay: 0, rarity: 0 };
    for (const chain of this.chains.filter((c) => c.printed)) {
      const p = scoreChain(chain).get(player);
      if (p) { total.relay += p.relay; total.rarity += p.rarity; }
    }
    return total;
  }

  async vote(chainId: string, award: Award, step: number) {
    this.need();
    this.votes.set(`${chainId}:${award}`, step);
  }
  async tally(chainId: string): Promise<Tally> {
    const tally: Tally = { drift: {}, save: {}, prompt: {} };
    for (const award of Object.keys(tally) as Award[]) {
      const step = this.votes.get(`${chainId}:${award}`);
      if (step !== undefined) tally[award][step] = 1;
    }
    return tally;
  }
  async report(chainId: string, step: number) { this.hidden.add(`${chainId}:${step}`); }
  async hiddenPages() { return new Set(this.hidden); }

  private need(): Address {
    if (!this.me) throw new Error("Connect first");
    return this.me;
  }
  private wait() { return new Promise((r) => setTimeout(r, this.delayMs)); }
  private fakeRoom(id: string) {
    const room = this.rooms[Number(id)];
    if (!room) throw new Error("No such room");
    return room;
  }
  private chain(id: string) {
    const chain = this.chains[Number(id)];
    if (!chain) throw new Error("No such roll");
    return chain;
  }
  private owned(turn: Turn) {
    const chain = this.chain(turn.chainId);
    const me = this.need();
    if (chain.step !== turn.step) throw new Error("That page has already moved on");
    if (chain.pool !== null && !(chain.hold?.player === me && chain.hold.until > Date.now())) {
      throw new Error("Your hold on this page expired");
    }
    return chain;
  }

  private newChain(dictHash: Address, length: number, starter: string, pool: string | null): Chain {
    const chain: Chain = {
      id: String(this.chains.length), dictHash, length, starter, pool, step: 0, words: [],
      promptCard: randomCard(), promptWords: [], drawings: [], touched: new Set([starter]),
      mask: 0, printed: false, hold: null,
    };
    this.chains.push(chain);
    return chain;
  }

  private pending(steps: number) {
    const chain = this.newChain(buildDictionary().hash, 5, BOT(2 + rand(8)), "0");
    for (let k = 0; k < steps; k++) this.botStep(chain);
    return chain;
  }

  private turnFor(chain: Chain, deadline: number): Turn {
    const base = { chainId: chain.id, step: chain.step, deadline, dictHash: chain.dictHash };
    if (chain.step === 0) return { ...base, kind: "prompt", card: [...chain.promptCard] };
    if (chain.step % 2 === 1) return { ...base, kind: "draw", words: [...chain.words], slotMask: chain.mask, lossy: chain.lossy };
    const drawing = chain.drawings[chain.drawings.length - 1]!;
    return { ...base, kind: "read", card: [...drawing.card], strokes: drawing.strokes ?? [], code: drawing.code };
  }

  private writeWords(chain: Chain, player: string, ids: number[]) {
    chain.touched.add(player);
    if (chain.step === 0) { chain.starter = player; chain.promptWords = ids; }
    else chain.drawings[chain.drawings.length - 1]!.readings.push({ player, words: ids });
    chain.words = ids;
    chain.mask = randomMask();
    chain.step++;
  }

  private writeDrawing(chain: Chain, drawer: string, strokes: Stroke[] | null) {
    chain.touched.add(drawer);
    // Stand-in for the on-chain card: real words at the masked slots, random decoys elsewhere.
    const real = unpackCard(buildReal(chain.mask, chain.words));
    const card = randomCard().map((decoy, i) => (strokes && chain.words.length && (chain.mask >> i) & 1 ? real[i]! : decoy));
    const code = chain.lossy && strokes ? this.codec!.encodeDrawing(strokes) : undefined;
    chain.drawings.push({ step: chain.step, drawer, card, mask: strokes && chain.words.length ? chain.mask : undefined, strokes: code ? null : strokes, code, readings: [] });
    chain.step++;
  }

  private blank(chain: Chain) {
    if (chain.step > 0 && chain.step % 2 === 1) this.writeDrawing(chain, "", null);
    else this.writeWords(chain, "", []);
  }

  private botStep(chain: Chain) {
    const bot = BOT((chain.step % 11) + 1);
    if (chain.step === 0) this.writeWords(chain, chain.starter, chain.promptCard.slice(0, 1));
    else if (chain.step % 2 === 1) this.writeDrawing(chain, bot, doodle(rand(2 ** 31) + 1));
    else {
      const card = chain.drawings[chain.drawings.length - 1]!.card;
      this.writeWords(chain, bot, shuffle([...card]).slice(0, 1));
    }
    if (chain.step >= chain.length) chain.printed = true;
  }

  private playOut(chain: Chain) {
    while (!chain.printed) this.botStep(chain);
  }

  /** After the human moves: free the hold, let bots catch up in rooms, print when complete. */
  private settle(chain: Chain) {
    chain.hold = null;
    const room = this.rooms.find((r) => r.chains.includes(chain));
    if (room) {
      for (const c of room.chains) {
        const writer = room.taken[(room.chains.indexOf(c) + room.round) % room.settings.seats]!;
        if (c.step === room.round && writer !== this.me && room.settings.botsAllowed) this.botStep(c);
      }
      if (room.chains.every((c) => c.step > room.round)) this.closeRound(room);
    } else if (chain.step >= chain.length) {
      const last = chain.drawings[chain.drawings.length - 1];
      // Extra readers of the final drawing, so rarity points have something to measure.
      while (last && last.readings.length < 3) last.readings.push({ player: BOT(9 + last.readings.length), words: shuffle([...last.card]).slice(0, 1) });
      chain.printed = true;
    }
  }

  private openRound(room: FakeRoom) {
    const drawing = room.round % 2 === 1;
    room.deadline = Date.now() + 1000 * (drawing ? room.settings.drawSecs : room.settings.readSecs);
  }

  private closeRound(room: FakeRoom) {
    room.round++;
    if (room.round >= room.settings.seats) for (const c of room.chains) c.printed = true;
    else this.openRound(room);
  }

  private snapshot(c: Chain): PrintedChain {
    return structuredClone({
      id: c.id, dictHash: c.dictHash, starter: c.starter, length: c.length,
      promptCard: c.promptCard, promptWords: c.promptWords, drawings: c.drawings,
    });
  }
}
