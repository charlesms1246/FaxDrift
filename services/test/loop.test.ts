import { test } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { every, withTimeout } from "../src/loop.ts";

test("a failing pass does not stop the loop or escape it", async (t) => {
  t.mock.method(console, "error", () => {});
  let runs = 0;
  const timer = every(5, "test", async () => {
    runs++;
    throw new Error("rpc down");
  });
  await sleep(60);
  clearInterval(timer);
  assert.ok(runs >= 2);
});

test("a call that never answers fails after its limit, and a prompt one is untouched", async () => {
  await assert.rejects(withTimeout(10, "decrypt", new Promise(() => {})), /decrypt timed out/);
  assert.equal(await withTimeout(1000, "decrypt", Promise.resolve(7)), 7);
});
