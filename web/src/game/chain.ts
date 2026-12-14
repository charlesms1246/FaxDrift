import { bytesToHex, encodeAbiParameters, hexToBytes, keccak256, parseEventLogs, type Hex, type Log } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import {
  Award as AwardId, buildReal, delegateTypes, eip712Domain, MoveKind, moveMessage, moveTypes, packWords,
  revokeTypes, unpackCard, unpackWords, voteTypes, type Move,
} from "../../../shared/src/codec.ts";
import { open, seal } from "../../../shared/src/seal.ts";
import { decodeStrokes, encodeStrokes, type Stroke } from "../../../shared/src/strokes.ts";
import { gameAbi } from "./abi.ts";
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
  | { type: "euint64" | "euint128"; value: bigint };

export interface Fhe {
  encrypt(values: FheInput[]): Promise<{ handles: Hex[]; inputProof: Hex }>;
  userDecrypt(handles: Hex[]): Promise<bigint[]>;
  publicDecrypt(handles: Hex[]): Promise<{ values: bigint[]; encoded: Hex; proof: Hex }>;
}

export interface Wallet {
  address: Address;
  signTypedData(data: Record<string, unknown>): Promise<Hex>;
  advance(roomId: bigint): Promise<void>;
}

export interface ChainDeps {
  chainId: number;
  contract: Address;
  api: RelayerApi;
  fhe: Fhe;
  read(functionName: string, args?: readonly unknown[]): Promise<unknown>;
  receiptLogs(hash: Hex): Promise<Log[]>;
  verifyKms(handles: Hex[], encoded: Hex, proof: Hex): Promise<boolean>;
  connectWallet(): Promise<Wallet>;
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem">;
  pollMs?: number;
}

