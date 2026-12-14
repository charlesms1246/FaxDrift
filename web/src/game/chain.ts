import { bytesToHex, encodeAbiParameters, hexToBytes, keccak256, parseEventLogs, toFunctionSelector, type Abi, type Hex, type Log } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import {
  Award as AwardId, buildReal, delegateTypes, eip712Domain, MoveKind, moveMessage, moveTypes, packWords,
  unpackCard, unpackWords, voteTypes, type Move,
} from "../../../shared/src/codec.ts";
import { open, seal } from "../../../shared/src/seal.ts";
import { scoreChain, type Points } from "../../../shared/src/score.ts";
import { decodeStrokes, encodeStrokes, type Stroke } from "../../../shared/src/strokes.ts";
import { gameAbi } from "./abi.ts";
import { inviteSignature } from "./invite.ts";
import { retireKey, revokeKey } from "./revoke.ts";
import { LiveChain, roomData } from "./live.ts";
import { lossyCodec } from "./lossy.ts";
import type { RelayerApi } from "./relayer.ts";
import type {
  Address, Award, Check, Game, PrintedChain, PrintedDrawing, Progress, Room, RoomSettings, Session, Tally, Turn,
} from "./types.ts";

const ZERO32 = `0x${"0".repeat(64)}` as const;
const SESSION_SECS = 30 * 86400;
const RENEW_SECS = 86400;
const MOVE_SECS = 600;
/** Keeps each public decryption request under the service's size limit. */
const DECRYPT_CHUNK = 12;
const GALLERY_SIZE = 12;
const GALLERY_SCAN = 100;

export type FheInput =
  | { type: "eaddress"; value: Hex }
  | { type: "euint64" | "euint128" | "euint256"; value: bigint };

export interface Fhe {
  /** `user` is whoever will send the transaction: the input proof is bound to it. */
  encrypt(values: FheInput[], user: Address, contract?: Address): Promise<{ handles: Hex[]; inputProof: Hex }>;
  userDecrypt(handles: Hex[], contract?: Address): Promise<bigint[]>;
  publicDecrypt(handles: Hex[]): Promise<{ values: bigint[]; encoded: Hex; proof: Hex }>;
}

export interface Wallet {
  address: Address;
  signTypedData(data: Record<string, unknown>): Promise<Hex>;
  /** Send a transaction from the player's own wallet, paying gas, and return its logs. */
  write(address: Address, abi: Abi, functionName: string, args: readonly unknown[]): Promise<Log[]>;
}

export interface ChainDeps {
  chainId: number;
  contract: Address;
  api: RelayerApi;
  fhe: Fhe;
  read(functionName: string, args?: readonly unknown[]): Promise<unknown>;
  /** Reads from a contract other than the game, such as the token or the stake escrow. */
  readAt(address: Address, abi: Abi, functionName: string, args?: readonly unknown[]): Promise<unknown>;
  receiptLogs(hash: Hex): Promise<Log[]>;
  /** Timestamp of the latest block, in seconds. */
  chainTime(): Promise<number>;
  verifyKms(handles: Hex[], encoded: Hex, proof: Hex): Promise<boolean>;
  connectWallet(): Promise<Wallet>;
  /** The address that will relay moves, or null while the relayer cannot be reached. */
  relayerAddress(): Promise<Address | null>;
  /** The sealed bytes of a page as they were posted in its transaction. */
  sealedFromChain(chainId: bigint, step: number, sealedHash: Hex): Promise<Hex>;
  /** Points the contract emitted when it settled a roll, or null if that event was not found. */
  emittedPoints(chainId: bigint): Promise<({ player: string } & Points)[] | null>;
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem">;
  pollMs?: number;
}

interface RoomView {
  creator: Address; seats: number; joined: number; round: number; deadline: bigint; dictHash: Address; lossy: boolean;
}
interface ChainView { roomId: bigint; length: number; printed: boolean; settled: boolean; dictHash: Address }
interface PageView {
  author: Address; submitted: boolean; sealedHash: Hex; words: Hex; key: Hex; card: Hex; slotMask: Hex;
}
interface StoredSession { key: Hex; expiry: number }

