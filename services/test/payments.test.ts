import { test } from "node:test";
import assert from "node:assert/strict";
import type { Hex } from "viem";
import { Payments, type PaymentLog, type Table } from "../src/payments.ts";

const a = "0x00000000000000000000000000000000000000aA" as Hex;
const h = "0x01" as Hex;

function setup(table: Table, events: PaymentLog[] = [], refuse = new Set<string>()) {
  const calls: string[] = [];
  const owed = new Map<string, bigint>([[a, 0n]]);
  const payments = new Payments({
    logs: async () => events.splice(0),
    table: async () => table,
    owed: async (_, p) => owed.get(p) ?? 0n,
    seatsOf: async () => [a],
    publicDecrypt: async () => ({ cleartexts: h, proof: h }),
    write: async (_, fn) => {
      if (refuse.has(fn)) throw new Error("refused");
      calls.push(fn);
    },
  });
  return { payments, calls, owed, events };
}
const open: Table = { status: 1, seats: 4, seated: 1, createdAt: 1000, filledAt: 0 };

test("delivers each payment proof once and retries a failed one", async () => {
  const refuse = new Set(["activateRoom"]);
  const s = setup(open, [
    { eventName: "PaymentRequested", args: { roomId: 1n, paid: h } },
    { eventName: "StakeRequested", args: { roomId: 2n, player: a, paid: h } },
  ], refuse);
  await s.payments.tick(1000);
  refuse.clear();
  await s.payments.tick(1000);
  await s.payments.tick(1000);
  assert.deepEqual(s.calls, ["confirm", "activateRoom"]);
});

test("does not replay proofs that were already resolved", async () => {
  const s = setup(open, [
    { eventName: "StakeRequested", args: { roomId: 2n, player: a, paid: h } },
    { eventName: "StakeResolved", args: { roomId: 2n, player: a, paid: true } },
  ]);
  await s.payments.tick(1000);
  assert.deepEqual(s.calls, []);
});

test("cancels an unfilled table after a day, settles a full one, refunds a stuck one", async () => {
  const created: PaymentLog[] = [{ eventName: "StakedRoomCreated", args: { roomId: 3n } }];
  const early = setup(open, [...created]);
  await early.payments.tick(2000);
  assert.deepEqual(early.calls, []);
  await early.payments.tick(1000 + 86_401);
  assert.deepEqual(early.calls, ["cancel"]);

  const full = setup({ ...open, seated: 4, filledAt: 1000 }, [...created]);
  await full.payments.tick(2000);
  assert.deepEqual(full.calls, ["settle"]);

  const stuck = setup({ ...open, seated: 4, filledAt: 1000 }, [...created], new Set(["settle"]));
  await stuck.payments.tick(2000);
  assert.deepEqual(stuck.calls, []);
  await stuck.payments.tick(1000 + 11 * 86_400 + 1);
  assert.deepEqual(stuck.calls, ["refundStuck"]);
});

test("pushes payouts from a closed table", async () => {
  const s = setup({ ...open, status: 2 }, [{ eventName: "StakedRoomCreated", args: { roomId: 3n } }]);
  s.owed.set(a, 5n);
  await s.payments.tick(2000);
  assert.deepEqual(s.calls, ["claim"]);
});

test("pushes each earner's reward once, retrying a failure", async () => {
  const refuse = new Set(["claimReward"]);
  const earned: PaymentLog = { eventName: "RewardEarned", args: { roomId: 0n, player: a, amount: 5n } };
  const s = setup(open, [earned, earned], refuse);
  await s.payments.tick(1000);
  refuse.clear();
  await s.payments.tick(1000);
  await s.payments.tick(1000);
  assert.deepEqual(s.calls, ["claimReward"]);
});
