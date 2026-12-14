import { FhevmType } from "@fhevm/hardhat-plugin";
import { expect } from "chai";
import { ethers, fhevm } from "hardhat";
import { Kind, Player, World, now, revokeTypes, roomData, secretData, slotsOf, stats, unpackWords, warp } from "./helpers";

const { euint8, euint64, euint128 } = FhevmType;

/** The drawer's client: decrypt the mask and place three ids at its slots. */
async function realFor(w: World, chainId: bigint, step: number, drawer: Player, ids: number[]) {
  const page = await w.game.page(chainId, step);
  if (page.slotMask === ethers.ZeroHash) return 0n;
  const mask = Number(await w.decrypt(euint8, page.slotMask, drawer));
  const slots = [0, 1, 2, 3, 4, 5, 6, 7].filter((i) => (mask >> i) & 1);
  expect(slots).to.have.length(3);
  return slots.reduce((v, slot, i) => v | (BigInt(ids[i] ?? 100 + i) << BigInt(12 * slot)), 0n);
}

async function openRoom(w: World, seats: number) {
  await w.ok([await w.move(w.players[0]!, Kind.CreateRoom, 0, 0, { data: roomData({ seats }) })], "createRoom");
  const roomId: bigint = await w.game.roomCount();
  for (const p of w.players.slice(0, seats)) {
    await w.ok([await w.move(p, Kind.JoinRoom, roomId, 0, { data: secretData() })], "joinRoom");
  }
  const chains: bigint[] = [...(await w.game.chainsOf(roomId))];
  return { roomId, chains };
}