const REASONS: Record<string, string> = {
  TurnLimit: "you have used all of today's turns here",
  DayOver: "that day's roll has closed",
  HasHold: "you are already holding a page",
  NoHold: "your hold on that page expired",
  RoomInactive: "the host has not paid for this room yet",
  RoomFull: "the room is full",
  BadInvite: "that invite is not valid",
  WrongStep: "the round has moved on",
  Expired: "the move arrived too late; check your device clock and try again",
};
/** The relayer may report a contract error by name or by its 4-byte selector. */
export function bounceReason(error: string): string {
  const name = Object.keys(REASONS).find((n) => n === error || error.includes(toFunctionSelector(`${n}()`)));
  return name ? REASONS[name]! : error;
}
const slotsOf = (mask: number) => [0, 1, 2, 3, 4, 5, 6, 7].filter((i) => (mask >> i) & 1);
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const id = (text: string) => {
  if (!/^\d{1,20}$/.test(text)) throw new Error("No such number");
  return BigInt(text);
};

export class ChainGame implements Game {
  readonly mode = "chain" as const;
  private wallet: Wallet | null = null;
  private turns = new Map<string, Turn>();
  private printed = new Map<string, PrintedChain>();

  readonly live: LiveChain;

  constructor(private readonly deps: ChainDeps) {
    this.live = new LiveChain(deps, () => this.need(), () => this.domain(), async () => (await this.ensureSession(() => {})).key);
  }

  player() { return this.wallet?.address ?? null; }

  session(): Session | null {
    const stored = this.storedSession();
    return stored ? { sessionKey: privateKeyToAccount(stored.key).address, expiry: stored.expiry } : null;
  }

  async connect(progress: Progress): Promise<Address> {
    progress("Waiting for your wallet");
    const wallet = await this.deps.connectWallet();
    this.turns.clear();
    this.wallet = wallet;
    try {
      // With the relayer down there is nothing to delegate to: moves then go from the wallet itself.
      if (await this.deps.relayerAddress()) await this.ensureSession(progress);
    } catch (e) {
      this.wallet = null;
      throw e;
    }
    return wallet.address;
  }

  async revokeSession() {
    const wallet = this.need();
    const session = this.session();
    if (!session) return;
    await revokeKey(this.deps, wallet, this.domain(), session.sessionKey, () => {});
    this.deps.storage.removeItem(this.key("session"));
    this.wallet = null;
  }

  async createRoom(settings: RoomSettings, progress: Progress): Promise<string> {
    const data = roomData(settings);
    const logs = await this.send(settings.teams ? MoveKind.CreateTeamRoom : MoveKind.CreateRoom, 0n, 0, progress, { data });
    const mine = parseEventLogs({ abi: gameAbi, eventName: "RoomCreated", logs })
      .filter((l) => same(l.address, this.deps.contract) && same(l.args.creator, this.need().address));
    const roomId = mine.at(-1)?.args.roomId;
    if (roomId === undefined) throw new Error("The room was not created");
    return roomId.toString();
  }

  async joinRoom(roomId: string, inviteSecret: string, progress: Progress) {
    const data = await inviteSignature(inviteSecret, this.domain(), id(roomId), this.need().address);
    await this.send(MoveKind.JoinRoom, id(roomId), 0, progress, { data });
  }

  async room(roomId: string): Promise<Room> {
    const n = id(roomId);
    const [view, taken, chains, [teams, steps]] = await Promise.all([
      this.deps.read("room", [n]) as Promise<RoomView>,
      this.deps.read("seatsOf", [n]) as Promise<Address[]>,
      this.deps.read("chainsOf", [n]) as Promise<bigint[]>,
      this.deps.read("roomShape", [n]) as Promise<[boolean, number]>,
    ]);
    if (!view.seats) throw new Error("No such room");
    const me = this.player();
    const seat = me ? taken.findIndex((p) => same(p, me)) : -1;
    const started = view.joined === view.seats;
    const finished = started && view.round >= steps;
    let teamScores: [number, number] | null = null;
    if (teams && finished) {
      const relay = await Promise.all(taken.map((p) => this.deps.read("roomRelay", [n, p])));
      teamScores = [0, 1].map((t) => relay.reduce<number>((sum, v, seat) => sum + (seat % 2 === t ? Number(v) : 0), 0)) as [number, number];
    }
    return {
      teams, steps, teamScores, lossy: view.lossy, id: roomId, creator: view.creator, seats: view.seats, taken: [...taken], mySeat: seat < 0 ? null : seat, round: view.round,
      started, finished, deadline: Number(view.deadline) * 1000,
      dictHash: view.dictHash, chainIds: chains.map(String),
    };
  }

