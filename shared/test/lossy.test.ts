import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { decodeCode, encodeImage, rasterize } from "../src/lossy.ts";

const ref = JSON.parse(readFileSync(new URL("./lossy-reference.json", import.meta.url), "utf8")) as { image: number[]; bits: number[]; output: number[] };
const bitsOf = (words: bigint[]) => ref.bits.map((_, i) => Number((words[i >> 8]! >> BigInt(i & 255)) & 1n));

test("encodes and decodes like the trained model", () => {
  const words = encodeImage(Uint8Array.from(ref.image));
  const wrong = bitsOf(words).filter((b, i) => b !== ref.bits[i]).length;
  assert.ok(wrong <= 2, `${wrong} bits differ`);
  const out = decodeCode(words);
  const error = ref.output.reduce((sum, v, i) => sum + Math.abs(v - out[i]!), 0) / out.length;
  assert.ok(error < 0.01, `mean error ${error}`);
});

test("a drawn square survives the round trip", () => {
  const square = [{ color: 0, size: 0 as const, erase: false, points: [[100, 100], [400, 100], [400, 400], [100, 400], [100, 100]] as [number, number][] }];
  const image = rasterize(square);
  const out = decodeCode(encodeImage(image));
  let both = 0, either = 0;
  image.forEach((v, i) => {
    const a = v > 127, b = out[i]! > 0.5;
    both += Number(a && b);
    either += Number(a || b);
  });
  assert.ok(both / either > 0.5, `overlap ${both / either}`);
});
