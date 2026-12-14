import { FhevmType } from "@fhevm/hardhat-plugin";
import { expect } from "chai";
import { ethers, fhevm } from "hardhat";
import { Kind, Player, World, realFor, roomData, slotsOf, stats, unpackWords, warp } from "./helpers";

const { euint64, euint128, euint256 } = FhevmType;
const codeFor = (n: number) => [0, 1, 2, 3].map((i) => BigInt(ethers.id(`code ${n} ${i}`)));

async function open(w: World, kind: number, lossy: boolean) {
  await w.ok([await w.move(w.players[0]!, kind, 0, 0, { data: roomData({ lossy }) })]);
  const roomId: bigint = await w.game.roomCount();
  for (const p of w.players.slice(0, 4)) await w.ok([await w.move(p, Kind.JoinRoom, roomId)]);
  return { roomId, chains: [...(await w.game.chainsOf(roomId))] as bigint[] };
}

describe("lossy fax", () => {
  let w: World;
  before(async () => {
    w = await World.create(6);
  });

  it("keeps each code to its author and next reader, then opens it outside the scored handles", async () => {
    const { roomId, chains } = await open(w, Kind.CreateRoom, true);
    expect((await w.game.room(roomId)).lossy).to.eq(true);
    const at = (c: number, s: number) => w.players[(c + s) % 4]!;
    const picks: number[][] = [];
    for (let c = 0; c < 4; c++) {
      const card = slotsOf(await w.decrypt(euint128, (await w.game.page(chains[c]!, 0)).card, at(c, 0)));
      picks[c] = card.slice(0, 3);
      await w.ok([await w.words(at(c, 0), chains[c]!, 0, picks[c]!)]);
    }

    const got = async (c: number) =>
      unpackWords(await w.decrypt(euint64, (await w.game.page(chains[c]!, 0)).words, at(c, 1)));
    const real = async (c: number) => realFor(w, chains[c]!, 1, at(c, 1), await got(c));
    // sealed strokes are refused in a lossy room
    const sealed = await w.drawing(at(0, 1), chains[0]!, 1, 1n, await real(0));
    expect((await w.batch([sealed]))[0].error).to.eq("BadMove");
    for (let c = 0; c < 3; c++) {
      await w.ok([await w.code(at(c, 1), chains[c]!, 1, codeFor(c), await real(c))], "submitCode");
    }
    // a bundle encrypted for someone else yields a blank code
    await w.ok([await w.code(at(3, 1), chains[3]!, 1, codeFor(3), await real(3), w.players[5]!.address)]);

    const handles: string[] = [...(await w.game.codeOf(chains[0]!, 1))];
    for (const [i, handle] of handles.entries()) {
      for (const p of [at(0, 1), at(0, 2)]) expect(await w.decrypt(euint256, handle, p)).to.eq(codeFor(0)[i]);
      for (const p of [at(0, 0), at(0, 3), w.players[5]!]) expect(await w.canRead(handle, p, euint256)).to.eq(false);
      // not public before the print
      expect(await fhevm.publicDecrypt([handle]).then(() => true, () => false)).to.eq(false);
    }
    expect(await w.peek(euint256, (await w.game.codeOf(chains[3]!, 1))[0])).to.eq(0n);

    for (let c = 0; c < 4; c++) {
      const card = slotsOf(await w.decrypt(euint128, (await w.game.page(chains[c]!, 1)).card, at(c, 2)));
      await w.ok([await w.words(at(c, 2), chains[c]!, 2, card.filter((id) => picks[c]!.includes(id)).slice(0, 3))]);
    }
    // the last drawing has no reader
    await w.ok([await w.code(at(0, 3), chains[0]!, 3, codeFor(9), 0n)]);
    expect(await w.canRead((await w.game.codeOf(chains[0]!, 3))[0], at(0, 0), euint256)).to.eq(false);
    await warp(91);
    await (await w.game.advance(roomId)).wait();

    const { reveals } = await w.settle(chains);
    expect(reveals[0]!.handles).to.not.include.members(handles);
    for (const [i, handle] of handles.entries()) {
      const opened = await fhevm.publicDecrypt([handle]);
      expect(opened.clearValues[handle as `0x${string}`]).to.eq(codeFor(0)[i]);
    }
    const last = (await w.game.codeOf(chains[0]!, 3))[0];
    expect((await fhevm.publicDecrypt([last])).clearValues[last as `0x${string}`]).to.eq(codeFor(9)[0]);
    console.table({ submitCode: { ...stats.get("submitCode")!, gas: Number(stats.get("submitCode")!.gas) } });
  });

  it("takes codes only in lossy rooms and supports team relay", async () => {
    const [a, b] = w.players as Player[];
    const plain = await open(w, Kind.CreateRoom, false);
    await w.ok([await w.words(a!, plain.chains[0]!, 0, [1])]);
    await warp(46);
    await (await w.game.advance(plain.roomId)).wait();
    const refused = await w.code(b!, plain.chains[0]!, 1, codeFor(1), 0n);
    expect((await w.batch([refused]))[0].error).to.eq("BadMove");

    const teams = await open(w, Kind.CreateTeamRoom, true);
    await w.ok([await w.code(a!, teams.chains[0]!, 1, codeFor(2), await realFor(w, teams.chains[0]!, 1, a!, [1]))]);
    const handle = (await w.game.codeOf(teams.chains[0]!, 1))[0];
    expect(await w.decrypt(euint256, handle, w.players[2]!)).to.eq(codeFor(2)[0]);
    expect(await w.canRead(handle, b!, euint256)).to.eq(false);

    await (await w.game.createPool(3, ethers.id("dict"))).wait();
    await w.ok([await w.move(a!, Kind.TakeTurn, 0)]);
    const chainId: bigint = (await w.game.holdOf(a!.address)).chainId;
    await w.ok([await w.words(a!, chainId, 0, [1])]);
    await w.ok([await w.move(b!, Kind.TakeTurn, 0)]);
    const pooled = await w.code(b!, chainId, 1, codeFor(3), 0n);
    expect((await w.batch([pooled]))[0].error).to.eq("BadMove");
  });
});