  async roomTurn(roomId: string): Promise<Turn | null> {
    const room = await this.room(roomId);
    if (room.mySeat === null || !room.started || room.finished) return null;
    // Team rooms: seat 2(s - 1) + t plays step s of team t. Classic: seat (c + s) % seats plays chain c.
    if (room.teams && Math.floor(room.mySeat / 2) !== room.round - 1) return null;
    const chainId = room.chainIds[room.teams ? room.mySeat % 2 : (room.mySeat - room.round + room.seats) % room.seats];
    if (chainId === undefined) return null;
    if ((await this.page(BigInt(chainId), room.round)).submitted) return null;
    return this.turn(chainId, room.round, room.deadline);
  }

  async advance(roomId: string) {
    await this.need().write(this.deps.contract, gameAbi, "advance", [id(roomId)]);
  }

  async takeTurn(poolId: string, progress: Progress): Promise<Turn> {
    const me = this.need().address;
    const held = (await this.deps.read("holdOf", [me])) as { chainId: bigint; step: number; expiry: number };
    if (held.expiry * 1000 > Date.now()) return this.turn(held.chainId.toString(), held.step, held.expiry * 1000);
    const logs = await this.send(MoveKind.TakeTurn, id(poolId), 0, progress);
    const taken = parseEventLogs({ abi: gameAbi, eventName: "TurnTaken", logs })
      .filter((l) => same(l.address, this.deps.contract) && same(l.args.player, me))
      .at(-1);
    if (!taken) throw new Error("No page was handed out. Try again");
    progress("Decrypting your page");
    return this.turn(taken.args.chainId.toString(), taken.args.step, Number(taken.args.expiry) * 1000);
  }

  async skipTurn(turn: Turn, progress: Progress) {
    await this.send(MoveKind.SkipTurn, id(turn.chainId), turn.step, progress);
  }

  async submitWords(turn: Turn, ids: number[], progress: Progress) {
    if (ids.length < 1) throw new Error("Pick 1 to 3 words");
    const words = packWords(ids);
    progress("Encrypting your picks");
    const relayer = await this.deps.relayerAddress();
    const me = this.need().address;
    const input = await this.deps.fhe.encrypt([
      { type: "eaddress", value: me },
      { type: "euint64", value: words },
    ], relayer ?? me);
    await this.send(MoveKind.SubmitWords, id(turn.chainId), turn.step, progress, input, relayer);
  }

  async submitDrawing(turn: Turn, strokes: Stroke[], progress: Progress) {
    if (turn.kind !== "draw") throw new Error("This page is not for drawing");
    if (turn.lossy) return this.submitCode(turn, strokes, progress);
    progress("Sealing the drawing");
    const { key, sealed } = await seal(encodeStrokes(strokes));
    // A blank previous page has no slot mask, so there are no real words to place.
    const real = slotsOf(turn.slotMask).length === 3 ? buildReal(turn.slotMask, turn.words) : 0n;
    const relayer = await this.deps.relayerAddress();
    const me = this.need().address;
    const input = await this.deps.fhe.encrypt([
      { type: "eaddress", value: me },
      { type: "euint128", value: key },
      { type: "euint128", value: real },
    ], relayer ?? me);
    await this.send(MoveKind.SubmitDrawing, id(turn.chainId), turn.step, progress,
      { ...input, sealedDrawing: bytesToHex(sealed) }, relayer);
  }

  /** A Lossy Fax page: the drawing itself is squeezed into four encrypted words, with nothing sealed. */
  private async submitCode(turn: Turn & { kind: "draw" }, strokes: Stroke[], progress: Progress) {
    progress("Squeezing the drawing");
    const { encodeDrawing } = await lossyCodec();
    const code = encodeDrawing(strokes);
    const real = slotsOf(turn.slotMask).length === 3 ? buildReal(turn.slotMask, turn.words) : 0n;
    const relayer = await this.deps.relayerAddress();
    const me = this.need().address;
    const input = await this.deps.fhe.encrypt([
      { type: "eaddress", value: me },
      ...code.map((value) => ({ type: "euint256" as const, value })),
      { type: "euint128", value: real },
    ], relayer ?? me);
    await this.send(MoveKind.SubmitCode, id(turn.chainId), turn.step, progress, input, relayer);
  }

