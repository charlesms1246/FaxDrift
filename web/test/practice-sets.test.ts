import { describe, expect, it } from "vitest";
import { wordsFor } from "../src/game/dictionaries.ts";
import { practiceTurn, SETS } from "../src/game/practice-sets.ts";

describe("practice sets", () => {
  it("alternates a guess and a drawing, guess first, for as long as anyone swipes", () => {
    const turns = Array.from({ length: SETS.length * 3 }, (_, n) => practiceTurn(n));
    expect(turns.map((t) => t.kind)).toEqual(turns.map((_, n) => (n % 2 ? "draw" : "read")));
    expect(new Set(turns.map((t) => t.chainId)).size).toBe(turns.length);
  });

  it("offers eight real words with the answer among them, under a drawing", () => {
    SETS.forEach((set, n) => {
      const turn = practiceTurn(n);
      const words = wordsFor(turn.dictHash)!;
      if (turn.kind === "read") {
        expect(turn.card.map((id) => words[id])).toContain(set.answer);
        expect(turn.card.filter((id) => words[id])).toHaveLength(8);
        expect(turn.strokes.length).toBeGreaterThan(0);
      } else if (turn.kind === "draw") expect(words[turn.words[0]!]).toBe(set.answer);
    });
  });
});
