import { toEventSignature, toFunctionSignature, type AbiEvent, type AbiFunction } from "viem";
import { describe, expect, it } from "vitest";
import { gameAbi, stakedAbi, tokenAbi, usdtAbi } from "../src/game/abi.ts";

const source = Object.values(import.meta.glob("../src/game/*.ts", { query: "?raw", import: "default", eager: true })).join("\n");
const declared = new Set<string>([...gameAbi, ...stakedAbi, ...tokenAbi, ...usdtAbi].map((x) => ("name" in x ? x.name : "")));

describe("contract interface", () => {
  it("declares every function the adapter calls", () => {
    const calls = source.matchAll(/(?:read\(|escrow(?:<[^(]*>)?\(|escrowWrite\(|gameAbi, |stakedAbi, |tokenAbi, |usdtAbi, )"(\w+)"/g);
    const missing = [...new Set([...calls].map((m) => m[1]!))].filter((name) => !declared.has(name));
    expect(missing).toEqual([]);
  });

  const artifacts = import.meta.glob("../../contracts/artifacts/contracts/*.sol/{FaxDrift,StakedRooms}.json", { eager: true });
  const artifact = (path: string) =>
    (artifacts[`../../contracts/artifacts/contracts/${path}`] as { abi: (AbiFunction | AbiEvent)[] } | undefined)?.abi ?? null;
  for (const [ours, path] of [[gameAbi, "FaxDrift.sol/FaxDrift.json"], [stakedAbi, "StakedRooms.sol/StakedRooms.json"]] as const) {
    const compiled = artifact(path);
    // Skipped where the contracts have not been compiled.
    it.skipIf(!compiled)(`matches the compiled ${path.split("/")[1]}`, () => {
      const signature = (x: AbiFunction | AbiEvent) => (x.type === "event" ? toEventSignature(x) : toFunctionSignature(x));
      const known = new Set(compiled!.filter((x) => x.type === "function" || x.type === "event").map(signature));
      // Events declared by a library or interface are emitted by the game but absent from its ABI.
      const wrong = (ours as readonly (AbiFunction | AbiEvent)[]).filter((x) => x.type === "function").map(signature).filter((s) => !known.has(s));
      expect(wrong).toEqual([]);
    });
  }
});
