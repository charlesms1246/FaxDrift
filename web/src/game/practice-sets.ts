import { buildDictionary } from "../../../shared/src/dictionary.ts";
import { decodeStrokes } from "../../../shared/src/strokes.ts";
import type { Turn } from "./types.ts";

/**
 * The cards shown before a wallet is connected: a few prepared turns that loop, with no chain and nothing
 * generated. Drawings are from Google's Quick, Draw! dataset (CC BY 4.0), rescaled and re-encoded.
 */
export const SETS: ({ kind: "read"; answer: string; card: string; doodle: string } | { kind: "draw"; answer: string })[] = [
  { kind: "read", answer: "cat", card: "dog fox cat rabbit tiger turtle snail duck",
    doodle: "AeNkkGxhmsDoXG9urHGBsZmRR19C2UA6gMGCx0PBJMdnD6NICLeDdAtjtk4wjzO7ubR2uLH6eibzGuEOxmQRBuYZjBOY9jPKBzOAmAeYLjMKROswMK9jvMfUzehgbcLAcoeph2kHI3uGgAgPA9M9pmVMB5hCGJivMZ1gmsLYwShjwMDRwtTE5C/CzsMj4yOgws8g7y/OwHSN8QAjswsA" },
  { kind: "draw", answer: "house" },
  { kind: "read", answer: "fish", card: "whale shark duck fish crab octopus spider turtle",
    doodle: "AWNmkNjCGBJgXyPfw8izgjGkpkBCh1lE28ZcoZtRYTaT+mXGfH/m7Yzl/OI64msYVZjF8/OF1SWYKxxSfBhYNzDHqStIuzB4CFQwsO1inscowqygwy3DziCiDgA=" },
  { kind: "draw", answer: "bicycle" },
  { kind: "read", answer: "umbrella", card: "mushroom balloon umbrella lollipop kite tree cactus sun",
    doodle: "AeNgkBOZw6QS7pAfE5zinmPuwh/BECCQoJLj4+Gh4yExg5HbRJ5FmTvf29pGnCHZOb5Anj09ONxBm8NY3N8/30RchoHFZx2TymxGm3QLZQbWNUzLGENCVDxEfCRYGJhnMa9jtLBRyGBg6mJiMLjByMC8gWkDk8kdRosCBpY/TI+YZQQslFWKGVg+ML1jNmBw0BZRBgA=" },
  { kind: "draw", answer: "snail" },
];

/** The nth practice card, round and round. */
export function practiceTurn(n: number): Turn {
  const { words, hash } = buildDictionary();
  const set = SETS[n % SETS.length]!;
  const id = (word: string) => words.indexOf(word);
  const base = { chainId: `practice-${n}`, deadline: Date.now() + 600_000, dictHash: hash };
  if (set.kind === "draw") return { ...base, step: 1, kind: "draw", words: [id(set.answer)], slotMask: 0 };
  const strokes = decodeStrokes(Uint8Array.from(atob(set.doodle), (c) => c.charCodeAt(0)));
  return { ...base, step: 2, kind: "read", card: set.card.split(" ").map(id), strokes };
}
