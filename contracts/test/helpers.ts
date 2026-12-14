import { FhevmType } from "@fhevm/hardhat-plugin";
import { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { expect } from "chai";
import { ContractTransactionReceipt, HDNodeWallet } from "ethers";
import { ethers, fhevm, network } from "hardhat";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { ChainReveal } from "../../shared/src/score";
import { deployFaxDrift } from "../scripts/lib";

export const Kind = {
  CreateRoom: 1, JoinRoom: 2, TakeTurn: 3, SkipTurn: 4, SubmitWords: 5, SubmitDrawing: 6, CreateTeamRoom: 7,
  SubmitCode: 8,
};
const coder = ethers.AbiCoder.defaultAbiCoder();

// the shared scorer is an ES module; load it natively rather than through the CommonJS test loader
const importEsm = new Function("url", "return import(url)") as (url: string) => Promise<typeof import("../../shared/src/score")>;
const scorer = () => importEsm(pathToFileURL(join(__dirname, "../../shared/src/score.ts")).href);

export const moveTypes = {
  Move: [
    { name: "player", type: "address" }, { name: "sessionKey", type: "address" },
    { name: "nonce", type: "uint64" }, { name: "deadline", type: "uint64" },
    { name: "kind", type: "uint8" }, { name: "target", type: "uint256" }, { name: "step", type: "uint32" },
    { name: "dataHash", type: "bytes32" }, { name: "handlesHash", type: "bytes32" },
    { name: "proofHash", type: "bytes32" }, { name: "sealedHash", type: "bytes32" },
  ],
};
export const delegateTypes = {
  Delegate: [
    { name: "player", type: "address" }, { name: "sessionKey", type: "address" }, { name: "expiry", type: "uint64" },
  ],
};
export const revokeTypes = {
  Revoke: [{ name: "player", type: "address" }, { name: "sessionKey", type: "address" }],
};

export interface Player { wallet: HardhatEthersSigner; key: HDNodeWallet; address: string }
export interface Move {
  player: string; sessionKey: string; nonce: bigint; deadline: bigint; kind: number; target: bigint; step: number;
  data: string; handles: string[]; inputProof: string; sealedDrawing: string; sig: string;
}

export const packWords = (ids: number[]) =>
  ids.reduce((v, id, i) => v | (BigInt(id) << BigInt(12 * i)), BigInt(ids.length) << 36n);
export const unpackWords = (v: bigint) =>
  Array.from({ length: Number((v >> 36n) & 3n) }, (_, i) => Number((v >> BigInt(12 * i)) & 0xfffn));
export const slotsOf = (card: bigint) => Array.from({ length: 8 }, (_, i) => Number((card >> BigInt(12 * i)) & 0xfffn));

export const stats = new Map<string, { gas: bigint; hcu: number; depth: number }>();
export function record(label: string, receipt: ContractTransactionReceipt) {
  const hcu = fhevm.computeTransactionHCU(receipt);
  const old = stats.get(label) ?? { gas: 0n, hcu: 0, depth: 0 };
  stats.set(label, {
    gas: receipt.gasUsed > old.gas ? receipt.gasUsed : old.gas,
    hcu: Math.max(old.hcu, hcu.globalHCU),
    depth: Math.max(old.depth, hcu.maxHCUDepth),
  });
}

export async function now() {
  return BigInt((await ethers.provider.getBlock("latest"))!.timestamp);
}
export async function warp(seconds: number) {
  await network.provider.send("evm_increaseTime", [seconds]);
  await network.provider.send("evm_mine");
}

export class World {
  private nonce = 0n;
  private constructor(
    readonly game: any,
    readonly address: string,
    readonly token: any,
    readonly libraries: Record<string, string>,
    readonly owner: HardhatEthersSigner,
    readonly relayer: HardhatEthersSigner,
    readonly players: Player[],
    readonly domain: { name: string; version: string; chainId: bigint; verifyingContract: string },
  ) {}

  static async create(count: number, rate = 10n, budget = 1_000_000n, playerCap = budget) {
    const [owner, relayer, ...rest] = await ethers.getSigners();
    const token = await (await ethers.getContractFactory("MockToken")).deploy();
    const { game, libraries } = await deployFaxDrift(await token.getAddress(), rate, budget, playerCap);
    const address = await game.getAddress();
    const domain = {
      name: "FaxDrift", version: "1",
      chainId: (await ethers.provider.getNetwork()).chainId, verifyingContract: address,
    };
    const players = rest.slice(0, count).map((wallet) => ({
      wallet, address: wallet.address, key: ethers.Wallet.createRandom(),
    }));
    const world = new World(game, address, token, libraries, owner!, relayer!, players, domain);
    for (const p of players) await world.delegate(p);
    return world;
  }

  async delegate(p: Player, key = p.key, seconds = 30n * 86400n) {
    const value = { player: p.address, sessionKey: key.address, expiry: (await now()) + seconds };
    await this.game.connect(this.relayer).delegate(
      p.address, key.address, value.expiry,
      await p.wallet.signTypedData(this.domain, delegateTypes, value),
      await key.signTypedData(this.domain, delegateTypes, value),
    );
  }

  async sign(move: Omit<Move, "sig">, key: { signTypedData: HDNodeWallet["signTypedData"] }): Promise<Move> {
    const sig = await key.signTypedData(this.domain, moveTypes, {
      player: move.player, sessionKey: move.sessionKey, nonce: move.nonce, deadline: move.deadline,
      kind: move.kind, target: move.target, step: move.step,
      dataHash: ethers.keccak256(move.data),
      handlesHash: ethers.keccak256(ethers.solidityPacked(["bytes32[]"], [move.handles])),
      proofHash: ethers.keccak256(move.inputProof),
      sealedHash: ethers.keccak256(move.sealedDrawing),
    });
    return { ...move, sig };
  }

  async move(p: Player, kind: number, target: bigint | number, step = 0, extra: Partial<Move> = {}) {
    return this.sign(
      {
        player: p.address, sessionKey: p.key.address, nonce: ++this.nonce, deadline: (await now()) + 3600n,
        kind, target: BigInt(target), step, data: "0x", handles: [], inputProof: "0x", sealedDrawing: "0x",
        ...extra,
      },
      p.key,
    );
  }

  async words(p: Player, chainId: bigint, step: number, ids: number[], owner = p.address) {
    const enc = await fhevm
      .createEncryptedInput(this.address, this.relayer.address)
      .addAddress(owner).add64(packWords(ids)).encrypt();
    return this.move(p, Kind.SubmitWords, chainId, step, {
      handles: enc.handles.map((h) => ethers.hexlify(h)), inputProof: ethers.hexlify(enc.inputProof),
    });
  }

  async drawing(p: Player, chainId: bigint, step: number, key: bigint, real: bigint, owner = p.address) {
    const enc = await fhevm
      .createEncryptedInput(this.address, this.relayer.address)
      .addAddress(owner).add128(key).add128(real).encrypt();
    return this.move(p, Kind.SubmitDrawing, chainId, step, {
      handles: enc.handles.map((h) => ethers.hexlify(h)), inputProof: ethers.hexlify(enc.inputProof),
      sealedDrawing: ethers.hexlify(ethers.randomBytes(600)),
    });
  }

  async code(p: Player, chainId: bigint, step: number, code: bigint[], real: bigint, owner = p.address) {
    const input = fhevm.createEncryptedInput(this.address, this.relayer.address).addAddress(owner);
    for (const part of code) input.add256(part);
    const enc = await input.add128(real).encrypt();
    return this.move(p, Kind.SubmitCode, chainId, step, {
      handles: enc.handles.map((h) => ethers.hexlify(h)), inputProof: ethers.hexlify(enc.inputProof),
    });
  }

  /** Sends a batch through the relayer and returns the per-move results. */
  async batch(moves: Move[], label?: string) {
    const receipt = await (await this.game.connect(this.relayer).submitBatch(moves)).wait();
    if (label) record(label, receipt);
    return receipt.logs
      .map((log: any) => this.game.interface.parseLog(log))
      .filter((e: any) => e?.name === "MoveResult")
      .map((e: any) => ({
        ok: e.args.ok as boolean,
        error: e.args.errorSelector === "0x00000000"
          ? "" : (this.game.interface.getError(e.args.errorSelector)?.name ?? (e.args.errorSelector as string)),
      }));
  }

  async ok(moves: Move[], label?: string) {
    const results = await this.batch(moves, label);
    expect(results.map((r: any) => r.error)).to.deep.eq(moves.map(() => ""));
  }

  decrypt(type: FhevmType, handle: string, p: Player) {
    return fhevm.userDecryptEuint(type as any, handle, this.address, p.wallet);
  }
  peek(type: FhevmType, handle: string) {
    return fhevm.debugger.decryptEuint(type as any, handle);
  }
  async canRead(handle: string, p: Player, type = FhevmType.euint128) {
    try {
      await this.decrypt(type, handle, p);
      return true;
    } catch {
      return false;
    }
  }

  async reveal(chainId: bigint) {
    const handles: string[] = [...(await this.game.handlesOf(chainId))];
    const bits = handles.reduce((n, h) => n + ({ 2: 8, 5: 64, 6: 128 } as Record<number, number>)[Number("0x" + h.slice(-4, -2))]!, 0);
    const result = handles.length ? await fhevm.publicDecrypt(handles) : null;
    return {
      handles, bits,
      clear: result?.abiEncodedClearValues ?? "0x",
      proof: result?.decryptionProof ?? "0x",
      values: result ? handles.map((h) => BigInt(result.clearValues[h as `0x${string}`] as bigint)) : [],
    };
  }

  /** Prints, finalizes and checks the on-chain points against the shared off-chain scorer. */
  async settle(chainIds: bigint[]) {
    for (const id of chainIds) record("printChain", await (await this.game.printChain(id)).wait());
    const reveals = [];
    for (const id of chainIds) reveals.push(await this.reveal(id));
    const expected = new Map<string, { relay: number; rarity: number }>();
    const { scoreChain } = await scorer();
    for (const [i, id] of chainIds.entries()) {
      for (const [player, pts] of scoreChain(await this.offchain(id, reveals[i]!))) {
        const total = expected.get(player) ?? { relay: 0, rarity: 0 };
        expected.set(player, { relay: total.relay + pts.relay, rarity: total.rarity + pts.rarity });
      }
    }
    const tx = await this.game.finalize(chainIds, reveals.map((r) => r.clear), reveals.map((r) => r.proof));
    const receipt = await tx.wait();
    record(`finalize(${chainIds.length})`, receipt);
    for (const p of this.players) {
      const pts = expected.get(p.address) ?? { relay: 0, rarity: 0 };
      expect(await this.game.score(p.address), "relay").to.eq(pts.relay);
      expect(await this.game.rarityScore(p.address), "rarity").to.eq(pts.rarity);
    }
    return { reveals, expected };
  }

  private async offchain(chainId: bigint, reveal: { handles: string[]; values: bigint[] }): Promise<ChainReveal> {
    const value = (handle: string) => {
      const i = reveal.handles.indexOf(handle);
      return i < 0 ? undefined : reveal.values[i];
    };
    const words = (handle: string) => unpackWords(value(handle) ?? 0n);
    // ethers' Result.length is the field count, so the struct field is read by name
    const length = Number((await this.game.chain(chainId)).getValue("length"));
    const prompt = await this.game.page(chainId, 0);
    const chain: ChainReveal = {
      promptCard: value(prompt.card) === undefined ? [] : slotsOf(value(prompt.card)!),
      promptWords: words(prompt.words),
      drawings: [],
    };
    for (let s = 1; s < length; s += 2) {
      const drawing = await this.game.page(chainId, s);
      const card = value(drawing.card);
      if (!drawing.submitted || card === undefined) continue;
      const main = await this.game.page(chainId, s + 1);
      const readings = [main, ...(await this.game.sideReadings(chainId, s + 1))]
        .filter((r: any) => r.submitted)
        .map((r: any) => ({ player: r.author as string, words: words(r.words) }));
      const mask = value(drawing.slotMask);
      chain.drawings.push({
        drawer: drawing.author, card: slotsOf(card), readings, mask: mask === undefined ? undefined : Number(mask),
      });
    }
    return chain;
  }
}

export const roomData = (o: Partial<{ seats: number; drawSecs: number; readSecs: number; invite: string; bots: boolean; lossy: boolean }> = {}) =>
  coder.encode(
    ["uint8", "uint32", "uint32", "bytes32", "address", "bool", "bool"],
    [o.seats ?? 4, o.drawSecs ?? 90, o.readSecs ?? 45, ethers.id("dict"), o.invite ?? ethers.ZeroAddress, o.bots ?? true, o.lossy ?? false],
  );
export const inviteTypes = {
  Invite: [{ name: "roomId", type: "uint256" }, { name: "player", type: "address" }],
};
/** The joiner's client signs its own address with the key carried in the invite link. */
export const invite = (w: World, key: HDNodeWallet, roomId: bigint | number, player: Player) =>
  key.signTypedData(w.domain, inviteTypes, { roomId, player: player.address });

const { euint8, euint64, euint128 } = FhevmType;

/** The drawer's client: decrypt the mask and place three ids at its slots. */
export async function realFor(w: World, chainId: bigint, step: number, drawer: Player, ids: number[]) {
  const page = await w.game.page(chainId, step);
  if (page.slotMask === ethers.ZeroHash) return 0n;
  const mask = Number(await w.decrypt(euint8, page.slotMask, drawer));
  const slots = [0, 1, 2, 3, 4, 5, 6, 7].filter((i) => (mask >> i) & 1);
  expect(slots).to.have.length(3);
  return slots.reduce((v, slot, i) => v | (BigInt(ids[i] ?? 100 + i) << BigInt(12 * slot)), 0n);
}

export async function openRoom(w: World, seats: number) {
  await w.ok([await w.move(w.players[0]!, Kind.CreateRoom, 0, 0, { data: roomData({ seats }) })], "createRoom");
  const roomId: bigint = await w.game.roomCount();
  for (const p of w.players.slice(0, seats)) {
    await w.ok([await w.move(p, Kind.JoinRoom, roomId)], "joinRoom");
  }
  const chains: bigint[] = [...(await w.game.chainsOf(roomId))];
  return { roomId, chains };
}

/** Plays every round; each reader picks words off the card, the first one always a prompt word if present. */
export async function playRoom(w: World, chains: bigint[]) {
  const seats = chains.length;
  const at = (c: number, s: number) => w.players[(c + s) % seats]!;
  const prompts: number[][] = [];
  for (let step = 0; step < seats; step++) {
    const moves = [];
    for (let c = 0; c < seats; c++) {
      const chainId = chains[c]!;
      const p = at(c, step);
      if (step === 0) {
        const card = slotsOf(await w.decrypt(euint128, (await w.game.page(chainId, 0)).card, p));
        prompts[c] = card.slice(0, 3);
        moves.push(await w.words(p, chainId, 0, prompts[c]!));
      } else if (step % 2 === 1) {
        const got = unpackWords(await w.decrypt(euint64, (await w.game.page(chainId, step - 1)).words, p));
        moves.push(await w.drawing(p, chainId, step, BigInt(1000 + c), await realFor(w, chainId, step, p, got)));
      } else {
        const card = slotsOf(await w.decrypt(euint128, (await w.game.page(chainId, step - 1)).card, p));
        const hit = card.filter((id) => prompts[c]!.includes(id));
        moves.push(await w.words(p, chainId, step, [...new Set([...hit, ...card])].slice(0, 3)));
      }
    }
    const kind = step % 2 === 1 ? "drawing" : "words";
    if (step < 2) {
      // one at a time, to measure a single move of each kind
      for (const m of moves) await w.ok([m], `room ${kind} (single move)`);
    } else {
      // drawings are the heavy move: three of them fit under the per-transaction gas cap
      for (let i = 0; i < moves.length; i += 3) await w.ok(moves.slice(i, i + 3), `room ${kind} batch of 3`);
    }
  }
}
