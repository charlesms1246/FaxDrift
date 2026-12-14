/**
 * Builds src/doodles.json: one real drawing per dictionary word that is also a Quick, Draw! category.
 * The dataset is published by Google under CC BY 4.0.
 */
import { writeFile } from "node:fs/promises";
import { BLOCKS } from "../../shared/src/dictionary-words.ts";
import { encodeStrokes } from "../../shared/src/strokes.ts";

const BASE = "https://storage.googleapis.com/quickdraw_dataset/full/simplified/";
const CATEGORIES = "https://raw.githubusercontent.com/googlecreativelab/quickdraw-dataset/master/categories.txt";

async function text(url: string, range?: string) {
  const res = await fetch(url, { headers: range ? { range } : {} });
  if (!res.ok) throw new Error(`${res.status} for ${url}`);
  return res.text();
}

const categories = new Set((await text(CATEGORIES)).split("\n").map((s) => s.trim().toLowerCase()).filter(Boolean));
const words = [...new Set(BLOCKS.flatMap(([, , list]) => list.split(" ")).map((w) => w.replaceAll("_", " ")))].filter((w) => categories.has(w)).sort();
const out: Record<string, string> = {};
for (const word of words) {
  const lines = (await text(BASE + encodeURIComponent(word) + ".ndjson", "bytes=0-65535")).split("\n").slice(0, -1);
  const found = lines.map((l) => JSON.parse(l) as { recognized: boolean; drawing: number[][][] }).find((d) => d.recognized);
  if (!found) continue;
  const strokes = found.drawing.map(([xs, ys]) => ({
    color: 0, size: 0 as const, erase: false,
    points: xs!.map((x, i) => [x * 2, ys![i]! * 2] as [number, number]),
  }));
  out[word] = Buffer.from(encodeStrokes(strokes)).toString("base64");
}
await writeFile(new URL("../src/doodles.json", import.meta.url), JSON.stringify(out) + "\n");
console.log(`${Object.keys(out).length} doodles of ${words.length} matching words`);
