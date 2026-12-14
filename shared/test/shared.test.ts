import { test } from "node:test";
import assert from "node:assert/strict";
import { deflateSync } from "fflate";
import { decodeStrokes, encodeStrokes, MAX_ENCODED, type Stroke } from "../src/strokes.ts";
import { open, seal } from "../src/seal.ts";
import { buildReal, packWords, unpackCard, unpackWords } from "../src/codec.ts";
import { scoreChain } from "../src/score.ts";

const line: Stroke = { color: 2, size: 1, erase: false, points: [[0, 0], [5, 5], [10, 10], [511, 3]] };

test("strokes round-trip with collinear points removed", () => {
  const out = decodeStrokes(encodeStrokes([line]));
  assert.deepEqual(out, [{ ...line, points: [[0, 0], [10, 10], [511, 3]] }]);
});

test("a noisy drawing is coarsened to the cap or refused", () => {
  let seed = 7;
  const rand = () => (seed = (seed * 48271) % 2147483647) % 512;
  const noisy = Array.from({ length: 40 }, () => ({ ...line, points: Array.from({ length: 30 }, () => [rand(), rand()] as [number, number]) }));
  try {
    assert.ok(encodeStrokes(noisy).length <= MAX_ENCODED);
  } catch (e) {
    assert.match(String(e), /too detailed/);
  }
});

test("hostile bytes are rejected", () => {
  const wrap = (body: number[]) => Uint8Array.from([1, ...deflateSync(Uint8Array.from(body))]);
  for (const bytes of [
    new Uint8Array(0), Uint8Array.from([2, 0, 0]), new Uint8Array(2000),
    wrap([1, 0xff]), wrap([1, 0, 1, 0xff, 0x7f, 0]), wrap([1, 0, 2, 0, 0, 1, 0]), wrap([0, 9]),
    Uint8Array.from([1, ...deflateSync(new Uint8Array(100_000))]),
  ]) assert.throws(() => decodeStrokes(bytes));
});

test("seal and open", async () => {
  const bytes = encodeStrokes([line]);
  const a = await seal(bytes), b = await seal(bytes);
  assert.notEqual(a.key, b.key);
  assert.deepEqual(await open(a.key, a.sealed), bytes);
  assert.notDeepEqual(await open(b.key, a.sealed), bytes);
});

test("word and card packing", () => {
  assert.deepEqual(unpackWords(packWords([4095, 0, 7])), [4095, 0, 7]);
  assert.deepEqual(unpackWords(packWords([])), []);
  assert.throws(() => packWords([4096]));
  assert.throws(() => packWords([1, 2, 3, 4]));
  assert.deepEqual(unpackCard(buildReal(0b10000101, [1, 2, 3])).filter((_, i) => [0, 2, 7].includes(i)), [1, 2, 3]);
  assert.throws(() => buildReal(0b11, [1]));
});

test("relay and rarity scoring", () => {
  const s = scoreChain({
    promptCard: [1, 2, 3, 4, 5, 6, 7, 8],
    promptWords: [1, 2, 999],
    drawings: [{
      drawer: "d",
      card: [1, 2, 3, 4, 5, 6, 7, 999],
      readings: [{ player: "a", words: [1, 1, 3] }, { player: "b", words: [1, 4] }, { player: "c", words: [999, 888] }],
    }],
  });
  assert.deepEqual(s.get("d"), { relay: 2, rarity: 0 });
  assert.deepEqual(s.get("a"), { relay: 1, rarity: 3 });
  assert.deepEqual(s.get("b"), { relay: 1, rarity: 3 });
  assert.deepEqual(s.get("c"), { relay: 0, rarity: 2 });
});

test("a drawing that hides the received words scores nothing, and its spare slots never count", () => {
  const card = [10, 11, 12, 13, 14, 15, 16, 17];
  const drawing = { drawer: "d", card, mask: 0b00000111, readings: [{ player: "r", words: [10, 11] }] };
  const honest = { promptCard: [10, 11], promptWords: [10, 11], drawings: [drawing] };
  assert.deepEqual(scoreChain(honest).get("r"), { relay: 2, rarity: 0 });
  assert.equal(scoreChain({ ...honest, drawings: [{ ...drawing, mask: 0b00111000 }] }).size, 0);
  const short = { promptCard: [10, 12], promptWords: [10], drawings: [{ ...drawing, readings: [{ player: "r", words: [12] }] }] };
  assert.equal(scoreChain(short).size, 0);
});
