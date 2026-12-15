import { readFileSync } from "node:fs";
import { decodeStrokes, type Stroke } from "../../shared/src/strokes.ts";
import { buildDictionary } from "../../shared/src/dictionary.ts";
import { scribble } from "./bots.ts";

const doodles = JSON.parse(readFileSync(new URL("./doodles.json", import.meta.url), "utf8")) as Record<string, string>;
const { words } = buildDictionary();

/** A real drawing of the word when there is one. Ids refer to the default dictionary. */
/** Whether there is a real drawing of this word, not only a scribble. */
export const hasDoodle = (id: number) => (words[id] ?? "") in doodles;

export function doodleFor(id: number): Stroke[] {
  const encoded = doodles[words[id] ?? ""];
  return encoded ? decodeStrokes(Buffer.from(encoded, "base64")) : scribble(id);
}
