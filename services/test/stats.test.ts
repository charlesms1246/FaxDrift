import { test } from "node:test";
import assert from "node:assert/strict";
import { dayOf, Indexer, seasonOf, Stats } from "../src/stats.ts";

const a = "0x00000000000000000000000000000000000000aA" as const;
const b = "0x00000000000000000000000000000000000000bB" as const;
const day = 86_400;
const monday = 20_801 * day; // 2026-12-14

test("seasons are Monday-to-Sunday weeks", () => {
  assert.equal(new Date(monday * 1000).getUTCDay(), 1);
  assert.equal(seasonOf(dayOf(monday)), seasonOf(dayOf(monday + 7 * day - 1)));
  assert.notEqual(seasonOf(dayOf(monday)), seasonOf(dayOf(monday - 1)));
});

test("leaderboard ranks by points and streaks count consecutive days", () => {
  const s = new Stats();
  for (const d of [0, 1, 2]) s.turn(a, monday + d * day);
  s.turn(b, monday);
  s.points(b, 3, 2, monday);
  s.points(a, 1, 0, monday + 7 * day);
  assert.deepEqual(s.leaderboard("all").map((r) => [r.player, r.total]), [[b, 5], [a, 1]]);
  assert.deepEqual(s.leaderboard(seasonOf(dayOf(monday))).map((r) => r.player), [b, a]);
  assert.equal(s.streak(a, monday + 2 * day), 3);
  assert.equal(s.streak(a, monday + 3 * day), 3);
  assert.equal(s.streak(a, monday + 4 * day), 0);
});

test("the indexer walks the chain in ranges and never double counts after an error", async () => {
  let fail = true;
  const asked: [bigint, bigint][] = [];
  const client = {
    getBlockNumber: async () => 12n,
    getLogs: async ({ fromBlock, toBlock }: { fromBlock: bigint; toBlock: bigint }) => {
      asked.push([fromBlock, toBlock]);
      return fromBlock <= 3n && toBlock >= 3n ? [{ eventName: "PageSubmitted", blockNumber: 3n, args: { player: a } }] : [];
    },
    getBlock: async () => {
      if (fail) { fail = false; throw new Error("rpc"); }
      return { timestamp: BigInt(monday) };
    },
  };
  const s = new Stats();
  const indexer = new Indexer(client as never, a, s, 0n, 2n);
  await indexer.tick(5n);
  await indexer.tick(5n);
  await indexer.tick(5n);
  assert.equal(s.player(a, monday).allTime.turns, 1);
  assert.deepEqual(asked, [[0n, 4n], [0n, 4n], [5n, 9n], [10n, 10n]]);
});
