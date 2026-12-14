import { FhevmType } from "@fhevm/hardhat-plugin";
import { expect } from "chai";
import { ethers } from "hardhat";
import { Kind, Player, World, packWords, realFor, slotsOf, stats, unpackWords, warp } from "./helpers";

const { euint64, euint128 } = FhevmType;
const DICT = ethers.id("dict");

async function nextDay() {
  const t = (await ethers.provider.getBlock("latest"))!.timestamp;
  await warp(86400 - (t % 86400) + 5);
}
const today = async () => BigInt((await ethers.provider.getBlock("latest"))!.timestamp) / 86400n;

async function take(w: World, p: Player, pool = 0) {
  await w.ok([await w.move(p, Kind.TakeTurn, pool)], "takeTurn (fan)");
  const h = await w.game.holdOf(p.address);
  return { chainId: h.chainId as bigint, step: Number(h.step) };
}

describe("odd one out", () => {
  it("sends one drawing to 24 readers, starts another for the next player and prints after the day", async () => {
    const w = await World.create(27);
    await (await w.game.createFanPool(DICT, 3)).wait();
    await nextDay();
    const [author, drawer, ...rest] = w.players as Player[];
    const readers = rest.slice(0, 24);
    expect(await take(w, author!)).to.deep.eq({ chainId: 1n, step: 0 });
    const prompt = slotsOf(await w.decrypt(euint128, (await w.game.page(1n, 0)).card, author!)).slice(0, 3);
    await w.ok([await w.words(author!, 1n, 0, prompt)]);
    expect(await take(w, drawer!)).to.deep.eq({ chainId: 1n, step: 1 });
    await w.ok([await w.drawing(drawer!, 1n, 1, 5n, await realFor(w, 1n, 1, drawer!, prompt))]);

    // every reader may hold the same drawing at once
    for (const p of readers) expect(await take(w, p)).to.deep.eq({ chainId: 1n, step: 2 });
    expect((await take(w, rest[24]!)).chainId).to.eq(2n);
    const card = slotsOf(await w.peek(euint128, (await w.game.page(1n, 1)).card));
    for (const [i, p] of readers.entries()) {
      const picks = [0, 1, 2].map((k) => card[(i + k * (1 + (i % 3))) % 8]!);
      await w.ok([await w.words(p, 1n, 2, picks)], "fan reading");
    }
    expect((await w.game.sideReadings(1n, 2)).length).to.eq(23);
    await warp(3600);
    expect(await w.game.printable(1n)).to.eq(false);
    await nextDay();
    const { reveals, expected } = await w.settle([1n]);
    expect(reveals[0]!.bits).to.be.lte(2048);
    expect(readers.filter((p) => expected.get(p.address)!.rarity > 0).length).to.be.greaterThan(1);
    console.table({ finalize: Number(stats.get("finalize(1)")!.gas), print: Number(stats.get("printChain")!.gas) });
  });
});

describe("community prompt", () => {
  it("seeds only the first chain of its day, set in advance, and earns no relay points", async () => {
    const w = await World.create(5);
    await (await w.game.createModePool(3, DICT, 3, true)).wait();
    await (await w.game.createPool(3, DICT)).wait();
    await nextDay();
    const [a, b, c, d, curator] = w.players as Player[];
    const words = packWords([11, 22, 33]);
    const tomorrow = (await today()) + 1n;
    const as = w.game.connect(curator!.wallet);
    await expect(as.seedPrompt(0, tomorrow, words)).to.be.revertedWithCustomError(w.game, "NotCurator");
    await (await w.game.setCurator(curator!.address)).wait();
    for (const [pool, day, value] of [
      [0, tomorrow - 1n, words], // already open
      [1, tomorrow, words], // not a daily pool
      [0, tomorrow, 0n],
      [0, tomorrow, words | (1n << 38n)],
    ] as const) {
      await expect(as.seedPrompt(pool, day, value)).to.be.revertedWithCustomError(w.game, "BadParams");
    }
    await (await as.seedPrompt(0, tomorrow, words)).wait();
    await nextDay();

    expect(await take(w, a!)).to.deep.eq({ chainId: 1n, step: 1 });
    expect((await w.game.page(1n, 0)).author).to.eq(w.address);
    const got = unpackWords(await w.decrypt(euint64, (await w.game.page(1n, 0)).words, a!));
    expect(got).to.deep.eq([11, 22, 33]);
    await w.ok([await w.drawing(a!, 1n, 1, 3n, await realFor(w, 1n, 1, a!, got))]);
    for (const p of [b!, c!]) expect(await take(w, p)).to.deep.eq({ chainId: 1n, step: 2 });
    const card = slotsOf(await w.peek(euint128, (await w.game.page(1n, 1)).card));
    const decoy = card.find((id) => !got.includes(id))!;
    await w.ok([await w.words(b!, 1n, 2, [11, 22])]);
    await w.ok([await w.words(c!, 1n, 2, [11, decoy])]);
    // the next new chain of the day is dealt at random again
    expect(await take(w, a!)).to.deep.eq({ chainId: 2n, step: 0 });

    await nextDay();
    await (await w.game.printChain(1n)).wait();
    const r = await w.reveal(1n);
    await (await w.game.finalize([1n], [r.clear], [r.proof])).wait();
    for (const p of [a!, b!, c!, d!]) expect(await w.game.score(p.address)).to.eq(0n);
    expect(await w.game.rarityScore(b!.address)).to.eq(1n);
    expect(await w.game.rarityScore(c!.address)).to.eq(1n);
  });
});
