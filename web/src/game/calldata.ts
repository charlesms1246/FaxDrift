import { decodeFunctionData, keccak256, type Hex } from "viem";
import { gameAbi } from "./abi.ts";

/** Picks a page's sealed bytes out of the transaction that submitted it. */
export function sealedInCalldata(input: Hex, sealedHash: Hex): Hex {
  const call = decodeFunctionData({ abi: gameAbi, data: input });
  const moves = call.functionName === "submitBatch" ? call.args[0] : call.functionName === "applyMove" ? [call.args[0]] : [];
  const move = moves.find((m) => keccak256(m.sealedDrawing).toLowerCase() === sealedHash.toLowerCase());
  if (!move) throw new Error("The transaction does not carry that drawing");
  return move.sealedDrawing;
}