  async prints(): Promise<PrintedChain[]> {
    const count = Number(await this.deps.read("chainCount"));
    const found: PrintedChain[] = [];
    for (let n = count; n > 0 && n > count - GALLERY_SCAN && found.length < GALLERY_SIZE; n--) {
      const view = await this.chainView(BigInt(n));
      if (view.printed) found.push(await this.print(String(n)));
    }
    return found;
  }

  async print(chainId: string): Promise<PrintedChain> {
    const cached = this.printed.get(chainId);
    if (cached) return cached;
    const { chain } = await this.reveal(chainId);
    this.printed.set(chainId, chain);
    return chain;
  }

  async verify(chainId: string): Promise<Check[]> {
    const { chain, decrypted, masks, settled, sealedOk } = await this.reveal(chainId, true);
    const checks: Check[] = [];
    const add = (label: string, ok: boolean, detail: string) => checks.push({ label, ok, detail });

    let signed = true;
    for (const d of decrypted) signed &&= await this.deps.verifyKms(d.handles, d.encoded, d.proof);
    add("KMS signatures over the revealed values", signed,
      `${decrypted.reduce((n, d) => n + d.handles.length, 0)} on-chain handles of this roll`);
    for (const [step, ok] of sealedOk) {
      add(`Drawing on page ${step + 1} matches its on-chain hash and opens`, ok, "bytes read from the transaction calldata, keccak256 checked, AES-128-CTR with the revealed key");
    }

    const onCard = (words: number[], card: number[]) => words.every((w) => card.includes(w));
    if (chain.promptCard.length) {
      add("Prompt words come from the dealt card", onCard(chain.promptWords, chain.promptCard), chain.promptWords.join(", ") || "blank");
    }
    let previous = chain.promptWords;
    for (const d of chain.drawings) {
      const mask = masks.get(d.step);
      if (d.card.length && mask !== undefined && previous.length) {
        const slots = slotsOf(mask);
        add(`Received words sit at the random slots of the card on page ${d.step + 1}`,
          slots.length === 3 && previous.every((w, i) => d.card[slots[i]!] === w), `slots ${slots.join(", ")}`);
        // Near decoys sit k slots above a real word, in its block of 16, with the lowest bit flipped.
        const shifts = [1, 2, 3, 4, 5, 6, 7].filter((k) => slots.every((from) => {
          const to = (from + k) % 8;
          return slots.includes(to) || (d.card[to]! >> 4 === d.card[from]! >> 4 && (d.card[to]! & 1) !== (d.card[from]! & 1));
        }));
        if (shifts.length) add(`Near decoys on page ${d.step + 1} share a word block with a real word`, true, `shift of ${shifts.join(" or ")} slots`);
        else add(`Near decoys on page ${d.step + 1}`, slots.length === 3, "none found: the random shift can be zero (1 chance in 8), which deals none");
      }
      if (d.card.length) {
        for (const [i, r] of d.readings.entries()) {
          add(`Reading ${i + 1} of page ${d.step + 1} picks from its card`, onCard(r.words, d.card), r.words.join(", ") || "blank");
        }
      }
      previous = d.readings[0]?.words ?? [];
    }

    if (!settled) {
      add("Scored on-chain", false, "waiting for finalize");
      return checks;
    }
    const table = (rows: ({ player: string } & Points)[]) =>
      rows.filter((r) => r.relay || r.rarity).map((r) => `${r.player.toLowerCase()} relay ${r.relay} rarity ${r.rarity}`).sort().join("; ");
    const emitted = await this.deps.emittedPoints(id(chainId));
    const mine = table([...scoreChain(chain)].map(([player, p]) => ({ player, ...p })));
    add("Scores recomputed here match the Points events", emitted !== null && table(emitted) === mine,
      emitted === null ? "the settlement event was not found on this RPC" : mine || "nobody scored");
    return checks;
  }

  async score(player: Address) {
    const [relay, rarity] = await Promise.all([this.deps.read("score", [player]), this.deps.read("rarityScore", [player])]);
    return { relay: Number(relay), rarity: Number(rarity) };
  }

  async vote(chainId: string, award: Award, step: number) {
    const wallet = this.need();
    const stored = await this.ensureSession(() => {});
    const account = privateKeyToAccount(stored.key);
    const sig = await account.signTypedData({
      domain: this.domain(), types: voteTypes, primaryType: "Vote",
      message: { voter: wallet.address, sessionKey: account.address, chainId: id(chainId), award: AwardId[award], step },
    });
    await this.deps.api.vote({ chainId, award, step, voter: wallet.address, sessionKey: account.address, sig });
  }