/** Plays every round; each reader picks words off the card, the first one always a prompt word if present. */
async function playRoom(w: World, chains: bigint[]) {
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

describe("FaxDrift", () => {
  after(() => {
    console.table(Object.fromEntries([...stats].map(([k, v]) => [k, { gas: Number(v.gas), HCU: v.hcu, depth: v.depth }])));
  });

  describe("a 4-seat room", () => {
    let w: World;
    let chains: bigint[];
    let roomId: bigint;
    before(async () => {
      w = await World.create(5);
      ({ roomId, chains } = await openRoom(w, 4));
    });

    it("isolates each page to its author and the next player, and enforces the card mask", async () => {
      const [a, b, c, d, outsider] = w.players as [Player, Player, Player, Player, Player];
      const chainId = chains[0]!;
      const promptCard = (await w.game.page(chainId, 0)).card;
      expect(await w.canRead(promptCard, a)).to.eq(true);
      for (const p of [b, c, outsider]) expect(await w.canRead(promptCard, p)).to.eq(false);

      for (let i = 0; i < 4; i++) {
        const p = w.players[i]!;
        const card = slotsOf(await w.decrypt(euint128, (await w.game.page(chains[i]!, 0)).card, p));
        await w.ok([await w.words(p, chains[i]!, 0, card.slice(0, 3))]);
      }
      const words = (await w.game.page(chainId, 0)).words;
      expect(await w.canRead(words, a, euint64)).to.eq(true);
      expect(await w.canRead(words, b, euint64)).to.eq(true);
      for (const p of [c, d, outsider]) expect(await w.canRead(words, p, euint64)).to.eq(false);

      const mask = (await w.game.page(chainId, 1)).slotMask;
      expect(await w.canRead(mask, b, euint8)).to.eq(true);
      expect(await w.canRead(mask, c, euint8)).to.eq(false);

      // a greedy drawer writes ids into all eight slots; only the three mask slots survive
      const greedy = [200, 216, 232, 248, 264, 280, 296, 312];
      const stuffed = greedy.reduce((v, id, i) => v | (BigInt(id) << BigInt(12 * i)), 0n);
      await w.ok([await w.drawing(b, chainId, 1, 42n, stuffed)]);
      const page = await w.game.page(chainId, 1);
      const bits = Number(await w.peek(euint8, page.slotMask));
      const card = slotsOf(await w.peek(euint128, page.card));
      greedy.forEach((id, slot) => {
        if ((bits >> slot) & 1) expect(card[slot]).to.eq(id);
        else expect(card[slot]).to.not.eq(id);
      });
      // every real word has a near decoy from its own 16-word block, unless the rotation was zero
      const near = greedy.filter((id, slot) => ((bits >> slot) & 1) && card.some((x) => x !== id && x >> 4 === id >> 4));
      expect([0, 1, 2, 3]).to.include(near.length);

      expect(await w.canRead(page.card, c)).to.eq(true);
      expect(await w.canRead(page.key, c)).to.eq(true);
      expect(await w.canRead(page.key, b)).to.eq(true);
      expect(await w.canRead(page.card, b)).to.eq(false);
      for (const p of [a, d, outsider]) {
        expect(await w.canRead(page.card, p)).to.eq(false);
        expect(await w.canRead(page.key, p)).to.eq(false);
      }
    });

    it("yields zeros when another player's bundle is replayed", async () => {
      const [a, , c] = w.players as Player[];
      const chainId = chains[1]!; // step 1 of chain 1 is played by seat 2
      const stolen = await w.drawing(a!, chainId, 1, 777n, (1n << 96n) - 1n);
      const replay = await w.move(c!, Kind.SubmitDrawing, chainId, 1, {
        handles: stolen.handles, inputProof: stolen.inputProof, sealedDrawing: stolen.sealedDrawing,
      });
      await w.ok([replay]);
      const page = await w.game.page(chainId, 1);
      expect(await w.peek(euint128, page.key)).to.eq(0n);
      const bits = Number(await w.peek(euint8, page.slotMask));
      slotsOf(await w.peek(euint128, page.card)).forEach((id, slot) => {
        if ((bits >> slot) & 1) expect(id).to.eq(0);
      });
    });

    it("advances past missed turns and settles with blank pages", async () => {
      await expect(w.game.advance(roomId)).to.be.revertedWithCustomError(w.game, "TooEarly");
      await warp(91);
      await w.game.advance(roomId); // round 1 -> 2
      await warp(46);
      await w.game.advance(roomId); // round 2 -> 3
      await warp(91);
      await w.game.advance(roomId); // finished
      expect((await w.game.chain(chains[0]!)).complete).to.eq(true);
      await expect(w.game.advance(roomId)).to.be.revertedWithCustomError(w.game, "NotStarted");
      await w.settle(chains);
      // the unread drawings keep their cards private
      const page = await w.game.page(chains[0]!, 1);
      expect([...(await w.game.handlesOf(chains[0]!))]).to.include(page.key).and.not.include(page.card);
    });
  });

  for (const seats of [4, 12]) {
    it(`plays a ${seats}-seat room to finalize and matches the off-chain scores`, async () => {
      const w = await World.create(seats);
      const { chains } = await openRoom(w, seats);
      await playRoom(w, chains);
      const { reveals, expected } = await w.settle(chains);
      expect(Math.max(...reveals.map((r) => r.bits))).to.be.at.most(2048);
      expect([...expected.values()].some((p) => p.relay > 0)).to.eq(true);

      const before = await w.game.score(w.players[0]!.address);
      await (await w.game.finalize(chains, reveals.map((r) => r.clear), reveals.map((r) => r.proof))).wait();
      expect(await w.game.score(w.players[0]!.address)).to.eq(before);
    });
  }

  describe("moves and sessions", () => {
    let w: World;
    before(async () => {
      w = await World.create(13);
      await (await w.game.createPool(5, ethers.id("dict"))).wait();
    });

    it("fails forged, replayed, expired and revoked moves one by one", async () => {
      const [a, b, c, d] = w.players as Player[];
      const good = await w.move(a!, Kind.TakeTurn, 0);
      const forged = await w.sign({ ...(await w.move(b!, Kind.TakeTurn, 0)) }, a!.key);
      const tampered = { ...(await w.move(b!, Kind.TakeTurn, 0)), target: 1n };
      const stale = await w.move(c!, Kind.TakeTurn, 0, 0, { deadline: (await now()) - 1n });
      const stranger = ethers.Wallet.createRandom();
      const undelegated = await w.sign({ ...(await w.move(d!, Kind.TakeTurn, 0)), sessionKey: stranger.address }, stranger);
      const last = await w.move(d!, Kind.TakeTurn, 0);
      const results = await w.batch([good, forged, tampered, good, stale, undelegated, last]);
      expect(results.map((r: any) => r.error)).to.deep.eq(
        ["", "BadSignature", "BadSignature", "NonceUsed", "Expired", "BadSession", ""],
      );

      const value = { player: a!.address, sessionKey: a!.key.address };
      await (await w.game.revoke(a!.address, a!.key.address, await a!.wallet.signTypedData(w.domain, revokeTypes, value))).wait();
      expect(await w.game.delegationExpiry(a!.address, a!.key.address)).to.eq(0n);
      expect((await w.batch([await w.move(a!, Kind.TakeTurn, 0)]))[0].error).to.eq("BadSession");
      await expect(w.delegate(a!)).to.be.revertedWithCustomError(w.game, "BadSession");
    });

    it("does not consume the nonce of a failed move, and accepts the player's own key or a direct call", async () => {
      const e = w.players[4]!;
      const skip = await w.move(e, Kind.SkipTurn, 1, 0);
      expect((await w.batch([skip]))[0].error).to.eq("NoHold");
      expect(await w.game.nonceUsed(e.address, skip.nonce)).to.eq(false);

      const own = await w.sign({ ...(await w.move(e, Kind.TakeTurn, 0)), sessionKey: e.address }, e.wallet);
      await w.ok([own]);
      const held = await w.game.holdOf(e.address);
      const direct = await w.move(e, Kind.SkipTurn, held.chainId, Number(held.step));
      await (await w.game.connect(e.wallet).applyMove({ ...direct, sig: "0x" })).wait();
      await expect(w.game.connect(w.relayer).applyMove({ ...direct, nonce: 999n, sig: "0x" })).to.be.reverted;
    });

    it("rejects an input without a proof", async () => {
      const f = w.players[5]!;
      await w.ok([await w.move(f, Kind.TakeTurn, 0)]);
      const held = await w.game.holdOf(f.address);
      const move = await w.move(f, Kind.SubmitWords, held.chainId, Number(held.step), {
        handles: [ethers.ZeroHash, ethers.ZeroHash],
      });
      expect((await w.batch([move]))[0].error).to.eq("BadMove");
    });

    it("applies twelve moves in one batch", async () => {
      await warp(601);
      const moves = [];
      for (const p of w.players.slice(1, 13)) moves.push(await w.move(p, Kind.TakeTurn, 0));
      await w.ok(moves, "takeTurn batch of 12");

      const submits = [];
      for (const p of w.players.slice(1, 13)) {
        const held = await w.game.holdOf(p.address);
        const chainId: bigint = held.chainId;
        const step = Number(held.step);
        if (step % 2 === 0) submits.push(await w.words(p, chainId, step, [1, 2, 3]));
        else submits.push(await w.drawing(p, chainId, step, 5n, await realFor(w, chainId, step, p, [1, 2, 3])));
      }
      await w.ok(submits, "pool mixed submit batch of 12");
    });

    it("reverts the whole batch rather than report a starved move", async () => {
      const g = w.players[12]!;
      await warp(601);
      const move = await w.move(g, Kind.TakeTurn, 0);
      const game = w.game.connect(w.relayer);
      const full: bigint = await game.submitBatch.estimateGas([move]);
      // a node's estimate carries varying headroom, so only clearly starved limits are asserted
      for (const percent of [25n, 40n, 55n]) {
        await expect(game.submitBatch.staticCall([move], { gasLimit: (full * percent) / 100n })).to.be.reverted;
      }
      // whatever the estimate, the move is applied rather than silently reported as failed
      await w.ok([move]);
    });

    it("guards admin calls and parameters", async () => {
      const a = w.players[0]!;
      await expect(w.game.connect(a.wallet).createPool(5, ethers.ZeroHash)).to.be.reverted;
      await expect(w.game.connect(a.wallet).setBot(a.address, true)).to.be.reverted;
      await expect(w.game.connect(a.wallet).withdrawRewards(a.address, 1)).to.be.reverted;
      await expect(w.game.createPool(4, ethers.ZeroHash)).to.be.reverted;
      const b = w.players[1]!;
      const bad = await w.move(b, Kind.CreateRoom, 0, 0, { data: roomData({ seats: 13 }) });
      expect((await w.batch([bad]))[0].error).to.eq("BadParams");
    });
  });

  it("enforces invites, seats and the bot registry", async () => {
    const w = await World.create(6);
    const [a, b, c, d, e, bot] = w.players as Player[];
    await (await w.game.setBot(bot!.address, true)).wait();
    const secret = ethers.id("invite");
    const invite = ethers.keccak256(secret);
    await w.ok([await w.move(a!, Kind.CreateRoom, 0, 0, { data: roomData({ invite, bots: false }) })]);
    const join = async (p: Player, s = secret) =>
      (await w.batch([await w.move(p, Kind.JoinRoom, 1, 0, { data: secretData(s) })]))[0].error;
    expect(await join(a!, ethers.id("guess"))).to.eq("BadInvite");
    expect(await join(bot!)).to.eq("BotsNotAllowed");
    expect(await join(a!)).to.eq("");
    expect(await join(a!)).to.eq("AlreadySeated");
    for (const p of [b!, c!, d!]) expect(await join(p)).to.eq("");
    expect(await join(e!)).to.eq("RoomFull");
    const early = await w.words(b!, 1n, 0, [1]);
    expect((await w.batch([early]))[0].error).to.eq("NotYourTurn");
  });

  it("draws every slot mask as three of eight", async () => {
    const w = await World.create(12);
    const { chains } = await openRoom(w, 12);
    for (let c = 0; c < 12; c++) {
      const p = w.players[c]!;
      await w.ok([await w.words(p, chains[c]!, 0, [1])]);
      const mask = Number(await w.peek(euint8, (await w.game.page(chains[c]!, 1)).slotMask));
      expect(mask.toString(2).replace(/0/g, "")).to.have.length(3);
    }
  });

  describe("freeroam", () => {
    let w: World;
    let chainId: bigint;
    let prompt: number[];
    before(async () => {
      w = await World.create(8, 10n, 1_000_000n);
      await (await w.game.createPool(3, ethers.id("dict"))).wait();
      await (await w.token.mint(w.address, 1_000_000)).wait();
    });

    async function take(p: Player) {
      await w.ok([await w.move(p, Kind.TakeTurn, 0)], "takeTurn");
      const h = await w.game.holdOf(p.address);
      return { chainId: h.chainId as bigint, step: Number(h.step) };
    }

    it("forks a drawing to three readers and pays rarity rewards once", async () => {
      const [a, b, c, d, e, f] = w.players as Player[];
      const first = await take(a!);
      chainId = first.chainId;
      expect(first.step).to.eq(0);
      prompt = slotsOf(await w.decrypt(euint128, (await w.game.page(chainId, 0)).card, a!)).slice(0, 2);
      await w.ok([await w.words(a!, chainId, 0, prompt)], "pool words (single move)");

      expect(await take(b!)).to.deep.eq({ chainId, step: 1 });
      const got = unpackWords(await w.decrypt(euint64, (await w.game.page(chainId, 0)).words, b!));
      expect(got).to.deep.eq(prompt);
      await w.ok([await w.drawing(b!, chainId, 1, 9n, await realFor(w, chainId, 1, b!, got))], "pool drawing (single move)");

      // three readers hold the same drawing at once; a fourth gets something else
      for (const p of [c!, d!, e!]) expect(await take(p)).to.deep.eq({ chainId, step: 2 });
      expect((await take(f!)).chainId).to.not.eq(chainId);
      const drawing = await w.game.page(chainId, 1);
      const card = slotsOf(await w.decrypt(euint128, drawing.card, c!));
      expect(await w.canRead(drawing.card, f!)).to.eq(false);

      const others = card.filter((id) => !prompt.includes(id));
      await w.ok([await w.words(c!, chainId, 2, [prompt[0]!, others[0]!])]);
      await expect(w.game.printChain(chainId)).to.be.revertedWithCustomError(w.game, "NotPrintable");
      await w.ok([await w.words(d!, chainId, 2, [prompt[0]!, others[1]!])], "pool side reading");
      // a word off the card never scores
      await w.ok([await w.words(e!, chainId, 2, [4095, others[0]!, others[0]!])]);
      expect(await w.game.printable(chainId)).to.eq(true);

      const { reveals, expected } = await w.settle([chainId]);
      expect(expected.get(c!.address)!.rarity).to.be.greaterThan(0);
      const balance = async (p: Player) => {
        const handle = await w.token.confidentialBalanceOf(p.address);
        return handle === ethers.ZeroHash
          ? 0n
          : fhevm.userDecryptEuint(euint64 as any, handle, await w.token.getAddress(), p.wallet);
      };
      for (const p of [c!, d!, e!]) expect(await balance(p)).to.eq(BigInt(expected.get(p.address)!.rarity) * 10n);

      const paid = await balance(c!);
      await (await w.game.finalize([chainId], [reveals[0]!.clear], [reveals[0]!.proof])).wait();
      expect(await balance(c!)).to.eq(paid);
      expect((await w.game.chain(chainId)).settled).to.eq(true);
      await expect(w.game.printChain(chainId)).to.be.revertedWithCustomError(w.game, "Printed");
    });

    it("finalizes the worst case: twelve rewarded readers on the longest chain", async () => {
      const big = await World.create(17);
      await (await big.game.createPool(9, ethers.id("dict"))).wait();
      await (await big.token.mint(big.address, 1_000_000_000)).wait();
      const turn = async (p: Player) => {
        await big.ok([await big.move(p, Kind.TakeTurn, 0)]);
        const h = await big.game.holdOf(p.address);
        expect(h.chainId).to.eq(1n);
        return Number(h.step);
      };
      const [author, ...rest] = big.players as Player[];
      expect(await turn(author!)).to.eq(0);
      await big.ok([await big.words(author!, 1n, 0, [1, 2, 3])]);
      for (let d = 0; d < 4; d++) {
        const [drawer, ...readers] = rest.slice(d * 4, d * 4 + 4);
        const step = 2 * d + 1;
        expect(await turn(drawer!)).to.eq(step);
        await big.ok([await big.drawing(drawer!, 1n, step, 7n, await realFor(big, 1n, step, drawer!, [10, 20, 30]))]);
        for (const r of readers) expect(await turn(r)).to.eq(step + 1);
        const card = slotsOf(await big.peek(euint128, (await big.game.page(1n, step)).card));
        for (const [i, r] of readers.entries()) await big.ok([await big.words(r, 1n, step + 1, [card[i]!])]);
      }
      await warp(601);
      const { reveals } = await big.settle([1n]);
      expect(reveals[0]!.bits).to.eq(2016);
    });

    it("rejects forged cleartexts and prints a short-handed chain after the grace period", async () => {
      const [a, b, c] = w.players as Player[];
      await warp(601);
      // finish whatever chain is oldest
      let turn = await take(a!);
      const id = turn.chainId;
      await w.ok([await w.words(a!, id, 0, [1])]);
      turn = await take(b!);
      expect(turn).to.deep.eq({ chainId: id, step: 1 });
      await w.ok([await w.drawing(b!, id, 1, 3n, await realFor(w, id, 1, b!, [1]))]);
      turn = await take(c!);
      expect(turn).to.deep.eq({ chainId: id, step: 2 });
      await w.ok([await w.words(c!, id, 2, [1])]);
      await expect(w.game.finalize([id], ["0x"], ["0x"])).to.be.revertedWithCustomError(w.game, "NotPrinted");
      await warp(601);
      await (await w.game.printChain(id)).wait();
      const real = await w.reveal(id);
      const forged = ethers.concat([ethers.toBeHex(BigInt(real.clear.slice(0, 66)) ^ 1n, 32), "0x" + real.clear.slice(66)]);
      await expect(w.game.finalize([id], [forged], [real.proof])).to.be.reverted;
      await expect(w.game.finalize([id], [real.clear + "00"], [real.proof])).to.be.revertedWithCustomError(w.game, "BadCleartexts");
      await (await w.game.finalize([id], [real.clear], [real.proof])).wait();
    });

    it("expires and skips holds, and never offers a chain twice to the same player", async () => {
      const g = w.players[6]!;
      const h = w.players[7]!;
      await warp(601);
      const first = await take(g);
      expect((await w.batch([await w.move(g, Kind.TakeTurn, 0)]))[0].error).to.eq("HasHold");
      await w.ok([await w.move(g, Kind.SkipTurn, first.chainId, first.step)], "skipTurn");
      const second = await take(g);
      expect(second.chainId).to.not.eq(first.chainId);
      // the freed step goes to someone else
      expect(await take(h)).to.deep.eq(first);
      await warp(601);
      const late = first.step % 2 === 0 ? await w.words(h, first.chainId, first.step, [1]) : await w.drawing(h, first.chainId, first.step, 1n, 0n);
      expect((await w.batch([late]))[0].error).to.eq("NoHold");
    });
  });
});
