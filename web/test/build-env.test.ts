import { describe, expect, it } from "vitest";
import { checkBuildEnv } from "../build-env.ts";

const good = { VITE_CONTRACT: `0x${"1".repeat(40)}`, VITE_RPC_URL: "https://rpc.example" };

describe("production build settings", () => {
  it("accepts a pinned contract and endpoint", () => expect(() => checkBuildEnv(good)).not.toThrow());
  it("refuses a build missing either", () => {
    expect(() => checkBuildEnv({ ...good, VITE_CONTRACT: undefined })).toThrow("VITE_CONTRACT");
    expect(() => checkBuildEnv({ ...good, VITE_RPC_URL: "" })).toThrow("VITE_RPC_URL");
    expect(() => checkBuildEnv({ ...good, VITE_RPC_URL: "http://rpc.example" })).toThrow("VITE_RPC_URL");
  });
});