interface RoomView {
  seats: number; joined: number; round: number; deadline: bigint; dictHash: Address;
}
interface ChainView { length: number; printed: boolean; settled: boolean; dictHash: Address }
interface PageView {
  author: Address; submitted: boolean; sealedHash: Hex; words: Hex; key: Hex; card: Hex; slotMask: Hex;
}
interface StoredSession { key: Hex; expiry: number }
interface Hold { chainId: string; step: number }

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

  constructor(private readonly deps: ChainDeps) {}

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
      await this.ensureSession(progress);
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
    const playerSig = await wallet.signTypedData({
      domain: this.domain(), types: revokeTypes, primaryType: "Revoke",
      message: { player: wallet.address, sessionKey: session.sessionKey },
    });
    const hash = await this.deps.api.revoke({ player: wallet.address, sessionKey: session.sessionKey, playerSig });
    await this.deps.receiptLogs(hash);
    this.deps.storage.removeItem(this.key("session"));
    this.wallet = null;
  }

  async createRoom(settings: RoomSettings, progress: Progress): Promise<string> {
    const data = encodeAbiParameters(
      [{ type: "tuple", components: [
        { name: "seats", type: "uint8" }, { name: "drawSecs", type: "uint32" }, { name: "readSecs", type: "uint32" },
        { name: "dictHash", type: "bytes32" }, { name: "inviteHash", type: "bytes32" }, { name: "botsAllowed", type: "bool" },
      ] }],
      [{
        seats: settings.seats, drawSecs: settings.drawSecs, readSecs: settings.readSecs, dictHash: settings.dictHash,
        inviteHash: settings.inviteSecret ? keccak256(settings.inviteSecret as Hex) : ZERO32,
        botsAllowed: settings.botsAllowed,
      }],
    );
    const logs = await this.send(MoveKind.CreateRoom, 0n, 0, progress, { data });
    const mine = parseEventLogs({ abi: gameAbi, eventName: "RoomCreated", logs })
      .filter((l) => same(l.address, this.deps.contract) && same(l.args.creator, this.need().address));
    const roomId = mine.at(-1)?.args.roomId;
    if (roomId === undefined) throw new Error("The room was not created");
    return roomId.toString();
  }

  async joinRoom(roomId: string, inviteSecret: string, progress: Progress) {
    const data = encodeAbiParameters([{ type: "bytes32" }], [(inviteSecret || ZERO32) as Hex]);
    await this.send(MoveKind.JoinRoom, id(roomId), 0, progress, { data });
  }

  async room(roomId: string): Promise<Room> {
    const n = id(roomId);
    const [view, taken, chains] = await Promise.all([
      this.deps.read("room", [n]) as Promise<RoomView>,
      this.deps.read("seatsOf", [n]) as Promise<Address[]>,
      this.deps.read("chainsOf", [n]) as Promise<bigint[]>,
    ]);
    if (!view.seats) throw new Error("No such room");
    const me = this.player();
    const seat = me ? taken.findIndex((p) => same(p, me)) : -1;
    const started = view.joined === view.seats;
    return {
      id: roomId, seats: view.seats, taken: [...taken], mySeat: seat < 0 ? null : seat, round: view.round,
      started, finished: started && view.round >= view.seats, deadline: Number(view.deadline) * 1000,
      dictHash: view.dictHash, chainIds: chains.map(String),
    };
  }

  async roomTurn(roomId: string): Promise<Turn | null> {
    const room = await this.room(roomId);
    if (room.mySeat === null || !room.started || room.finished) return null;
    const chainId = room.chainIds[(room.mySeat - room.round + room.seats) % room.seats];
    if (chainId === undefined) return null;
    if ((await this.page(BigInt(chainId), room.round)).submitted) return null;
    return this.turn(chainId, room.round, room.deadline);
  }

  async advance(roomId: string) {
    await this.need().advance(id(roomId));
  }

  async takeTurn(poolId: string, progress: Progress): Promise<Turn> {
    const me = this.need().address;
    const held = this.stored<Hold>("hold");
    if (held) {
      const expiry = Number(await this.deps.read("holdExpiry", [BigInt(held.chainId), held.step, me]));
      if (expiry * 1000 > Date.now()) return this.turn(held.chainId, held.step, expiry * 1000);
      this.deps.storage.removeItem(this.key("hold"));
    }
    const logs = await this.send(MoveKind.TakeTurn, id(poolId), 0, progress);
    const taken = parseEventLogs({ abi: gameAbi, eventName: "TurnTaken", logs })
      .filter((l) => same(l.address, this.deps.contract) && same(l.args.player, me))
      .at(-1);
    if (!taken) throw new Error("No page was handed out. Try again");
    const hold: Hold = { chainId: taken.args.chainId.toString(), step: taken.args.step };
    this.deps.storage.setItem(this.key("hold"), JSON.stringify(hold));
    progress("Decrypting your page");
    return this.turn(hold.chainId, hold.step, Number(taken.args.expiry) * 1000);
  }

  async skipTurn(turn: Turn, progress: Progress) {
    await this.send(MoveKind.SkipTurn, id(turn.chainId), turn.step, progress);
    this.deps.storage.removeItem(this.key("hold"));
  }

  async submitWords(turn: Turn, ids: number[], progress: Progress) {
    if (ids.length < 1) throw new Error("Pick 1 to 3 words");
    const words = packWords(ids);
    progress("Encrypting your picks");
    const input = await this.deps.fhe.encrypt([
      { type: "eaddress", value: this.need().address },
      { type: "euint64", value: words },
    ]);
    await this.send(MoveKind.SubmitWords, id(turn.chainId), turn.step, progress, input);
    this.deps.storage.removeItem(this.key("hold"));
  }

  async submitDrawing(turn: Turn, strokes: Stroke[], progress: Progress) {
    if (turn.kind !== "draw") throw new Error("This page is not for drawing");
    progress("Sealing the drawing");
    const { key, sealed } = await seal(encodeStrokes(strokes));
    // A blank previous page has no slot mask, so there are no real words to place.
    const real = slotsOf(turn.slotMask).length === 3 ? buildReal(turn.slotMask, turn.words) : 0n;
    const input = await this.deps.fhe.encrypt([
      { type: "eaddress", value: this.need().address },
      { type: "euint128", value: key },
      { type: "euint128", value: real },
    ]);
    await this.send(MoveKind.SubmitDrawing, id(turn.chainId), turn.step, progress,
      { ...input, sealedDrawing: bytesToHex(sealed) });
    this.deps.storage.removeItem(this.key("hold"));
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
    const { chain, decrypted, masks, settled, sealedOk } = await this.reveal(chainId);
    const checks: Check[] = [];
    let signed = decrypted.length > 0;
    for (const d of decrypted) signed &&= await this.deps.verifyKms(d.handles, d.encoded, d.proof);
    checks.push({
      label: "KMS signatures over the revealed values", ok: signed,
      detail: `${decrypted.reduce((n, d) => n + d.handles.length, 0)} on-chain handles of this roll`,
    });
    for (const [step, ok] of sealedOk) {
      checks.push({ label: `Drawing on page ${step + 1} matches its on-chain hash and opens`, ok, detail: "keccak256 of the sealed bytes, then AES-128-CTR with the revealed key" });
    }
    const onCard = (words: number[], card: number[]) => words.every((w) => card.includes(w));
    checks.push({ label: "Prompt words come from the dealt card", ok: onCard(chain.promptWords, chain.promptCard), detail: chain.promptWords.join(", ") || "blank" });
    let previous = chain.promptWords;
    for (const d of chain.drawings) {
      const slots = slotsOf(masks.get(d.step) ?? 0);
      if (previous.length) {
        checks.push({
          label: `Received words sit at the random slots of the card on page ${d.step + 1}`,
          ok: slots.length === 3 && previous.every((w, i) => d.card[slots[i]!] === w),
          detail: `slots ${slots.join(", ")}`,
        });
      }
      for (const [i, r] of d.readings.entries()) {
        checks.push({ label: `Reading ${i + 1} of page ${d.step + 1} picks from its card`, ok: onCard(r.words, d.card), detail: r.words.join(", ") });
      }
      previous = d.readings[0]?.words ?? [];
    }
    checks.push({ label: "Scored on-chain", ok: settled, detail: settled ? "finalize accepted these values" : "waiting for finalize" });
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
  private key(name: "session" | "hold") {
    return `faxdrift:${name}:${this.deps.chainId}:${this.deps.contract}:${this.wallet?.address}`;
  }
  private stored<T>(name: "session" | "hold"): T | null {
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
    if (current) {
      const address = privateKeyToAccount(current.key).address;
      if (Number(await this.deps.read("delegationExpiry", [wallet.address, address])) > soon) return current;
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
    return session;
  }

  /** Sign a move with the play key, queue it at the relayer and wait until it is mined. */
  private async send(
    kind: number, target: bigint, step: number, progress: Progress,
    body: Partial<Pick<Move, "data" | "handles" | "inputProof" | "sealedDrawing">> = {},
  ): Promise<Log[]> {
    const wallet = this.need();
    const account = privateKeyToAccount((await this.ensureSession(progress)).key);
    const unsigned: Omit<Move, "sig"> = {
      player: wallet.address, sessionKey: account.address,
      nonce: crypto.getRandomValues(new BigUint64Array(1))[0]!,
      deadline: BigInt(Math.floor(Date.now() / 1000) + MOVE_SECS),
      kind, target, step, data: "0x", handles: [], inputProof: "0x", sealedDrawing: "0x", ...body,
    };
    const sig = await account.signTypedData({
      domain: this.domain(), types: moveTypes, primaryType: "Move", message: moveMessage(unsigned),
    });
    progress("Dialling");
    const moveId = await this.deps.api.move({ ...unsigned, sig });
    for (let waited = 0; waited < MOVE_SECS * 1000; waited += this.deps.pollMs ?? 1500) {
      const status = await this.deps.api.status(moveId);
      if (status.status === "failed") throw new Error(`The fax bounced: ${String(status.error ?? "rejected")}`);
      if (status.status === "applied" && status.txHash) return this.deps.receiptLogs(status.txHash);
      progress(status.status === "sent" ? "Transmitting on-chain" : "In the queue");
      await new Promise((r) => setTimeout(r, this.deps.pollMs ?? 1500));
    }
    throw new Error("The line timed out");
  }

  private page(chainId: bigint, step: number) {
    return this.deps.read("page", [chainId, step]) as Promise<PageView>;
  }
  private chainView(chainId: bigint) {
    return this.deps.read("chain", [chainId]) as Promise<ChainView>;
  }

  /** Fetches a sealed drawing, refusing bytes that do not match the chain. */
  private async drawing(sealedHash: Hex, key: bigint): Promise<Stroke[]> {
    const sealed = await this.deps.api.blob(sealedHash);
    if (!same(keccak256(sealed), sealedHash)) throw new Error("The drawing does not match the chain");
    return decodeStrokes(await open(key, hexToBytes(sealed)));
  }

  private async turn(chainId: string, step: number, deadline: number): Promise<Turn> {
    const cacheKey = `${chainId}:${step}`;
    const cached = this.turns.get(cacheKey);
    if (cached) return { ...cached, deadline };
    const n = BigInt(chainId);
    const { dictHash } = await this.chainView(n);
    const base = { chainId, step, deadline, dictHash };
    let turn: Turn;
    if (step === 0) {
      const [card] = await this.decrypt([(await this.page(n, 0)).card]);
      turn = { ...base, kind: "prompt", card: unpackCard(card!) };
    } else if (step % 2 === 1) {
      const [previous, own] = await Promise.all([this.page(n, step - 1), this.page(n, step)]);
      const [words, mask] = await this.decrypt([previous.words, own.slotMask]);
      turn = { ...base, kind: "draw", words: unpackWords(words!), slotMask: Number(mask) };
    } else {
      const previous = await this.page(n, step - 1);
      const blank = previous.sealedHash === ZERO32;
      const [card, key] = await this.decrypt([previous.card, blank ? ZERO32 : previous.key]);
      // A drawing that fails to open is still readable as a blank page, so the chain can move on.
      const strokes = blank ? [] : await this.drawing(previous.sealedHash, key!).catch(() => []);
      turn = { ...base, kind: "read", card: unpackCard(card!), strokes };
    }
    this.turns.set(cacheKey, turn);
    return turn;
  }

  /** Private decryption; unset handles read as zero. */
  private async decrypt(handles: Hex[]): Promise<bigint[]> {
    const set = handles.filter((h) => h !== ZERO32);
    const values = set.length ? await this.deps.fhe.userDecrypt(set) : [];
    return handles.map((h) => (h === ZERO32 ? 0n : values[set.indexOf(h)]!));
  }

  private async reveal(chainId: string) {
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
    const clear = (h: Hex) => {
      if (h === ZERO32) return 0n;
      const v = values.get(h.toLowerCase());
      if (v === undefined) throw new Error("The roll is missing a revealed value");
      return v;
    };

    const pages = await Promise.all(Array.from({ length: view.length }, (_, s) => this.page(n, s)));
    const first = pages[0]!;
    const drawings: PrintedDrawing[] = [];
    const masks = new Map<number, number>();
    const sealedOk = new Map<number, boolean>();
    for (let step = 1; step < pages.length; step += 2) {
      const page = pages[step]!;
      masks.set(step, Number(clear(page.slotMask)));
      let strokes: Stroke[] | null = null;
      if (page.sealedHash !== ZERO32) {
        strokes = await this.drawing(page.sealedHash, clear(page.key)).catch(() => null);
        sealedOk.set(step, strokes !== null);
      }
      const next = pages[step + 1];
      const side = next ? ((await this.deps.read("sideReadings", [n, step + 1])) as PageView[]) : [];
      const readings = [...(next ? [next] : []), ...side]
        .filter((p) => p.submitted && p.words !== ZERO32)
        .map((p) => ({ player: p.author as string, words: unpackWords(clear(p.words)) }));
      drawings.push({ step, drawer: page.author, card: unpackCard(clear(page.card)), strokes, readings });
    }
    const chain: PrintedChain = {
      id: chainId, dictHash: view.dictHash, starter: first.author,
      promptCard: unpackCard(clear(first.card)), promptWords: unpackWords(clear(first.words)), drawings,
    };
    return { chain, decrypted, masks, settled: view.settled, sealedOk };
  }
}
