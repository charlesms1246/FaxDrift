import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Reveals } from "../src/reveals.ts";

test("decrypts a set of handles once, then serves it from disk; failures are not remembered", async () => {
  const dir = await mkdtemp(join(tmpdir(), "reveals-"));
  let calls = 0;
  let fail = true;
  const decrypt = async () => {
    calls++;
    if (fail) throw new Error("not public yet");
    return { cleartexts: "0x01" as const, proof: "0x02" as const };
  };
  const handles = [`0x${"ab".repeat(32)}`] as `0x${string}`[];
  const first = new Reveals(dir, decrypt);
  await assert.rejects(first.get(handles));
  fail = false;
  await Promise.all([first.get(handles), first.get(handles)]);
  assert.equal(calls, 2);
  assert.deepEqual(await new Reveals(dir, decrypt).get(handles), { cleartexts: "0x01", proof: "0x02" });
  assert.equal(calls, 2);
});
