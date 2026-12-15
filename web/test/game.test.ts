import { describe, expect, it } from "vitest";
import { buildDictionary } from "../../shared/src/dictionary.ts";
import { inkedCells, isEnough } from "../src/draw/effort.ts";
import { doodle } from "../src/game/doodle.ts";
import { FakeGame } from "../src/game/fake.ts";
import type { Turn } from "../src/game/types.ts";

const quiet = () => {};
const settings = { seats: 4, drawSecs: 90, readSecs: 45, botsAllowed: true, dictHash: buildDictionary().hash, inviteSecret: "s" };

async function play(game: FakeGame, turn: Turn) {
  if (turn.kind === "draw") await game.submitDrawing(turn, doodle(7), quiet);
  else await game.submitWords(turn, turn.card.slice(0, 1), quiet);
}

describe("effort check", () => {
  it("refuses blank pages and dots, accepts a sketch", () => {
    expect(isEnough([])).toBe(false);
    expect(isEnough([{ color: 0, size: 0, erase: false, points: [[5, 5]] }])).toBe(false);
    expect(isEnough(doodle(3))).toBe(true);
  });
  it("counts erasing", () => {
    const ink = { color: 0, size: 0 as const, erase: false, points: [[0, 100], [511, 100]] as [number, number][] };
    expect(inkedCells([ink, { ...ink, size: 1, erase: true }])).toBe(0);
  });
});

describe("practice game", () => {
  it("runs a room of 4 to the print", async () => {
    const game = new FakeGame(0);
    await game.connect();
    const id = await game.createRoom(settings, quiet);
    await expect(game.joinRoom(id, "wrong", quiet)).rejects.toThrow("invite");
    await game.joinRoom(id, "s", quiet);
    const kinds: string[] = [];
    for (let turn = await game.roomTurn(id); turn; turn = await game.roomTurn(id)) {
      kinds.push(turn.kind);
      await play(game, turn);
    }
    expect(kinds).toEqual(["prompt", "draw", "read", "draw"]);
    const room = await game.room(id);
    expect(room.finished).toBe(true);
    expect((await game.print(room.chainIds[0]!)).drawings).toHaveLength(2);
  });

  it("keeps Free join alternating a drawing to guess and a word to draw, however many are skipped", async () => {
    const game = new FakeGame(0);
    await game.connect();
    const kinds: string[] = [];
    for (let i = 0; i < 40; i++) {
      const turn = await game.takeTurn("0", quiet);
      kinds.push(turn.kind);
      if (turn.kind === "read") expect(turn.strokes.length).toBeGreaterThan(0);
      if (i % 3 === 0) await play(game, turn);
      else await game.skipTurn(turn);
    }
    expect(kinds).toEqual(Array.from({ length: 40 }, (_, i) => (i % 2 ? "draw" : "read")));
  });

  it("never hands a player a chain twice and keeps a held turn", async () => {
    const game = new FakeGame(0);
    await game.connect();
    const seen = new Set<string>();
    for (let i = 0; i < 8; i++) {
      const turn = await game.takeTurn("0", quiet);
      expect((await game.takeTurn("0", quiet)).chainId).toBe(turn.chainId);
      expect(seen.has(turn.chainId)).toBe(false);
      seen.add(turn.chainId);
      await play(game, turn);
      await expect(play(game, turn)).rejects.toThrow();
    }
  });
});
