import { decodeAbiParameters, type Hex } from "viem";
import { describe, expect, it } from "vitest";
import { doodle } from "../src/game/doodle.ts";
import { FakeGame } from "../src/game/fake.ts";
import { roomData } from "../src/game/live.ts";

const quiet = () => {};
const settings = { seats: 4, drawSecs: 90, readSecs: 45, botsAllowed: true, dictHash: `0x${"1".repeat(64)}` as Hex, inviteSecret: "" };

describe("Lossy Fax", () => {
  it("puts the flag last in the room data", () => {
    const types = [{ type: "uint8" }, { type: "uint32" }, { type: "uint32" }, { type: "bytes32" }, { type: "address" }, { type: "bool" }, { type: "bool" }] as const;
    expect(decodeAbiParameters(types, roomData({ ...settings, lossy: true }))[6]).toBe(true);
    expect(decodeAbiParameters(types, roomData(settings))[6]).toBe(false);
  });

  it("hands the next reader a code instead of strokes on the practice line", async () => {
    const game = new FakeGame(0);
    await game.connect();
    const room = await game.createRoom({ ...settings, lossy: true }, quiet);
    await game.joinRoom(room, "", quiet);
    let turn = (await game.roomTurn(room))!;
    if (turn.kind !== "prompt") throw new Error("expected a prompt");
    await game.submitWords(turn, turn.card.slice(0, 1), quiet);
    turn = (await game.roomTurn(room))!;
    expect(turn).toMatchObject({ kind: "draw", lossy: true });
    await game.submitDrawing(turn, doodle(3), quiet);
    turn = (await game.roomTurn(room))!;
    if (turn.kind !== "read") throw new Error("expected a reading");
    expect(turn.strokes).toEqual([]);
    expect(turn.code).toHaveLength(4);
  });
});
