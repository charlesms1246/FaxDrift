import { encodeFunctionData, keccak256, type Hex } from "viem";
import { describe, expect, it } from "vitest";
import { gameAbi } from "../src/game/abi.ts";
import { sealedInCalldata } from "../src/game/calldata.ts";

const move = (sealedDrawing: Hex) => ({
  player: "0x1111111111111111111111111111111111111111", sessionKey: "0x2222222222222222222222222222222222222222",
  nonce: 1n, deadline: 2n, kind: 6, target: 1n, step: 1, data: "0x", handles: [], inputProof: "0x", sealedDrawing, sig: "0x",
} as const);

describe("sealed bytes in calldata", () => {
  it("finds the drawing in a batch or a direct call", () => {
    const batch = encodeFunctionData({ abi: gameAbi, functionName: "submitBatch", args: [[move("0xaa"), move("0xbbcc")]] });
    expect(sealedInCalldata(batch, keccak256("0xbbcc"))).toBe("0xbbcc");
    const single = encodeFunctionData({ abi: gameAbi, functionName: "applyMove", args: [move("0xdd")] });
    expect(sealedInCalldata(single, keccak256("0xdd"))).toBe("0xdd");
    expect(() => sealedInCalldata(single, keccak256("0xee"))).toThrow();
  });
});
