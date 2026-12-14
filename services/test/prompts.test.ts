import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { packWords } from "../../shared/src/codec.ts";
import { PromptSeeder, PromptVotes } from "../src/prompts.ts";

test("one vote per player, and the winner is seeded once in the last hour", async () => {
  const dir = await mkdtemp(join(tmpdir(), "fd-"));
  const votes = new PromptVotes(join(dir, "prompts.jsonl"));
  const day = 100;
  await votes.cast(day, "a", [1]);
  await votes.cast(day, "a", [2]);
  await votes.cast(day, "b", [2]);
  await votes.cast(day, "c", [3]);
  assert.deepEqual(votes.top(day, 2), [{ words: [2], votes: 2 }, { words: [3], votes: 1 }]);

  const seeded: bigint[] = [];
  const seeder = new PromptSeeder(votes, async (_, words) => void seeded.push(words));
  await seeder.tick((day - 1) * 86_400 + 100);
  assert.equal(seeded.length, 0);
  await seeder.tick((day - 1) * 86_400 + 83_000);
  await seeder.tick((day - 1) * 86_400 + 84_000);
  assert.deepEqual(seeded, [packWords([2])]);

  const reloaded = new PromptVotes(join(dir, "prompts.jsonl"));
  await reloaded.load();
  assert.deepEqual(reloaded.top(day, 1), [{ words: [2], votes: 2 }]);
  await rm(dir, { recursive: true });
});