  async tally(chainId: string): Promise<Tally> {
    const raw = await this.deps.api.votes(chainId);
    const counts = (v: unknown) => Object.fromEntries(
      Object.entries(typeof v === "object" && v ? v : {}).filter(([, n]) => Number.isSafeInteger(n)),
    ) as Record<string, number>;
    return { drift: counts(raw.drift), save: counts(raw.save), prompt: counts(raw.prompt) };
  }

  async report(chainId: string, step: number, reason: string) {
    await this.deps.api.report({ chainId, step, reason: reason.slice(0, 200) });
  }

  hiddenPages() { return this.deps.api.hidden(); }

  private need(): Wallet {
    if (!this.wallet) throw new Error("Connect first");
    return this.wallet;
  }
  private domain() { return eip712Domain(this.deps.chainId, this.deps.contract); }
  private key(name: "session") {
    return `faxdrift:${name}:${this.deps.chainId}:${this.deps.contract}:${this.wallet?.address}`;
  }
  private stored<T>(name: "session"): T | null {
    try {
      const text = this.deps.storage.getItem(this.key(name));
      return text ? (JSON.parse(text) as T) : null;
    } catch {
      return null;
    }
  }
  private storedSession(): StoredSession | null {
    if (!this.wallet) return null;
    const s = this.stored<StoredSession>("session");
    return s && /^0x[0-9a-f]{64}$/i.test(s.key) && s.expiry > Date.now() / 1000 ? s : null;
  }

  /** Reuses the play key while the chain still accepts it, otherwise has the wallet delegate a new one. */
  private async ensureSession(progress: Progress): Promise<StoredSession> {
    const wallet = this.need();
    const soon = Math.floor(Date.now() / 1000) + RENEW_SECS;
    const current = this.storedSession();
    let replaced: Address | null = null;
    if (current) {
      const address = privateKeyToAccount(current.key).address;
      const expiry = Number(await this.deps.read("delegationExpiry", [wallet.address, address]));
      if (expiry > soon) return current;
      if (expiry > soon - RENEW_SECS) replaced = address;
    }
    const session: StoredSession = { key: generatePrivateKey(), expiry: soon - RENEW_SECS + SESSION_SECS };
    const account = privateKeyToAccount(session.key);
    const typed = {
      domain: this.domain(), types: delegateTypes, primaryType: "Delegate" as const,
      message: { player: wallet.address, sessionKey: account.address, expiry: BigInt(session.expiry) },
    };
    progress("Sign to create your play-only key");
    const playerSig = await wallet.signTypedData(typed);
    const sessionKeySig = await account.signTypedData(typed);
    progress("Registering the key");
    const hash = await this.deps.api.delegate({
      player: wallet.address, sessionKey: account.address, expiry: BigInt(session.expiry), playerSig, sessionKeySig,
    });
    await this.deps.receiptLogs(hash);
    this.deps.storage.setItem(this.key("session"), JSON.stringify(session));
    if (replaced) await retireKey(this.deps, wallet, this.domain(), replaced, progress);
    return session;
  }

  /** Sign a move with the play key, queue it at the relayer and wait until it is mined. */
  private async send(
    kind: number, target: bigint, step: number, progress: Progress,
    body: Partial<Pick<Move, "data" | "handles" | "inputProof" | "sealedDrawing">> = {},
    relayer?: Address | null,
  ): Promise<Log[]> {
    const wallet = this.need();
    const via = relayer === undefined ? await this.deps.relayerAddress() : relayer;
    const account = via ? privateKeyToAccount((await this.ensureSession(progress)).key) : null;
    const unsigned: Omit<Move, "sig"> = {
      player: wallet.address, sessionKey: account?.address ?? wallet.address,
      nonce: crypto.getRandomValues(new BigUint64Array(1))[0]!,
      // The contract judges expiry by block time, which a slow device clock can trail.
      deadline: BigInt(Math.max(Math.floor(Date.now() / 1000), await this.deps.chainTime().catch(() => 0)) + MOVE_SECS),
      kind, target, step, data: "0x", handles: [], inputProof: "0x", sealedDrawing: "0x", ...body,
    };
    if (!account) {
      progress("The relayer is down: sending from your wallet, you pay the gas");
      return wallet.write(this.deps.contract, gameAbi, "applyMove", [{ ...unsigned, sig: "0x" }]);
    }
    const sig = await account.signTypedData({
      domain: this.domain(), types: moveTypes, primaryType: "Move", message: moveMessage(unsigned),
    });
    progress("Dialling");
    const moveId = await this.deps.api.move({ ...unsigned, sig });
    for (let waited = 0; waited < MOVE_SECS * 1000; waited += this.deps.pollMs ?? 1500) {
      const status = await this.deps.api.status(moveId);
      if (status.status === "failed") throw new Error(`The fax bounced: ${bounceReason(String(status.error ?? "rejected"))}`);
      if (status.status === "applied" && status.txHash) return this.confirmed(status.txHash, unsigned);
      progress(status.status === "sent" ? "Transmitting on-chain" : "In the queue");
      await new Promise((r) => setTimeout(r, this.deps.pollMs ?? 1500));
    }
    throw new Error("The line timed out");
  }

