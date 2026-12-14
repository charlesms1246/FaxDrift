import { FhevmType } from "@fhevm/hardhat-plugin";
import { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { expect } from "chai";
import { ethers, fhevm } from "hardhat";
import { Kind, Player, World, invite, playRoom, realFor, record, roomData, slotsOf, stats, unpackWords, warp } from "./helpers";

const STAKE = 1_000n;

async function balance(w: World, address: string, signer: HardhatEthersSigner) {
  const handle = await w.token.confidentialBalanceOf(address);
  return handle === ethers.ZeroHash
    ? 0n
    : fhevm.userDecryptEuint(FhevmType.euint64 as any, handle, await w.token.getAddress(), signer);
}

async function proofOf(handle: string) {
  const r = await fhevm.publicDecrypt([handle]);
  return [r.abiEncodedClearValues, r.decryptionProof] as const;
}

/** Midnight UTC next, so a test never straddles a day by accident. */
async function nextDay() {
  const t = (await ethers.provider.getBlock("latest"))!.timestamp;
  await warp(86400 - (t % 86400) + 5);
}

const day = () => 2n ** 47n;

after(() => {
  const money = [...stats].filter(([k]) => /^(payRoom|activateRoom|stake )/.test(k));
  console.table(Object.fromEntries(money.map(([k, v]) => [k, { gas: Number(v.gas), HCU: v.hcu, depth: v.depth }])));
});

describe("paid rooms", () => {
  let w: World;
  let host: Player;
  const create = async (p = host) => {
    await w.ok([await w.move(p, Kind.CreateRoom, 0, 0, { data: roomData() })]);
    return (await w.game.roomCount()) as bigint;
  };
  const join = async (p: Player, roomId: bigint) =>
    (await w.batch([await w.move(p, Kind.JoinRoom, roomId)]))[0].error;

  before(async () => {
    w = await World.create(3);
    host = w.players[0]!;
    await (await w.game.setRoomFee(100)).wait();
    await nextDay();
  });

  it("opens five rooms a day for free, then holds them until the host pays", async () => {
    for (let i = 0; i < 5; i++) expect((await w.game.roomStatus(await create())).active).to.eq(true);
    const roomId = await create();
    const status = await w.game.roomStatus(roomId);
    expect([status.active, status.fee]).to.deep.eq([false, 100n]);
    expect(await join(w.players[1]!, roomId)).to.eq("RoomInactive");

    await expect(w.game.connect(w.players[1]!.wallet).payRoom(roomId)).to.be.revertedWithCustomError(w.game, "NotHost");
    // a session key is only a signer of moves: it is not the host and no move kind spends
    const session = host.key.connect(ethers.provider);
    await (await w.owner.sendTransaction({ to: session.address, value: ethers.parseEther("1") })).wait();
    await expect(w.game.connect(session).payRoom(roomId)).to.be.revertedWithCustomError(w.game, "NotHost");
    expect((await w.batch([await w.move(host, 99, roomId)]))[0].error).to.eq("BadKind");

    await (await w.token.mint(host.address, 40)).wait();
    await expect(w.game.connect(host.wallet).payRoom(roomId)).to.be.reverted; // not yet an operator
    await (await w.token.connect(host.wallet).setOperator(w.address, day())).wait();

    await (await w.game.connect(host.wallet).payRoom(roomId)).wait();
    await expect(w.game.connect(host.wallet).payRoom(roomId)).to.be.revertedWithCustomError(w.game, "PaymentPending");
    const short = await proofOf((await w.game.roomStatus(roomId)).paid);
    await (await w.game.activateRoom(roomId, ...short)).wait();
    expect((await w.game.roomStatus(roomId)).active).to.eq(false);
    expect(await balance(w, host.address, host.wallet)).to.eq(40n);

    await (await w.token.mint(host.address, 100)).wait();
    record("payRoom", (await (await w.game.connect(host.wallet).payRoom(roomId)).wait())!);
    await expect(w.game.activateRoom(roomId, ...short)).to.be.reverted; // an old proof is not this payment
    const paid = await proofOf((await w.game.roomStatus(roomId)).paid);
    record("activateRoom", (await (await w.game.activateRoom(roomId, ...paid)).wait())!);
    expect((await w.game.roomStatus(roomId)).active).to.eq(true);
    expect(await balance(w, host.address, host.wallet)).to.eq(40n);
    await expect(w.game.activateRoom(roomId, ...paid)).to.be.revertedWithCustomError(w.game, "NoPayment");
    await expect(w.game.connect(host.wallet).payRoom(roomId)).to.be.revertedWithCustomError(w.game, "AlreadySet");
    expect(await join(w.players[1]!, roomId)).to.eq("");
  });

  it("resets the quota each day and exempts bot hosts", async () => {
    await nextDay();
    expect((await w.game.roomStatus(await create())).active).to.eq(true);
    const bot = w.players[2]!;
    await (await w.game.setBot(bot.address, true)).wait();
    for (let i = 0; i < 6; i++) expect((await w.game.roomStatus(await create(bot))).active).to.eq(true);
  });
});

describe("rewards", () => {
  /** One daily-style chain where the two readers of a drawing pick different words. */
  async function earn(w: World, chainId: bigint) {
    const [a, b, c, d] = w.players as Player[];
    const take = async (p: Player) => w.ok([await w.move(p, Kind.TakeTurn, 0)]);
    await take(a!);
    await w.ok([await w.words(a!, chainId, 0, [1])]);
    await take(b!);
    await w.ok([await w.drawing(b!, chainId, 1, 1n, await realFor(w, chainId, 1, b!, [1]))]);
    await take(c!);
    await take(d!);
    // only the drawer's one real word and the five decoys count, so avoid the two free slots
    const page = await w.game.page(chainId, 1);
    const card = slotsOf(await w.peek(FhevmType.euint128, page.card));
    const mask = Number(await w.peek(FhevmType.euint8, page.slotMask));
    const free = [0, 1, 2, 3, 4, 5, 6, 7].filter((i) => (mask >> i) & 1).slice(1);
    const usable = [...new Set(card.filter((_, i) => !free.includes(i)))];
    await w.ok([await w.words(c!, chainId, 2, [usable[0]!])]);
    await w.ok([await w.words(d!, chainId, 2, [usable[1]!])]);
    await warp(601);
    return w.settle([chainId]);
  }
  const claim = async (w: World, p: Player) => (await w.game.claimReward(p.address)).wait();
  const earned = async (w: World, p: Player): Promise<bigint> => w.game.rewardEarned(p.address);

  it("never writes off a debt the treasury could not pay", async () => {
    const w = await World.create(4);
    await (await w.game.createPool(3, ethers.id("dict"))).wait();
    const [a, , c] = w.players as Player[];
    await (await w.token.mint(w.address, 4)).wait();
    await earn(w, 1n);
    const owed = await earned(w, c!);
    expect(owed).to.be.greaterThan(4n);
    await (await w.token.setPaused(true)).wait();
    await expect(w.game.claimReward(c!.address)).to.be.reverted;
    await (await w.token.setPaused(false)).wait();
    // too little in the treasury: the token moves nothing, and nothing is marked as paid
    await claim(w, c!);
    expect(await balance(w, c!.address, c!.wallet)).to.eq(0n);
    await (await w.token.mint(w.address, 1_000_000)).wait();
    await claim(w, c!);
    await claim(w, c!);
    expect(await balance(w, c!.address, c!.wallet)).to.eq(owed);
    await expect(w.game.claimReward(a!.address)).to.be.revertedWithCustomError(w.game, "NothingOwed");
  });

  it("holds each player and the whole treasury to a daily limit", async () => {
    const w = await World.create(4, 10n, 9n, 6n);
    await (await w.game.createPool(3, ethers.id("dict"))).wait();
    await (await w.token.mint(w.address, 1_000_000)).wait();
    const [, , c, d] = w.players as Player[];
    await nextDay();
    await earn(w, 1n);
    const owed = await earned(w, c!);
    expect(owed).to.be.greaterThan(6n);
    const paid = async (p: Player) => balance(w, p.address, p.wallet);
    await claim(w, c!);
    await claim(w, c!);
    expect(await paid(c!)).to.eq(6n);
    await claim(w, d!);
    expect(await paid(d!)).to.eq(3n);
    await nextDay();
    await claim(w, c!);
    expect(await paid(c!)).to.eq(owed < 12n ? owed : 12n);
    // lowering a limit below what already went out today pays nothing rather than wrapping
    await (await w.game.setReward(10, 1, 1)).wait();
    await claim(w, d!);
    expect(await paid(d!)).to.eq(3n);
  });
});

describe("a drawer who swaps the real words", () => {
  it("scores nothing for that drawing", async () => {
    const w = await World.create(4);
    await (await w.game.createPool(3, ethers.id("dict"))).wait();
    const [a, b, c, d] = w.players as Player[];
    const take = async (p: Player) => w.ok([await w.move(p, Kind.TakeTurn, 0)]);
    await take(a!);
    await w.ok([await w.words(a!, 1n, 0, [1, 2, 3])]);
    await take(b!);
    await w.ok([await w.drawing(b!, 1n, 1, 1n, await realFor(w, 1n, 1, b!, [1, 2, 9]))]);
    await take(c!);
    await take(d!);
    await w.ok([await w.words(c!, 1n, 2, [1, 2, 9])]);
    await w.ok([await w.words(d!, 1n, 2, [1])]);
    await warp(601);
    await (await w.game.printChain(1n)).wait();
    const r = await w.reveal(1n);
    await (await w.game.finalize([1n], [r.clear], [r.proof])).wait();
    for (const p of w.players) {
      expect(await w.game.score(p.address)).to.eq(0n);
      expect(await w.game.rarityScore(p.address)).to.eq(0n);
    }
  });
});

describe("daily pool", () => {
  it("limits turns, closes with the day and prints however far each chain got", async () => {
    const w = await World.create(3);
    await (await w.game.createModePool(5, ethers.id("dict"), 3, true)).wait();
    expect((await w.game.poolMode(0)).daily).to.eq(true);
    await nextDay();
    const [a, b] = w.players as Player[];
    const take = async (p: Player) => (await w.batch([await w.move(p, Kind.TakeTurn, 0)]))[0].error;
    const skip = async (p: Player) => {
      const h = await w.game.holdOf(p.address);
      await w.ok([await w.move(p, Kind.SkipTurn, h.chainId, Number(h.step))]);
    };
    expect(await take(a!)).to.eq("");
    await w.ok([await w.words(a!, 1n, 0, [1, 2])]);
    expect(await take(b!)).to.eq("");
    for (let i = 0; i < 2; i++) {
      await skip(b!);
      expect(await take(b!)).to.eq("");
    }
    await skip(b!);
    expect(await take(b!)).to.eq("TurnLimit");
    expect(await w.game.printable(1n)).to.eq(false);

    expect(await take(a!)).to.eq("");
    const held = await w.game.holdOf(a!.address);
    await nextDay();
    const late = await w.words(a!, held.chainId, Number(held.step), [3]);
    expect((await w.batch([late]))[0].error).to.be.oneOf(["DayOver", "NoHold"]);
    expect(await w.game.printable(1n)).to.eq(true);
    // the new day starts fresh chains and drops the closed ones from the pool
    const before: bigint = await w.game.chainCount();
    expect(await take(b!)).to.eq("");
    expect((await w.game.holdOf(b!.address)).chainId).to.eq(before + 1n);
    expect((await w.game.pool(0)).head).to.eq(before + 1n);
    await w.settle([1n]);
    expect((await w.game.chain(1n)).settled).to.eq(true);
  });
});

describe("staked rooms", () => {
  let w: World;
  let staking: any;
  let stakingAddress: string;

  before(async () => {
    w = await World.create(7);
    staking = await (await ethers.getContractFactory("StakedRooms")).deploy(w.address, await w.token.getAddress());
    stakingAddress = await staking.getAddress();
    await (await w.game.setStakedRooms(stakingAddress)).wait();
    for (const [i, p] of w.players.entries()) {
      // the last player is one token short
      await (await w.token.mint(p.address, i === 6 ? STAKE - 1n : STAKE * 3n)).wait();
      await (await w.token.connect(p.wallet).setOperator(stakingAddress, day())).wait();
    }
  });

  const open = async () => {
    await (await staking.connect(w.players[0]!.wallet).create(roomData(), STAKE)).wait();
    return (await w.game.roomCount()) as bigint;
  };
  const enter = async (roomId: bigint, p: Player) =>
    record("stake enter", await (await staking.connect(p.wallet).enter(roomId, "0x")).wait());
  const confirm = async (roomId: bigint, p: Player) =>
    record(
      "stake confirm",
      await (await staking.confirm(roomId, p.address, ...(await proofOf(await staking.pendingStake(roomId, p.address))))).wait(),
    );
  const sit = async (roomId: bigint, players: Player[]) => {
    for (const p of players) {
      await enter(roomId, p);
      await confirm(roomId, p);
    }
  };
  const funds = async () => Promise.all(w.players.map((p) => balance(w, p.address, p.wallet)));
  const claim = async (roomId: bigint, p: Player) => (await staking.claim(roomId, p.address)).wait();

  it("can only be set up once and only fills through the escrow", async () => {
    await expect(w.game.setStakedRooms(w.owner.address)).to.be.revertedWithCustomError(w.game, "AlreadySet");
    await expect(w.game.seatStaked(1, w.owner.address)).to.be.revertedWithCustomError(w.game, "StakedRoom");
    await expect(w.game.createStakedRoom(w.owner.address, roomData())).to.be.revertedWithCustomError(w.game, "StakedRoom");
    const roomId = await open();
    expect((await w.game.room(roomId)).botsAllowed).to.eq(false);
    const free = await w.move(w.players[1]!, Kind.JoinRoom, roomId);
    expect((await w.batch([free]))[0].error).to.eq("StakedRoom");
    await expect(staking.connect(w.players[1]!.key.connect(ethers.provider)).enter(roomId, "0x")).to.be.reverted;
  });

  it("asks for the invite before taking a stake", async () => {
    const [a, b] = w.players as Player[];
    const key = ethers.Wallet.createRandom();
    await (await staking.connect(a!.wallet).create(roomData({ invite: key.address }), STAKE)).wait();
    const roomId: bigint = await w.game.roomCount();
    const enterWith = async (p: Player, sig: string) => staking.connect(p.wallet).enter(roomId, sig);
    await expect(enterWith(b!, await invite(w, key, roomId, a!))).to.be.revertedWithCustomError(staking, "BadInvite");
    await (await enterWith(b!, await invite(w, key, roomId, b!))).wait();
    await confirm(roomId, b!);
    expect(await staking.seated(roomId, b!.address)).to.eq(true);
    await warp(86401);
    await (await staking.cancel(roomId)).wait();
    await claim(roomId, b!);
  });

  it("seats only proven stakes, pays the best relay score and empties the escrow", async () => {
    const [a, b, c, d, e, , broke] = w.players as Player[];
    const roomId = await open();
    await sit(roomId, [a!, b!, c!]);
    await enter(roomId, broke!);
    await confirm(roomId, broke!);
    expect(await staking.seated(roomId, broke!.address)).to.eq(false);
    expect(await staking.owed(roomId, broke!.address)).to.eq(0n);

    await enter(roomId, d!);
    await enter(roomId, e!);
    await expect(enter(roomId, e!)).to.be.revertedWithCustomError(staking, "AlreadyIn");
    await confirm(roomId, d!);
    const late = await proofOf(await staking.pendingStake(roomId, e!.address));
    await confirm(roomId, e!); // paid, but the table is full now
    expect(await staking.owed(roomId, e!.address)).to.eq(STAKE);
    await claim(roomId, e!);
    await expect(staking.confirm(roomId, e!.address, ...late)).to.be.revertedWithCustomError(staking, "NoPayment");
    await expect(enter(roomId, w.players[5]!)).to.be.revertedWithCustomError(staking, "Full");
    await expect(staking.cancel(roomId)).to.be.revertedWithCustomError(staking, "Full");
    await expect(staking.settle(roomId)).to.be.revertedWithCustomError(staking, "NotSettled");
    await expect(staking.refundStuck(roomId)).to.be.revertedWithCustomError(staking, "TooEarly");

    const chains: bigint[] = [...(await w.game.chainsOf(roomId))];
    const table = new (Object.getPrototypeOf(w).constructor)(
      w.game, w.address, w.token, w.libraries, w.owner, w.relayer, w.players.slice(0, 4), w.domain,
    ) as World;
    (table as any).nonce = 1_000n;
    await playRoom(table, chains);
    await table.settle(chains);
    await warp(12 * 86400);
    await expect(staking.refundStuck(roomId)).to.be.revertedWithCustomError(staking, "UseSettle");

    const scores = await Promise.all([a!, b!, c!, d!].map((p) => w.game.roomRelay(roomId, p.address)));
    const best = scores.reduce((m, s) => (s > m ? s : m), 0n);
    const winners = BigInt(scores.filter((s) => s === best).length);
    record("stake settle", await (await staking.settle(roomId)).wait());
    await expect(staking.settle(roomId)).to.be.revertedWithCustomError(staking, "NotOpen");
    await expect(staking.refundStuck(roomId)).to.be.revertedWithCustomError(staking, "NotOpen");
    let paidOut = 0n;
    for (const [i, p] of [a!, b!, c!, d!].entries()) {
      const owed: bigint = await staking.owed(roomId, p.address);
      if (scores[i] !== best) expect(owed).to.eq(0n);
      else {
        expect(owed).to.be.gte((4n * STAKE) / winners);
        const before = await balance(w, p.address, p.wallet);
        await claim(roomId, p);
        expect((await balance(w, p.address, p.wallet)) - before).to.eq(owed);
        await expect(claim(roomId, p)).to.be.revertedWithCustomError(staking, "NothingOwed");
      }
      paidOut += owed;
    }
    expect(paidOut).to.eq(4n * STAKE);
  });

  it("refunds an unfilled table, including a stake confirmed after it closed", async () => {
    const [a, b, c] = w.players as Player[];
    const before = await funds();
    const roomId = await open();
    await sit(roomId, [a!, b!]);
    await enter(roomId, c!);
    await expect(staking.cancel(roomId)).to.be.revertedWithCustomError(staking, "TooEarly");
    await warp(86401);
    await (await staking.cancel(roomId)).wait();
    await expect(staking.cancel(roomId)).to.be.revertedWithCustomError(staking, "NotOpen");
    await expect(enter(roomId, w.players[3]!)).to.be.revertedWithCustomError(staking, "NotOpen");
    await confirm(roomId, c!);
    for (const p of [a!, b!, c!]) await claim(roomId, p);
    expect(await funds()).to.deep.eq(before);
  });

  it("refunds a partly settled table once, after which it can no longer settle", async () => {
    const four = w.players.slice(0, 4);
    const before = await funds();
    const roomId = await open();
    await sit(roomId, four);
    const chains: bigint[] = [...(await w.game.chainsOf(roomId))];
    for (const wait of [46, 91, 46, 91]) {
      await warp(wait);
      await (await w.game.advance(roomId)).wait();
    }
    for (const id of chains.slice(0, 2)) await (await w.game.printChain(id)).wait();
    await (await w.game.finalize(chains.slice(0, 2), ["0x", "0x"], ["0x", "0x"])).wait();
    await expect(staking.settle(roomId)).to.be.revertedWithCustomError(staking, "NotSettled");
    await warp(12 * 86400);
    await (await staking.refundStuck(roomId)).wait();
    await expect(staking.refundStuck(roomId)).to.be.revertedWithCustomError(staking, "NotOpen");
    await expect(staking.settle(roomId)).to.be.revertedWithCustomError(staking, "NotOpen");
    for (const p of four) {
      await claim(roomId, p);
      await expect(claim(roomId, p)).to.be.revertedWithCustomError(staking, "NothingOwed");
    }
    expect(await funds()).to.deep.eq(before);
  });
});

describe("team relay", () => {
  it("only allows team sizes that end both chains on a reading", async () => {
    const w = await World.create(1);
    for (const seats of [5, 6, 10]) {
      const move = await w.move(w.players[0]!, Kind.CreateTeamRoom, 0, 0, { data: roomData({ seats }) });
      expect((await w.batch([move]))[0].error).to.eq("BadParams");
    }
  });

  for (const seats of [4, 12]) {
    it(`plays ${seats} seats: one secret prompt, two relays, team scores`, async () => {
      const w = await World.create(seats);
      await w.ok([await w.move(w.players[0]!, Kind.CreateTeamRoom, 0, 0, { data: roomData({ seats }) })]);
      const roomId: bigint = await w.game.roomCount();
      for (const p of w.players) await w.ok([await w.move(p, Kind.JoinRoom, roomId)], "team join");
      const chains: bigint[] = [...(await w.game.chainsOf(roomId))];
      expect(chains).to.have.length(2);
      const [teams, steps] = await w.game.roomShape(roomId);
      expect([teams, Number(steps)]).to.deep.eq([true, seats / 2 + 1]);
      const member = (team: number, step: number) => w.players[2 * (step - 1) + team]!;

      const prompts = [await w.game.page(chains[0]!, 0), await w.game.page(chains[1]!, 0)];
      expect(prompts[0]!.words).to.eq(prompts[1]!.words);
      expect(prompts[0]!.author).to.eq(w.address);
      const secret = unpackWords(await w.peek(FhevmType.euint64, prompts[0]!.words));
      expect(secret).to.deep.eq(slotsOf(await w.peek(FhevmType.euint128, prompts[0]!.card)).slice(0, 3));
      // only the two first drawers hold the words; nobody holds the card
      for (const [i, p] of w.players.entries()) {
        expect(await w.canRead(prompts[0]!.words, p, FhevmType.euint64)).to.eq(i < 2);
        expect(await w.canRead(prompts[0]!.card, p)).to.eq(false);
      }
      const early = await w.words(w.players[2]!, chains[0]!, 2, [1]);
      expect((await w.batch([early]))[0].error).to.eq("WrongStep");

      for (let step = 1; step < seats / 2 + 1; step++) {
        for (const team of [0, 1]) {
          const chainId = chains[team]!;
          const p = member(team, step);
          const other = member(1 - team, step);
          if (other !== p) {
            const stolen = await w.words(other, chainId, step, [1]);
            expect((await w.batch([stolen]))[0].ok).to.eq(false);
          }
          if (step % 2 === 1) {
            const got = unpackWords(await w.decrypt(FhevmType.euint64, (await w.game.page(chainId, step - 1)).words, p));
            await w.ok([await w.drawing(p, chainId, step, 5n, await realFor(w, chainId, step, p, got))], "team drawing");
          } else {
            const card = slotsOf(await w.decrypt(FhevmType.euint128, (await w.game.page(chainId, step - 1)).card, p));
            // team 0 finds the prompt words that survived, team 1 passes
            const picks = team === 0 ? [...new Set(card.filter((id) => secret.includes(id)))].slice(0, 3) : [];
            await w.ok([await w.words(p, chainId, step, picks)], "team words");
          }
        }
      }
      expect((await w.game.chain(chains[0]!)).complete).to.eq(true);
      await w.settle(chains);
      const total = async (team: number) => {
        let sum = 0n;
        for (let s = team; s < seats; s += 2) sum += await w.game.roomRelay(roomId, w.players[s]!.address);
        return sum;
      };
      expect(await total(0)).to.be.greaterThan(0n);
      expect(await total(1)).to.eq(0n);
    });
  }
});