  /** The relayer's word is not enough: the receipt it names must show this very move succeeding. */
  private async confirmed(hash: Hex, move: { player: Address; nonce: bigint }): Promise<Log[]> {
    const logs = await this.deps.receiptLogs(hash);
    const result = parseEventLogs({ abi: gameAbi, eventName: "MoveResult", logs }).find(
      (l) => same(l.address, this.deps.contract) && same(l.args.player, move.player) && l.args.nonce === move.nonce,
    );
    if (!result) throw new Error("The relayer reported a move that is not on-chain");
    if (!result.args.ok) throw new Error(`The fax bounced: ${bounceReason(result.args.errorSelector)}`);
    return logs;
  }

  private page(chainId: bigint, step: number) {
    return this.deps.read("page", [chainId, step]) as Promise<PageView>;
  }
  private chainView(chainId: bigint) {
    return this.deps.read("chain", [chainId]) as Promise<ChainView>;
  }

  /** Fetches a sealed drawing, refusing bytes that do not match the chain. */
  private async drawing(chainId: bigint, step: number, sealedHash: Hex, key: bigint, chainOnly = false): Promise<Stroke[]> {
    const checked = (sealed: Hex) => {
      if (!same(keccak256(sealed), sealedHash)) throw new Error("The drawing does not match the chain");
      return sealed;
    };
    const fromChain = async () => checked(await this.deps.sealedFromChain(chainId, step, sealedHash));
    // The relayer's copy is a shortcut; the transaction calldata is the source of truth.
    const sealed = chainOnly ? await fromChain() : await this.deps.api.blob(sealedHash).then(checked).catch(fromChain);
    return decodeStrokes(await open(key, hexToBytes(sealed)));
  }

  private async turn(chainId: string, step: number, deadline: number): Promise<Turn> {
    const cacheKey = `${chainId}:${step}`;
    const cached = this.turns.get(cacheKey);
    if (cached) return { ...cached, deadline };
    const n = BigInt(chainId);
    const view = await this.chainView(n);
    const { dictHash } = view;
    const lossy = step > 0 && (await this.isLossy(view));
    const base = { chainId, step, deadline, dictHash };
    let turn: Turn;
    if (step === 0) {
      const [card] = await this.decrypt([(await this.page(n, 0)).card]);
      turn = { ...base, kind: "prompt", card: unpackCard(card!) };
    } else if (step % 2 === 1) {
      const [previous, own] = await Promise.all([this.page(n, step - 1), this.page(n, step)]);
      const [words, mask] = await this.decrypt([previous.words, own.slotMask]);
      turn = { ...base, kind: "draw", words: unpackWords(words!), slotMask: Number(mask), lossy };
    } else {
      const previous = await this.page(n, step - 1);
      const handles = lossy ? await this.codeOf(n, step - 1) : null;
      if (handles) {
        const [card, ...code] = await this.decrypt([previous.card, ...handles]);
        turn = { ...base, kind: "read", card: previous.card === ZERO32 ? [] : unpackCard(card!), strokes: [], code };
      } else {
        const blank = previous.sealedHash === ZERO32;
        const [card, key] = await this.decrypt([previous.card, blank ? ZERO32 : previous.key]);
        // A drawing that fails to open is still readable as a blank page, so the chain can move on.
        const strokes = blank ? [] : await this.drawing(n, step - 1, previous.sealedHash, key!).catch(() => []);
        turn = { ...base, kind: "read", card: previous.card === ZERO32 ? [] : unpackCard(card!), strokes };
      }
    }
    this.turns.set(cacheKey, turn);
    return turn;
  }

  private async isLossy({ roomId }: ChainView) {
    return !!roomId && ((await this.deps.read("room", [roomId])) as RoomView).lossy;
  }

  /** The code handles of a page, or null if it has none. */
  private async codeOf(chainId: bigint, step: number) {
    const handles = (await this.deps.read("codeOf", [chainId, step])) as readonly Hex[];
    return handles.some((h) => h !== ZERO32) ? [...handles] : null;
  }

  /** Private decryption; unset handles read as zero. */
  private async decrypt(handles: Hex[]): Promise<bigint[]> {
    const set = handles.filter((h) => h !== ZERO32);
    const values = set.length ? await this.deps.fhe.userDecrypt(set) : [];
    return handles.map((h) => (h === ZERO32 ? 0n : values[set.indexOf(h)]!));
  }

  private async reveal(chainId: string, chainOnly = false) {
    const n = id(chainId);
    const view = await this.chainView(n);
    if (!view.printed) throw new Error("This roll has not printed yet");
    const handles = [...((await this.deps.read("handlesOf", [n])) as Hex[])];
    const decrypted: { handles: Hex[]; encoded: Hex; proof: Hex }[] = [];
    const values = new Map<string, bigint>();
    for (let i = 0; i < handles.length; i += DECRYPT_CHUNK) {
      const chunk = handles.slice(i, i + DECRYPT_CHUNK);
      const out = await this.deps.fhe.publicDecrypt(chunk);
      chunk.forEach((h, j) => values.set(h.toLowerCase(), out.values[j]!));
      decrypted.push({ handles: chunk, encoded: out.encoded, proof: out.proof });
    }
    // Only values that belong to this roll's signed handle list are shown.
    const find = (h: Hex) => (h === ZERO32 ? undefined : values.get(h.toLowerCase()));
    const clear = (h: Hex) => {
      const v = h === ZERO32 ? 0n : find(h);
      if (v === undefined) throw new Error("The roll is missing a revealed value");
      return v;
    };
    // Cards nobody read, and masks of pages that never arrived, are not revealed.
    const cardOf = (h: Hex) => {
      const v = find(h);
      return v === undefined ? [] : unpackCard(v);
    };

    const pages = await Promise.all(Array.from({ length: view.length }, (_, s) => this.page(n, s)));
    const lossy = await this.isLossy(view);
    const first = pages[0]!;
    const drawings: PrintedDrawing[] = [];
    const masks = new Map<number, number>();
    const sealedOk = new Map<number, boolean>();
    for (let step = 1; step < pages.length; step += 2) {
      const page = pages[step]!;
      const mask = find(page.slotMask);
      if (mask !== undefined) masks.set(step, Number(mask));
      let strokes: Stroke[] | null = null;
      if (page.sealedHash !== ZERO32) {
        strokes = await this.drawing(n, step, page.sealedHash, clear(page.key), chainOnly).catch(() => null);
        sealedOk.set(step, strokes !== null);
      }
      // Codes are not scored, so they are revealed outside the roll's handle list, one page at a time.
      const coded = lossy ? await this.codeOf(n, step) : null;
      let code: bigint[] | undefined;
      if (coded) {
        const out = await this.deps.fhe.publicDecrypt(coded);
        decrypted.push({ handles: coded, encoded: out.encoded, proof: out.proof });
        code = out.values;
      }
      const next = pages[step + 1];
      const side = next ? ((await this.deps.read("sideReadings", [n, step + 1])) as PageView[]) : [];
      const readings = [...(next ? [next] : []), ...side]
        .filter((p) => p.submitted && p.words !== ZERO32)
        .map((p) => ({ player: p.author as string, words: unpackWords(clear(p.words)) }));
      drawings.push({ step, drawer: page.author, card: cardOf(page.card), mask: masks.get(step), strokes, code, readings });
    }
    const chain: PrintedChain = {
      id: chainId, dictHash: view.dictHash, length: view.length, starter: first.submitted ? first.author : "",
      byGame: same(first.author, this.deps.contract), house: BigInt(view.roomId ?? 0) === 0n && same(first.author, this.deps.contract),
      promptCard: cardOf(first.card), promptWords: unpackWords(clear(first.words)), drawings,
    };
    return { chain, decrypted, masks, settled: view.settled, sealedOk };
  }
}
